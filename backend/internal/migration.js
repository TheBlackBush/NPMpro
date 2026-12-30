import { cp, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { BackupError } from "../lib/backup/format.js";
import { freeName } from "../lib/backup/references.js";
import { accountIds } from "../lib/backup/renewal-conf.js";
import errs from "../lib/error.js";
import {
	checkDatabase,
	convertDatabase,
	describeFailure,
	openStaged,
	readDropped,
	serverRefusals,
} from "../lib/migration/database.js";
import { MigrationError } from "../lib/migration/errors.js";
import { DATABASE } from "../lib/migration/old-layout.js";
import { buildPreview } from "../lib/migration/preview.js";
import { readArchive } from "../lib/migration/read-archive.js";
import { folderOffered, readFolder } from "../lib/migration/read-folder.js";
import { buildStage, readData, TYPES_TAKEN, writeData } from "../lib/migration/stage.js";
import { ensureSpace, isDiskFull, noSpace } from "../lib/migration/take-files.js";
import { withoutStage } from "./backup-shared.js";

// Taking over an installation of nginx-proxy-manager or its fork into an instance without hosts. The old files are only
// read; what comes out of them is a stage in the format of a backup, applied by the restore (automatic backup, nginx
// test, rollback). Everything it touches is injected; internal/migration-service.js wires the default instance.

const MAX_UPLOAD = 500 * 1024 ** 2;
const KIND = "migration";
// what makes an instance used: [the reason the client shows, table]
const USED_BY = [
	["proxy-hosts", "proxy_host"],
	["redirection-hosts", "redirection_host"],
	["dead-hosts", "dead_host"],
	["streams", "stream"],
	["certificates", "certificate"],
	["access-lists", "access_list"],
	["dns-credentials", "npmpro_dns_credential"],
];

const createMigrationService = ({
	knex,
	box,
	dataDir,
	importDir,
	store,
	backup,
	receive,
	npmproVersion,
	maxUpload = MAX_UPLOAD,
	clock = Date,
	log = console,
}) => {
	// the tokens whose apply runs: their stage is being read
	const applying = new Set();

	const adminOf = (access) => {
		access.canAdmin();
		if (access.apiToken) throw new errs.PermissionError();
		return access.token.getUserId(0);
	};

	/** What keeps this instance from taking over another one; empty: it may */
	const usedBy = async (adminUserId) => {
		const reasons = [];
		for (const [reason, table] of USED_BY) if (await knex(table).first("id")) reasons.push(reason);
		if (await knex("user").whereNot("id", adminUserId).first("id")) reasons.push("users");
		return reasons;
	};

	const assertEmpty = async (adminUserId) => {
		const reasons = await usedBy(adminUserId);
		if (reasons.length > 0) {
			throw new MigrationError("not-empty", "This NPMpro is already in use", { status: 409, details: reasons });
		}
	};

	/** read(stageDir) puts the old files into it; returns the token and the preview */
	const open = async (adminUserId, read) => {
		const work = await store.createStageDir("restore");
		let stageDir = null;
		let staged = null;
		try {
			const { project, skippedLinks, older, others, skippedCustom } = await read(work);
			const file = path.join(work, "db", DATABASE);
			await checkDatabase(file);
			staged = await openStaged(file, { log });
			const dropped = await readDropped(staged, project);
			const switchedOff = await convertDatabase(staged, { root: path.join(work, "root"), log });
			const refusals = await serverRefusals(staged);
			stageDir = await store.createStageDir("restore");
			const sourceDir = path.join(work, "data");
			await mkdir(sourceDir, { recursive: true, mode: 0o700 });
			const { manifest, notes } = await buildStage({
				knex: staged,
				box,
				sourceDir,
				instanceDir: dataDir,
				stageDir,
				meta: {
					npmproVersion,
					dbVersion: null,
					dbMigrations: [],
					createdBy: null,
					createdAt: new Date(clock.now()).toISOString(),
				},
			});
			const { email } = await knex("user").where("id", adminUserId).first("email");
			const leftOut = [
				{ code: "older-files", names: older },
				{ code: "other-databases", names: others },
				{ code: "custom-files-skipped", names: skippedCustom },
			].filter(({ names }) => names.length > 0);
			const preview = await buildPreview({
				stageDir,
				project,
				dropped: [...switchedOff, ...leftOut, ...dropped],
				notes,
				refusals,
				skippedLinks,
				adminEmail: email,
				now: clock.now(),
			});
			const token = store.createToken({ stageDir, file: project, manifest, owner: adminUserId, kind: KIND });
			return { token, preview };
		} catch (error) {
			await withoutStage(stageDir);
			// an answer of our own, or a failing disk; anything else comes from data the steps did not expect, and its
			// message can quote it
			if (error.public) throw error;
			if (isDiskFull(error)) throw noSpace();
			if (error.syscall) throw error;
			log.error(`The old installation could not be converted: ${describeFailure(error)}`);
			throw new MigrationError(
				"conversion-failed",
				"The database of the old installation could not be converted",
			);
		} finally {
			await staged?.destroy();
			await withoutStage(work);
		}
	};

	/** The rows of the stage with one owner, the administrator, for a takeover without the old users */
	const giveAllTo = async (stageDir, adminUserId) => {
		for (const typeId of TYPES_TAKEN) {
			if (["users", "custom_nginx", "settings_default_site"].includes(typeId)) continue;
			const data = await readData(stageDir, typeId);
			const names = new Set();
			for (const [table, rows] of Object.entries(data)) {
				for (const row of rows) {
					if ("owner_user_id" in row) row.owner_user_id = adminUserId;
					if (table !== "npmpro_dns_credential") continue;
					// two old owners may have used one name, and MySQL does not tell names apart by their case
					row.name = freeName(row.name, names);
					names.add(row.name.toLowerCase());
				}
			}
			await writeData(stageDir, typeId, data);
		}
	};

	/** The instance's own files that a restore would move away: they stay unless the old installation brings its own */
	const keepOwnFiles = async (stageDir, types) => {
		const files = path.join(stageDir, "files");
		const copyMissing = (rel) =>
			cp(path.join(dataDir, rel), path.join(files, rel), {
				recursive: true,
				force: false,
				errorOnExist: false,
				verbatimSymlinks: true,
			}).catch((error) => {
				if (error.code !== "ENOENT") throw error;
			});
		if ((await accountIds(dataDir)).size > 0) await copyMissing("tls/certbot/accounts");
		if (types.includes("custom_nginx")) await copyMissing("custom_nginx");
		if ((await readdir(path.join(files, "public/html")).catch(() => [])).length === 0)
			await copyMissing("public/html");
	};

	return {
		/** @returns {Promise<Object>}  whether a takeover is possible here, and from where */
		status: async (access) => {
			const adminUserId = adminOf(access);
			const reasons = await usedBy(adminUserId);
			return {
				available: reasons.length === 0,
				reasons,
				folder: await folderOffered(importDir),
				max_upload: maxUpload,
			};
		},

		/** The raw archive is the body; its size is known from the request, or null */
		upload: async (access, readable, { size = null } = {}) => {
			const adminUserId = adminOf(access);
			return await store.withLock(async () => {
				await assertEmpty(adminUserId);
				if (size !== null && size > maxUpload) {
					throw new MigrationError("too-large", "The file is larger than 500 MB", { status: 413 });
				}
				const temp = store.tempPath("upload");
				try {
					await mkdir(path.dirname(temp), { recursive: true, mode: 0o700 });
					await ensureSpace(path.dirname(temp), size ?? maxUpload);
					await receive(readable, temp, maxUpload, "The file is larger than 500 MB").catch((error) => {
						// the same answer as for a file that said its size
						if (error.code !== "too-large") throw error;
						throw new MigrationError("too-large", "The file is larger than 500 MB", { status: 413 });
					});
					return await open(adminUserId, (stageDir) => readArchive({ file: temp, stageDir }));
				} finally {
					await rm(temp, { force: true });
				}
			});
		},

		openFolder: async (access) => {
			const adminUserId = adminOf(access);
			return await store.withLock(async () => {
				await assertEmpty(adminUserId);
				if (!(await folderOffered(importDir))) {
					throw new MigrationError("no-folder", "No folder is mounted at /import/data", { status: 404 });
				}
				return await open(adminUserId, (stageDir) => readFolder({ importDir, stageDir }));
			});
		},

		/**
		 * Applies a copy of the stage, so a refused attempt can be repeated with other choices
		 *
		 * @param   {Object}  options  { users, customNginx }
		 */
		apply: async (access, token, { users, customNginx }) => {
			const adminUserId = adminOf(access);
			// whether this call is the one that runs: a second one is refused by the lock
			let running = false;
			const prepare = async () => {
				applying.add(token);
				running = true;
				await assertEmpty(adminUserId);
				const entry = store.takeToken(token, { owner: adminUserId });
				if (entry.kind !== KIND)
					throw new MigrationError("session-expired", "Choose the files again", { status: 410 });
				let stageDir = null;
				try {
					// without a stored default site the instance keeps its own: every start needs that row
					const defaultSite = (await readData(entry.stageDir, "settings_default_site")).setting.length > 0;
					const taken = { users, custom_nginx: customNginx, settings_default_site: defaultSite };
					const types = TYPES_TAKEN.filter((typeId) => taken[typeId] ?? true);
					stageDir = await store.createStageDir("restore");
					await cp(entry.stageDir, stageDir, { recursive: true, verbatimSymlinks: true });
					if (!users) await giveAllTo(stageDir, adminUserId);
					await keepOwnFiles(stageDir, types);
					return { stageDir, types, project: entry.file };
				} catch (error) {
					await withoutStage(stageDir);
					// the 30 minutes can end while the stage is copied: this then says the session has expired
					if (error.code === "ENOENT") store.takeToken(token, { owner: adminUserId });
					throw error;
				}
			};
			try {
				const result = await backup.takeOver(access, { prepare });
				store.dropToken(token);
				return result;
			} finally {
				if (running) applying.delete(token);
			}
		},

		cancel: (access, token) => {
			const owner = adminOf(access);
			try {
				store.takeToken(token, { owner });
			} catch (error) {
				if (error.code === "token-expired") return;
				throw error;
			}
			if (applying.has(token)) {
				throw Object.assign(new BackupError("busy", "The takeover is running"), { status: 409 });
			}
			store.dropToken(token);
		},
	};
};

export { createMigrationService };
