import { X509Certificate } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { exportStage } from "../backup/export.js";
import { accountIds, parseRenewalConf, rebuildRenewalConf } from "../backup/renewal-conf.js";
import { MigrationError } from "./errors.js";
import { adaptCredential, authenticatorFor } from "./providers.js";

// From the converted database and the taken files to a stage in the format of a backup, which the restore applies

const TYPES_TAKEN = [
	"users",
	"dns_credentials",
	"certificates",
	"access_lists",
	"proxy_hosts",
	"redirection_hosts",
	"dead_hosts",
	"streams",
	"settings_default_site",
	"custom_nginx",
];
const DEFAULT_AVATAR = "/images/default-avatar.jpg";
// no dash inside: a match never runs past the next line of dashes
const PEM = /-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/gu;
const NEWEST_CERT = /^fullchain(?<number>\d+)\.pem$/u;

const readOrNull = async (file) => {
	const info = await lstat(file).catch(() => null);
	return info?.isFile() ? await readFile(file, "utf8") : null;
};

const dataFile = (stageDir, typeId) => path.join(stageDir, "data", `${typeId}.json`);
const readData = async (stageDir, typeId) => JSON.parse(await readFile(dataFile(stageDir, typeId), "utf8"));
const writeData = (stageDir, typeId, rows) =>
	writeFile(dataFile(stageDir, typeId), JSON.stringify(rows), { mode: 0o600 });

const labelOf = (row) => row.nice_name || (row.domain_names ?? []).join(", ") || `#${row.id}`;

// checkDatabase refuses such a row; asked again here, where the id becomes a path
const assertNumbered = (rows) => {
	if (rows.every((row) => Number.isSafeInteger(row.id) && row.id > 0)) return;
	throw new MigrationError("database-unexpected", "The database holds objects that neither project creates", {
		details: ["certificate.id"],
	});
};

// nginx-proxy-manager keeps a custom certificate as fullchain.pem and privkey.pem only
const splitChain = async (folder) => {
	const chain = await readOrNull(path.join(folder, "fullchain.pem"));
	if (chain === null) return;
	const [own, ...others] = chain.match(PEM) ?? [];
	if (!own) return;
	for (const [name, text] of [
		["cert.pem", `${own}\n`],
		["chain.pem", others.map((pem) => `${pem}\n`).join("")],
	]) {
		const file = path.join(folder, name);
		if ((await readOrNull(file)) === null) await writeFile(file, text, { mode: 0o600 });
	}
};

const newestFullchain = async (folder) => {
	const names = await readdir(folder).catch(() => []);
	const newest = names.reduce((max, name) => Math.max(max, Number(NEWEST_CERT.exec(name)?.groups.number ?? 0)), 0);
	return newest > 0 ? await readOrNull(path.join(folder, `fullchain${newest}.pem`)) : null;
};

// the date of the certificate itself: the stored one can be old when the last renewals ran outside the application
const expiryOf = (pem) => {
	try {
		return new Date(new X509Certificate(pem).validTo).toISOString();
	} catch {
		return null;
	}
};

// the uploaded and cached pictures stay behind
const resetAvatars = async (stageDir) => {
	const data = await readData(stageDir, "users");
	await writeData(stageDir, "users", { ...data, user: data.user.map((row) => ({ ...row, avatar: DEFAULT_AVATAR })) });
};

/** Rewrites the DNS credentials of the stage; returns adaptCredential() by credential id and the notes */
const adaptCredentials = async (stageDir) => {
	const data = await readData(stageDir, "dns_credentials");
	const byId = new Map();
	const names = { changed: [], check: [], other: [], missing: [] };
	for (const row of data.npmpro_dns_credential) {
		const adapted = adaptCredential(row.provider, row.values?.ini);
		byId.set(String(row.id), adapted);
		names[adapted.state]?.push(row.name);
		row.provider = adapted.provider;
		if (typeof row.values?.ini === "string") row.values = { ini: adapted.ini };
	}
	await writeData(stageDir, "dns_credentials", data);
	return { byId, names };
};

