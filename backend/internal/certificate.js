import { open, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { domainToASCII } from "node:url";
import { ZipArchive } from "archiver";
import dayjs from "dayjs";
import { LETSENCRYPT_STAGING_SERVER, sameServer } from "../lib/acme-server.js";
import { assertProviderForNew, runCertbot } from "../lib/certbot.js";
import { CERTBOT_INI } from "../lib/certbot-ini.js";
import { cleanCertbotMessage } from "../lib/certbot-message.js";
import { moveOrphanLineages } from "../lib/certbot-orphans.js";
import { assertCertificateUse, customCertPath, liveCertPath, mtlsCertFile } from "../lib/certificate-files.js";
import { maintenance } from "../lib/database/maintenance.js";
import errs from "../lib/error.js";
import { expiryState } from "../lib/expiry.js";
import { pickCertificateFields } from "../lib/helpers.js";
import { withoutPageHtml } from "../lib/landing-pages/types.js";
import { rooted } from "../lib/paths.js";
import { changedPaths, fileStates, fullchainFiles, responseFiles } from "../lib/renewal-reload.js";
import { createRenewalTimer } from "../lib/renewal-timer.js";
import { effectiveEnv, getRuntimeConfig } from "../lib/runtime-config.js";
import apiValidator from "../lib/validator/api.js";
import { ssl as logger } from "../logger.js";
import certificateModel from "../models/certificate.js";
import deadHostModel from "../models/dead_host.js";
import proxyHostModel from "../models/proxy_host.js";
import redirectionHostModel from "../models/redirection_host.js";
import streamModel from "../models/stream.js";
import { getValidationSchema } from "../schema/index.js";
import { allowedAcmeServers, instanceServer, withAccountLock, withRenewalLocks } from "./acme-account.js";
import { shownCertificate } from "./allowed-host-view.js";
import internalAuditLog from "./audit-log.js";
import certificateAcme, {
	keyFileOf,
	removeLineage,
	renewalParamsOf,
	renewSwitchedPlugins,
	revokeBestEffort,
	runCertonly,
} from "./certificate-acme.js";
import certificateCaa from "./certificate-caa.js";
import certificateCustom, { ALLOWED_SSL_FILES } from "./certificate-custom.js";
import certificateInfo from "./certificate-info.js";
import {
	checkCertificateExpiry,
	clearCertificateStates,
	emitRenewedWhenLater,
	reportRenewalRun,
	snapshotBeforeRenewal,
} from "./certificate-notify.js";
import { installCertificatePlugins } from "./certificate-plugins.js";
import { assertCaChangeable } from "./closed-host-use.js";
import internalDnsCredential from "./dns-credential.js";
import internalNginx from "./nginx.js";
import { registerSweepCheck } from "./notify.js";
import { runtimeExclusive } from "./runtime-queue.js";
import { recoverStapling } from "./stapling-recovery.js";

const getNiceName = (domainNames) => {
	const niceName = domainNames.join(", ");
	if (niceName.length <= 255) return niceName;
	const shown = [];
	for (const domain of domainNames) {
		if ([...shown, domain, "..."].join(", ").length > 255) break;
		shown.push(domain);
	}
	return [...shown, "..."].join(", ");
};

// One action at a time per certificate: a domains edit, a re-issue, a manual renew, a DNS credential change and a
// delete each hold their certificate's lock from their first read of the row to their last write, so each one reads the
// row the one before it left. Lock order: the certificate lock is always taken outside a CA lock (withAccountLock,
// taken inside by runCertonly, withRenewalLock and the revoke after a re-issue). Nothing takes a certificate lock while
// it holds a CA lock: the renewal timer (withRenewalLocks), Replace account, the account saves and the restore hold CA
// locks only, so there is no cycle. In-process and not re-entrant, like the CA locks.
const certificateLocks = new Map();

/**
 * Runs fn after every earlier fn of the same certificate has settled
 *
 * @param   {number|string}  id
 * @param   {Function}       fn
 * @returns {Promise}        fn's result
 */
const withCertificateLock = (id, fn) => {
	const key = Number(id);
	const run = (certificateLocks.get(key) ?? Promise.resolve()).then(fn);
	const tail = run.catch(() => {});
	certificateLocks.set(key, tail);
	tail.then(() => {
		if (certificateLocks.get(key) === tail) certificateLocks.delete(key);
	});
	return run;
};

/** A name as the CA sees it: the ASCII (punycode, lower case) form; an IP or a name the parser refuses as typed */
const asciiName = (name) => domainToASCII(name) || name.toLowerCase();

/** The key of a list of names as a set: another order, case, Unicode or punycode spelling give the same key */
const namesKey = (names) => [...new Set(names.map(asciiName))].sort((a, b) => a.localeCompare(b)).join("\n");

/**
 * After a re-issue whose certbot run succeeded but whose row update failed: the row's CA follows the renewal conf when
 * the conf now names the target, so the list and a Remove of the CA see the CA that issued it. Best effort.
 */
const followRenewalConf = async (id, target) => {
	try {
		const server = (await renewalParamsOf(id)).get("server");
		if (server && sameServer(server, target)) {
			await certificateModel.query().where("id", id).patch({ npmpro_acme_server: target });
		}
	} catch (err) {
		logger.warn(`Certificate #${id}: its CA could not be stored after the re-issue: ${err.message}`);
	}
};

const moveOrphans = async () => {
	try {
		await moveOrphanLineages({
			knownIds: async () => (await certificateModel.query().select("id")).map((row) => row.id),
			paused: () => renewalTimer.paused(),
			log: logger,
			now: () => new Date(),
		});
	} catch (err) {
		logger.warn(`Orphan certbot lineages not checked: ${err.message}`);
	}
};

/**
 * The timer's renewal: one `certbot renew` for every due certificate, run while the lock of every CA is held
 * (withRenewalLocks), so a Replace account never runs while certbot may write a renewal conf back. The confs are made
 * to name usable accounts first (prepareRenewals); a failure is logged. The renewal confs of lineages without a certificate
 * row are moved away first (`before`), so they are neither prepared nor renewed.
 *
 * @param   {Object[]}  certificates  the Let's Encrypt rows
 * @returns {Promise<{error: ?string, errors: Map<number, string>}>}  the certbot error text of the run, null when certbot
 *          exited 0, and the texts of the certificates renewed on their own (renewSwitchedPlugins)
 */
const renewDue = (certificates) =>
	withRenewalLocks(
		async () => {
			// a restored or merged certificate has no plugin in this container yet; every row, since certbot renews before
			// NPMpro's warning window (a third of the lifetime, or on ARI advice); a failure is logged, certbot then reports it
			await installCertificatePlugins(certificates, { quiet: true });
			const errors = await renewSwitchedPlugins(certificates);
			try {
				const result = await runCertbot(["--config", CERTBOT_INI, "renew", "--quiet"]);
				if (result) logger.info(`Renew Result: ${result}`);
				return { error: null, errors };
			} catch (err) {
				// the text is logged by the renewal report, once credential values are scrubbed from it
				logger.warn("Certbot completed with errors");
				return { error: cleanCertbotMessage(err?.message ?? String(err)), errors };
			}
		},
		{ before: moveOrphans },
	);

// the startup apply sets the runtime setting (restartTimer) before initTimer runs; env (envs.sh default 3) until then
const renewalTimer = createRenewalTimer({
	run: () => internalCertificate.processExpiringHosts(),
	hours: Number.parseInt(process.env.CERTBOT_RUN_INTERVAL, 10),
	busy: () => internalCertificate.intervalProcessing,
	log: logger,
});

// the certificate's validity columns from its parsed dates
const validityColumns = (dates) => ({
	expires_on: dayjs.unix(dates.to).format("YYYY-MM-DD HH:mm:ss"),
	npmpro_valid_from: dayjs.unix(dates.from).format("YYYY-MM-DD HH:mm:ss"),
});

// the Let's Encrypt certificates an enabled host, an enabled stream or the default host loads
const certificatesInUse = async () => {
	const ids = new Set();
	for (const hostModel of [proxyHostModel, redirectionHostModel, deadHostModel, streamModel]) {
		const rows = await hostModel
			.query()
			.select("certificate_id")
			.where("enabled", 1)
			.whereNotNull("certificate_id");
		for (const row of rows) ids.add(row.certificate_id);
	}
	const { values } = await getRuntimeConfig("certificates");
	if (values.default_certificate_id > 0) ids.add(values.default_certificate_id);
	const letsencrypt = await certificateModel
		.query()
		.select("id")
		.where("provider", "letsencrypt")
		.whereIn("id", [...ids]);
	return letsencrypt.map((row) => row.id);
};

// the files nginx reads from a renewal: the chains in use and every OCSP response
// the states nginx last loaded: undefined before the first run (the start reload loaded what is on disk), null when
// unknown (the next run reloads), else a Map; a failed reload leaves it as it was so the next run tries again
let loadedStates;

const renewalFileStates = async () => {
	try {
		return await fileStates([
			...fullchainFiles(await certificatesInUse()),
			...(await responseFiles(["acme", "custom"])),
		]);
	} catch (err) {
		// not knowing what changed keeps the old behaviour: reload
		logger.warn(`Certificate files not compared: ${err.message}`);
		return null;
	}
};

const internalCertificate = {
	...certificateInfo,
	...certificateAcme,
	...certificateCustom,
	allowedSslFiles: ALLOWED_SSL_FILES,
	// the renewal guard: read through busy() and processExpiringHosts, written only on this object
	intervalProcessing: false,
	getLiveCertPath: liveCertPath,
	getCustomCertPath: customCertPath,
	getMtlsCertFile: mtlsCertFile,

	/**
	 * Sets the renewal interval and restarts a running timer with it (a timer not started yet uses it in initTimer)
	 *
	 * @param {number} [hours]  an invalid value keeps the current interval
	 */
	restartTimer: (hours) => renewalTimer.restart(hours),

	/**
	 * Stops renewals for a restore or a database move: waits for a running renewal, then the timer skips its runs
	 * until resumeRenewals(). With timeoutMs (a move) it rejects with "writer-running" when the renewal takes longer
	 * and leaves the timer as it was.
	 *
	 * @param {{ timeoutMs?: number }} [options]
	 */
	pauseRenewals: (options) => renewalTimer.pauseAndWait(options),

	resumeRenewals: () => renewalTimer.resume(),

	initTimer: () => {
		if (!renewalTimer.start()) return;
		logger.info(`Certbot Renewal Timer initialized (every ${renewalTimer.hours()} hours)`);
		void internalCertificate.processExpiringHosts();
	},

	/** Reports the expiry state of every certificate but mTLS ones (the hourly sweep and every renewal run) */
	checkCertificateExpiry,

	/** Timer run: renews the certificates of expiring hosts */
	processExpiringHosts: async () => {
		if (internalCertificate.intervalProcessing) {
			return;
		}

		internalCertificate.intervalProcessing = true;
		logger.info("Renewing Certbot TLS certs close to expiry...");

		try {
			const before = await snapshotBeforeRenewal();
			if (loadedStates === undefined) loadedStates = await renewalFileStates();
			const renewal = await renewDue(before.rows);

			try {
				// a reload ends the long connections (WebSockets) of the old workers, so only a change in what nginx
				// reads is worth it; the fetch is the one reload() makes, bounded to once in 10 minutes
				const env = effectiveEnv();
				if (env.ACME_OCSP_STAPLING === "true") await internalNginx.fetchOcsp("acme");
				if (env.CUSTOM_OCSP_STAPLING === "true") await internalNginx.fetchOcsp("custom");
				const filesAfter = await renewalFileStates();
				if (!loadedStates || !filesAfter || changedPaths(loadedStates, filesAfter).length > 0) {
					await internalNginx.reload();
					loadedStates = filesAfter;
				}
			} catch (err) {
				logger.error(err);
			}
			// renewed certificates whose configs were written before their OCSP response existed
			await recoverStapling();

			const certificates = await certificateModel.query().where("provider", "letsencrypt");
			const refreshed = [];

			if (certificates && certificates.length > 0) {
				const updatePromises = certificates.map(async (certificate) => {
					try {
						const certInfo = await internalCertificate.getCertificateInfoFromFile(
							`${internalCertificate.getLiveCertPath(certificate.id)}/fullchain.pem`,
						);

						await certificateModel
							.query()
							.where("id", certificate.id)
							.andWhere("provider", "letsencrypt")
							.patch({
								nice_name: getNiceName(certificate.domain_names),
								...validityColumns(certInfo.dates),
							});
						refreshed.push({ id: certificate.id, ...validityColumns(certInfo.dates) });
					} catch (err) {
						// one failure must not stop the others
						logger.error(err);
					}
				});

				await Promise.all(updatePromises);
				logger.info("Renew Complete");
			}

			await reportRenewalRun({ ...before, refreshed, ...renewal });
			await internalCertificate.checkCertificateExpiry();
		} catch (err) {
			logger.error(err);
		} finally {
			certificateCaa.clearAll();
			internalCertificate.intervalProcessing = false;
		}
	},

	create: async (access, data) => {
		access.can("certificates:manage");
		data.owner_user_id = access.token.getUserId(1);

		if (data.npmpro_dns_challenge) {
			assertProviderForNew(data.npmpro_dns_provider);
			const credential = await internalDnsCredential.get(access, { id: data.npmpro_dns_credential_id });
			if (credential.provider !== data.npmpro_dns_provider) {
				throw new errs.ValidationError("The DNS credential belongs to another DNS provider");
			}
		} else {
			delete data.npmpro_dns_provider;
			delete data.npmpro_dns_credential_id;
			delete data.npmpro_propagation_seconds;
		}

		if (data.provider === "letsencrypt") {
			data.nice_name = getNiceName(data.domain_names);
			// the row always names the CA that issues it, in the spelling of the allowed CA
			const wanted = data.npmpro_acme_server ?? instanceServer();
			const allowed = (await allowedAcmeServers()).find((server) => sameServer(server, wanted));
			if (!allowed) {
				throw new errs.ValidationError(
					"npmpro_acme_server: an administrator sets this CA up in Settings first",
					"error.acme-ca-not-allowed",
				);
			}
			data.npmpro_acme_server = allowed;
		} else {
			delete data.npmpro_acme_server;
		}

		const certificate = await certificateModel.query().insertAndFetch(data);

		try {
			if (certificate.provider === "letsencrypt") {
				if (certificate.npmpro_dns_challenge) {
					await internalCertificate.requestCertbotWithDnsChallenge(certificate, access);
				} else {
					await internalCertificate.requestCertbot(certificate, access);
				}

				// the expiry date comes from the issued file
				const certInfo = await internalCertificate.getCertificateInfoFromFile(
					`${internalCertificate.getLiveCertPath(certificate.id)}/fullchain.pem`,
				);
				const savedRow = await certificateModel.query().patchAndFetchById(certificate.id, {
					...validityColumns(certInfo.dates),
				});

				await internalCertificate.addCreatedAuditLog(access, certificate.id, savedRow);

				return savedRow;
			}
		} catch (err) {
			// the certificate never existed properly: hard delete
			if (certificate.provider === "letsencrypt") {
				try {
					await removeLineage(certificate.id);
				} catch {
					logger.warn(`Could not remove the files of lineage npm-${certificate.id} after a failed request`);
				}
			}
			await certificateModel.query().deleteById(certificate.id);
			throw err;
		}

		const savedRow = await internalCertificate.get(access, { id: certificate.id });

		await internalCertificate.addCreatedAuditLog(access, certificate.id, savedRow);

		return savedRow;
	},

	addCreatedAuditLog: async (access, certificate_id, meta) => {
		await internalAuditLog.add(access, {
			action: "created",
			object_type: "certificate",
			object_id: certificate_id,
			meta,
		});
	},

	/**
	 * @param  {Access}  access
	 * @param  {Object}  data
	 * @param  {Number}  data.id
	 * @param  {String}  [data.email]
	 * @param  {String}  [data.name]
	 * @return {Promise}
	 */
	update: async (access, data) => {
		access.can("certificates:manage");
		const row = await internalCertificate.get(access, { id: data.id });

		const savedRow = await certificateModel.query().patchAndFetchById(row.id, data);

		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "certificate",
			object_id: row.id,
			meta: savedRow,
		});

		return savedRow;
	},

	/**
	 * @param  {Access}   access
	 * @param  {Object}   data
	 * @param  {Number}   data.id
	 * @param  {Boolean}  [data.kept]  the saved host has this certificate already: it may belong to another user
	 * @param  {Boolean}  [data.mtls]  a host's certificate: true for its mTLS CA, false for its server certificate
	 * @return {Promise}
	 */
	get: async (access, data) => {
		access.can("certificates:view");
		const query = certificateModel.query().where("id", data.id).first();

		if (access.visibility !== "all" && data.kept !== true) {
			query.andWhere("owner_user_id", access.token.getUserId(1));
		}

		const row = await query;
		if (!row?.id) {
			throw new errs.ItemNotFoundError(data.id);
		}
		if (data.mtls !== undefined) assertCertificateUse(row, data.mtls);

		return row;
	},

	download: async (access, data, dir) => {
		access.can("certificates:manage");
		// a GET that writes an audit entry: during a database move that entry could be lost
		const release = maintenance.beginWrite();
		try {
			const certificate = await internalCertificate.get(access, data);

			let zipDirectory;
			let fileNames;
			if (certificate.provider === "letsencrypt") {
				zipDirectory = internalCertificate.getLiveCertPath(data.id);
				fileNames = ["fullchain.pem", "privkey.pem"];
			} else if (certificate.provider === "mtls") {
				const mtlsFile = internalCertificate.getMtlsCertFile(data.id);
				zipDirectory = path.dirname(mtlsFile);
				fileNames = [path.basename(mtlsFile)];
			} else {
				zipDirectory = internalCertificate.getCustomCertPath(data.id);
				fileNames = ["fullchain.pem", "privkey.pem"];
			}

			try {
				await stat(zipDirectory);
			} catch (err) {
				throw new errs.ItemNotFoundError(`Certificate ${certificate.nice_name} does not exists`, {
					cause: err,
				});
			}

			const certFiles = [];
			for (const fileName of fileNames) {
				try {
					certFiles.push([fileName, await realpath(path.join(zipDirectory, fileName))]);
				} catch (err) {
					throw new errs.ItemNotFoundError(`Certificate ${certificate.nice_name} is missing ${fileName}`, {
						cause: err,
					});
				}
			}

			const opName = path.join(dir, `npm-${data.id}-${Date.now()}.zip`);

			await internalCertificate.zipFiles(certFiles, opName);
			logger.debug("zip completed : ", opName);
			// the zip holds the private key
			await internalAuditLog.add(access, {
				action: "downloaded",
				object_type: "certificate",
				object_id: certificate.id,
				meta: { id: certificate.id, nice_name: certificate.nice_name, provider: certificate.provider },
			});
			return {
				fileName: opName,
			};
		} finally {
			release();
		}
	},

	zipFiles: async (source, out) => {
		const archive = new ZipArchive({ zlib: { level: 9 } });
		archive.on("warning", (err) => archive.destroy(err));
		const written = pipeline(archive, (await open(out, "w")).createWriteStream());

		for (const [name, filePath] of source) archive.file(filePath, { name });

		await Promise.all([written, archive.finalize()]);
	},

	delete: async (access, data) => {
		access.can("certificates:manage");
		// under the certificate's lock: the revoke and certbot's delete never run beside a request on its lineage
		return await withCertificateLock(data.id, async () => {
			const row = await internalCertificate.get(access, { id: data.id });

			// in the runtime settings queue: a save of the default certificate cannot pass its check at the same time
			await runtimeExclusive(async () => {
				// the effective default certificate (env DEFAULT_CERT_ID or the Certificates & TLS setting)
				const { values: tls } = await getRuntimeConfig("certificates");
				if (row.id === tls.default_certificate_id) {
					throw new errs.ValidationError("Certificate is still in use by the default host");
				}

				for (const hostModel of [proxyHostModel, redirectionHostModel, deadHostModel, streamModel]) {
					if (
						(await hostModel
							.query()
							.where("certificate_id", row.id)
							.orWhere("npmpro_mtls_certificate_id", row.id)
							.resultSize()) > 0
					) {
						throw new errs.ValidationError("Certificate is still in use");
					}
				}

				await certificateModel.query().deleteById(row.id);
			});
			await clearCertificateStates(row.id);

			await internalAuditLog.add(access, {
				action: "deleted",
				object_type: "certificate",
				object_id: row.id,
				meta: row,
			});

			if (row.provider === "letsencrypt") {
				await internalCertificate.revokeCertbot(row);
			} else if (row.provider === "mtls") {
				await rm(internalCertificate.getMtlsCertFile(row.id), { force: true });
			} else {
				await rm(rooted(`/data/tls/custom/npm-${row.id}`), { force: true, recursive: true });
				await rm(rooted(`/data/tls/custom/npm-${row.id}.der`), { force: true });
			}
			return row;
		});
	},

	/**
	 * @param   {Access}  access
	 * @param   {Array}   [expand]
	 * @param   {String}  [searchQuery]
	 */
	getAll: (access, expand, searchQuery) => {
		access.can("certificates:view");

		const query = certificateModel
			.query()
			.groupBy("id")
			.allowGraph(
				"[owner,proxy_hosts,redirection_hosts,dead_hosts,streams,mtls_proxy_hosts,mtls_redirection_hosts,mtls_dead_hosts,mtls_streams]",
			)
			.orderBy("nice_name", "ASC");

		if (access.visibility !== "all") {
			query.andWhere("owner_user_id", access.token.getUserId(1));
		}

		if (typeof searchQuery === "string") {
			query.where(function () {
				this.where("nice_name", "like", `%${searchQuery}%`);
			});
		}

		if (expand) query.withGraphFetched(`[${expand.join(", ")}]`);
		// the expanded hosts without their page HTML (one page can be 1 MiB)
		// the hosts the user cannot open only by name (the one place of the cut: allowed-host-view.js)
		query.runAfter((rows) =>
			Array.isArray(rows) ? rows.map((row) => shownCertificate(access, withoutPageHtml(row))) : rows,
		);

		return query;
	},

	/**
	 * @param   {Number}  userId
	 * @param   {String}  visibility
	 */
	getCount: (userId, visibility) => {
		const query = certificateModel.query();

		if (visibility !== "all") {
			query.andWhere("owner_user_id", userId);
		}

		return query.resultSize();
	},

	/**
	 * Report use: certificates that expire within the warning window or already expired
	 *
	 * @param   {Number}  userId
	 * @param   {String}  visibility
	 * @returns {Promise<{expiring: Number, expired: Number}>}
	 */
	getExpiryCounts: async (userId, visibility) => {
		const query = certificateModel
			.query()
			.select("id", "expires_on", "npmpro_valid_from")
			.whereIn("provider", ["letsencrypt", "other"]);
		if (visibility !== "all") {
			query.andWhere("owner_user_id", userId);
		}

		const now = new Date();
		let expiring = 0;
		let expired = 0;
		for (const row of await query) {
			const state = expiryState(row, now);
			if (state === "expired") expired += 1;
			else if (state === "soon") expiring += 1;
		}

		return { expiring, expired };
	},

	createQuickCertificate: (access, data) =>
		internalCertificate.create(
			access,
			apiValidator(getValidationSchema("/nginx/certificates", "post"), {
				provider: "letsencrypt",
				domain_names: data.domain_names,
				...pickCertificateFields(data),
			}),
		),

	upload: async (access, data) => {
		const row = await internalCertificate.get(access, { id: data.id });
		if (row.provider !== "other" && row.provider !== "mtls") {
			throw new errs.ValidationError("Cannot upload certificates for this type of provider");
		}
		const isMtls = row.provider === "mtls";
		// replacing the CA file changes who gets in on the hosts that use it; before the row or a file is written
		if (isMtls) {
			access.can("certificates:manage");
			await assertCaChangeable(access, row.id);
		}

		const validations = internalCertificate.validate(access, data);
		if (validations.certificate === undefined) throw new errs.ValidationError("Certificate file was not provided");
		if (!isMtls && validations.certificate_key === undefined) {
			throw new errs.ValidationError("Certificate Key file was not provided");
		}

		const certs = {};
		for (const [name, [file]] of Object.entries(data.files)) {
			if ((isMtls ? ["certificate"] : internalCertificate.allowedSslFiles).includes(name)) {
				certs[name] = file.buffer.toString();
			}
		}

		const certificate = await internalCertificate.update(access, {
			id: data.id,
			...validityColumns(validations.certificate.dates),
			domain_names: validations.certificate.cn,
		});

		await internalCertificate.writeCustomCert({ ...certificate, ...certs });
		await internalNginx.reloadOrRaise({ id: certificate.id });
		return certificate;
	},

	/**
	 * Links another saved DNS credential, used from the next renewal on
	 *
	 * @param   {Access}  access
	 * @param   {Object}  data
	 * @param   {Number}  data.id
	 * @param   {Number}  data.npmpro_dns_credential_id
	 */
	setDnsCredential: async (access, data) => {
		access.can("certificates:manage");
		return await withCertificateLock(data.id, async () => {
			const certificate = await internalCertificate.get(access, { id: data.id });
			if (certificate.provider !== "letsencrypt" || !certificate.npmpro_dns_challenge) {
				throw new errs.ValidationError("Only DNS challenge certificates use a DNS credential");
			}
			const credential = await internalDnsCredential.get(access, { id: data.npmpro_dns_credential_id });
			if (credential.provider !== certificate.npmpro_dns_provider) {
				throw new errs.ValidationError("The DNS credential belongs to another DNS provider");
			}
			const saved = await certificateModel
				.query()
				.patchAndFetchById(certificate.id, { npmpro_dns_credential_id: credential.id });
			await internalDnsCredential.writeCertificateFile(saved);
			await internalAuditLog.add(access, {
				action: "updated",
				object_type: "certificate",
				object_id: saved.id,
				meta: saved,
			});
			return saved;
		});
	},

	renew: async (access, data) => {
		access.can("certificates:manage");
		return await withCertificateLock(data.id, async () => {
			const certificate = await internalCertificate.get(access, data);

			if (certificate.provider === "letsencrypt") {
				await internalCertificate.renewCertbot(certificate, access);
				const certInfo = await internalCertificate.getCertificateInfoFromFile(
					`${internalCertificate.getLiveCertPath(certificate.id)}/fullchain.pem`,
				);

				const updatedCertificate = await certificateModel.query().patchAndFetchById(certificate.id, {
					nice_name: getNiceName(certificate.domain_names),
					...validityColumns(certInfo.dates),
				});
				await emitRenewedWhenLater(certificate, updatedCertificate);

				try {
					await internalNginx.reload();
				} finally {
					await internalAuditLog.add(access, {
						action: "updated",
						object_type: "certificate",
						object_id: updatedCertificate.id,
						meta: updatedCertificate,
					});
				}

				return updatedCertificate;
			}

			throw new errs.ValidationError("Only Certbot certificates can be renewed");
		});
	},

	/**
	 * Changes the domain names of an ACME certificate: certbot issues the new list under the same lineage (same CA,
	 * account, challenge and key reuse), and the row, the files and nginx follow only after it succeeded.
	 *
	 * @param   {Access}  access
	 * @param   {Object}  data
	 * @param   {Number}  data.id
	 * @param   {Array}   data.domain_names  the new list
	 * @returns {Promise<Object>}  the updated certificate
	 */
	setDomains: async (access, data) => {
		access.can("certificates:manage");
		return await withCertificateLock(data.id, async () => {
			const certificate = await internalCertificate.get(access, { id: data.id });
			if (certificate.provider !== "letsencrypt") {
				throw new errs.ValidationError(
					"Only Certbot certificates have domain names to change",
					"error.acme-domains-acme-only",
				);
			}

			// the create rules: IPs for the HTTP challenge, wildcards for the DNS challenge only
			const rule = getValidationSchema("/nginx/certificates/{certID}/domains", "put").properties.domain_names
				.anyOf[certificate.npmpro_dns_challenge ? 1 : 0];
			const { domain_names: next } = apiValidator(
				{ type: "object", required: ["domain_names"], properties: { domain_names: rule } },
				{ domain_names: data.domain_names },
			);

			// the row was read under the certificate's lock: it is the one an edit or re-issue before this one left
			if (namesKey(next) === namesKey(certificate.domain_names)) return certificate;

			try {
				await runCertonly({ ...certificate, domain_names: next }, access);
			} catch (err) {
				// a failed certbot run answers a public message the window shows, the certificate stays as it was
				if (!(err instanceof errs.CommandError && err.certbotRun)) throw err;
				throw new errs.ValidationError(
					`The CA did not issue the certificate: ${err.message}`,
					"error.acme-domains-failed",
					{ values: { message: err.message }, cause: err },
				);
			}

			// certbot succeeded: the files carry the new names, so the row, nginx and the audit follow whatever happens next
			let updatedCertificate;
			let failure;
			const patch = { domain_names: next, nice_name: getNiceName(next) };
			try {
				const certInfo = await internalCertificate.getCertificateInfoFromFile(
					`${internalCertificate.getLiveCertPath(certificate.id)}/fullchain.pem`,
				);
				Object.assign(patch, validityColumns(certInfo.dates));
			} catch (err) {
				failure = err;
			}
			try {
				updatedCertificate = await certificateModel.query().patchAndFetchById(certificate.id, patch);
			} catch (err) {
				failure ??= err;
				try {
					await certificateModel.query().where("id", certificate.id).patch(patch);
				} catch (patchErr) {
					logger.warn(
						`Certificate #${certificate.id}: its new domain names could not be stored: ${patchErr.message}`,
					);
				}
			}

			try {
				await internalNginx.reload();
			} catch (err) {
				// the change happened and the host configs are valid
				logger.warn(
					`Certificate #${certificate.id} has new domain names but nginx did not reload: ${err.message}`,
				);
			}
			try {
				await internalAuditLog.add(access, {
					action: "domains-changed",
					object_type: "certificate",
					object_id: certificate.id,
					meta: { old: certificate.domain_names, new: next, domain_names: next, nice_name: patch.nice_name },
				});
			} catch (err) {
				logger.warn(
					`Certificate #${certificate.id}: the domain names audit entry was not written: ${err.message}`,
				);
			}

			if (failure) throw failure;
			return updatedCertificate;
		});
	},

	/**
	 * Issues a Let's Encrypt certificate again at another allowed CA. The row, the renewal conf and the files change
	 * only after certbot succeeded (certbot keeps the old lineage until then); then the old certificate is revoked at
	 * its old CA, best effort.
	 *
	 * @param   {Access}  access
	 * @param   {Object}  data
	 * @param   {Number}  data.id
	 * @param   {String}  data.npmpro_acme_server  the CA to issue at
	 * @returns {Promise<Object>}  the updated certificate
	 */
	reissue: async (access, data) => {
		access.can("certificates:manage");
		return await withCertificateLock(data.id, async () => {
			const certificate = await internalCertificate.get(access, { id: data.id });
			if (certificate.provider !== "letsencrypt") {
				throw new errs.ValidationError(
					"Only Certbot certificates can be issued again at another CA",
					"error.acme-reissue-acme-only",
				);
			}
			const target = (await allowedAcmeServers()).find((server) => sameServer(server, data.npmpro_acme_server));
			if (!target) {
				throw new errs.ValidationError(
					"npmpro_acme_server: an administrator sets this CA up in Settings first",
					"error.acme-ca-not-allowed",
				);
			}
			if (sameServer(target, certificate.npmpro_acme_server ?? instanceServer())) {
				throw new errs.ValidationError("The certificate is already issued by this CA", "error.acme-same-ca");
			}

			// what certbot knows of the old certificate, before the new one replaces it
			const params = await renewalParamsOf(certificate.id);
			const oldServer = params.get("server");
			let oldCertPath;
			try {
				oldCertPath = await realpath(`${internalCertificate.getLiveCertPath(certificate.id)}/cert.pem`);
			} catch (err) {
				throw new errs.ValidationError(
					"The certificate has no files to replace",
					"error.acme-reissue-no-files",
					{
						cause: err,
					},
				);
			}

			// a test CA (Let's Encrypt staging only; another CA with "staging" in its URL is refused by certbot): certbot
			// replaces a valid certificate with a test one only when it may break it, and the old one is not revoked
			const toTestCa = sameServer(target, LETSENCRYPT_STAGING_SERVER);
			const extra = toTestCa ? ["--force-renewal", "--break-my-certs"] : ["--force-renewal"];
			try {
				// the row was read under the certificate's lock: its CA and names are the ones an edit before this one left
				await runCertonly({ ...certificate, npmpro_acme_server: target }, access, { extra });
			} catch (err) {
				// a failed certbot run answers a public message the window shows, the certificate stays as it was
				if (!(err instanceof errs.CommandError && err.certbotRun)) throw err;
				throw new errs.ValidationError(
					`The CA did not issue the certificate: ${err.message}`,
					"error.acme-reissue-failed",
					{ values: { message: err.message }, cause: err },
				);
			}

			let updatedCertificate;
			try {
				const certInfo = await internalCertificate.getCertificateInfoFromFile(
					`${internalCertificate.getLiveCertPath(certificate.id)}/fullchain.pem`,
				);
				updatedCertificate = await certificateModel.query().patchAndFetchById(certificate.id, {
					npmpro_acme_server: target,
					nice_name: getNiceName(certificate.domain_names),
					...validityColumns(certInfo.dates),
				});
				await emitRenewedWhenLater(certificate, updatedCertificate);
			} catch (err) {
				await followRenewalConf(certificate.id, target);
				throw err;
			}

			let reloaded = false;
			try {
				try {
					await internalNginx.reload();
					reloaded = true;
				} catch (err) {
					// the change happened and the host configs are valid: the old certificate stays unrevoked while nginx may serve it
					logger.warn(
						`Certificate #${certificate.id} was issued again but nginx did not reload: ${err.message}`,
					);
				}
			} finally {
				try {
					await internalAuditLog.add(access, {
						action: "ca-changed",
						object_type: "certificate",
						object_id: certificate.id,
						meta: {
							old: oldServer ?? certificate.npmpro_acme_server ?? instanceServer(),
							new: target,
							domain_names: certificate.domain_names,
							nice_name: certificate.nice_name,
						},
					});
				} catch (err) {
					logger.warn(
						`Certificate #${certificate.id}: the CA change audit entry was not written: ${err.message}`,
					);
				}
			}

			if (!reloaded || toTestCa) return updatedCertificate;
			if (!oldServer) {
				logger.warn(
					`Certificate #${certificate.id}: its renewal conf names no CA, the old certificate was not revoked`,
				);
				return updatedCertificate;
			}
			// the old CA's lock is free again here (runCertonly released the new CA's)
			await withAccountLock(oldServer, () =>
				revokeBestEffort({
					server: oldServer,
					account: params.get("account"),
					certPath: oldCertPath,
					keyPath: keyFileOf(oldCertPath),
					reason: "superseded",
				}),
			);

			return updatedCertificate;
		});
	},
};

// the hourly sweep runs the expiry check first
registerSweepCheck(() => internalCertificate.checkCertificateExpiry());

// a save, re-issue, renewal or delete forgets the certificate's CAA result, also when it failed
for (const name of ["update", "setDomains", "setDnsCredential", "renew", "reissue", "delete"]) {
	const original = internalCertificate[name];
	internalCertificate[name] = async (access, data) => {
		try {
			return await original(access, data);
		} finally {
			certificateCaa.clear(data.id);
		}
	};
}

export { withCertificateLock };
export default internalCertificate;