/** Certificates: chains, expiry, and renewal confs that hold nothing but checked values */
const adaptCertificates = async ({ stageDir, instanceDir, credentials }) => {
	const files = path.join(stageDir, "files");
	const data = await readData(stageDir, "certificates");
	assertNumbered(data.certificate);
	const accounts = new Set([...(await accountIds(files)), ...(await accountIds(instanceDir))]);
	const renewalDir = path.join(files, "tls/certbot/renewal");
	const oldRenewalDir = path.join(stageDir, "old-renewal");
	// only what is written below comes back: no conf of a certificate that is not in the database stays either
	await rename(renewalDir, oldRenewalDir).catch((error) => {
		if (error.code !== "ENOENT") throw error;
	});
	await mkdir(renewalDir, { recursive: true, mode: 0o700 });
	const names = { files: [], renewal: [] };
	for (const row of data.certificate) {
		if (row.provider === "letsencrypt") {
			const credential = row.npmpro_dns_challenge ? credentials.get(String(row.npmpro_dns_credential_id)) : null;
			if (credential) row.npmpro_dns_provider = credential.provider;
			const pem = await newestFullchain(path.join(files, `tls/certbot/archive/npm-${row.id}`));
			if (pem === null) names.files.push(labelOf(row));
			else row.expires_on = expiryOf(pem) ?? row.expires_on;
			const conf = await readOrNull(path.join(oldRenewalDir, `npm-${row.id}.conf`));
			const rebuilt = conf === null ? null : rebuildFor(conf, { row, accounts, credential });
			if (rebuilt === null) names.renewal.push(labelOf(row));
			else await writeFile(path.join(renewalDir, `npm-${row.id}.conf`), rebuilt, { mode: 0o600 });
		} else if (row.provider === "other") {
			const folder = path.join(files, `tls/custom/npm-${row.id}`);
			await splitChain(folder);
			const pems = await Promise.all(
				["privkey.pem", "fullchain.pem"].map((name) => readOrNull(path.join(folder, name))),
			);
			if (pems.includes(null)) names.files.push(labelOf(row));
		}
	}
	await rm(oldRenewalDir, { recursive: true, force: true });
	// absent, not empty: the instance keeps its own ACME accounts
	const { npmpro_acme_account: _accounts, ...rest } = data;
	await writeData(stageDir, "certificates", rest);
	return names;
};

const rebuildFor = (conf, { row, accounts, credential }) => {
	const authenticator = authenticatorFor(parseRenewalConf(conf).params.get("authenticator"), credential ?? null);
	if (authenticator === null) return null;
	try {
		return rebuildRenewalConf(conf, { id: row.id, dataDir: "/data", accounts, label: labelOf(row), authenticator });
	} catch (error) {
		if (error.code === "invalid-item") return null;
		throw error;
	}
};

/**
 * @param   {Object}  options
 * @param   {Object}  options.knex         the converted database
 * @param   {Object}  options.box          the instance's secret box
 * @param   {string}  options.sourceDir    the taken files in the layout of the data folder
 * @param   {string}  options.instanceDir  the instance's data folder, read for its ACME account ids
 * @param   {string}  options.stageDir     an empty private folder
 * @param   {Object}  options.meta         of exportStage
 * @returns {Promise<{ manifest: Object, notes: Array<{ code: string, names: string[] }> }>}  the manifest is
 *          exportStage's: its file list is from before the certificates were adapted, and the takeover does not read it
 */
const buildStage = async ({ knex, box, sourceDir, instanceDir, stageDir, meta }) => {
	const { manifest } = await exportStage({
		knex,
		box,
		dataDir: sourceDir,
		stageDir,
		types: TYPES_TAKEN,
		secrets: true,
		meta,
	});
	await resetAvatars(stageDir);
	const { byId, names } = await adaptCredentials(stageDir);
	const certificates = await adaptCertificates({ stageDir, instanceDir, credentials: byId });
	const notes = [
		{ code: "provider-changed", names: names.changed },
		{ code: "provider-check", names: names.check },
		{ code: "provider-other", names: names.other },
		{ code: "provider-missing", names: names.missing },
		{ code: "certificate-files", names: certificates.files },
		{ code: "certificate-renewal", names: certificates.renewal },
	].filter((note) => note.names.length > 0);
	return { manifest, notes };
};

export { buildStage, readData, TYPES_TAKEN, writeData };
