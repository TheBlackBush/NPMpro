import { chmod, mkdir, readdir, rm } from "node:fs/promises";
import db from "./db.js";
import { isSqlite, sqliteFile } from "./lib/config.js";
import { BACKUP_REASON, prepareMigrations } from "./lib/database/legacy-develop.js";
import { rooted } from "./lib/paths.js";
import { migrate as logger } from "./logger.js";

const migrationConfig = { tableName: "migrations", directory: "migrations" };
const backupDir = rooted("/data/backups/database");
const keepBackups = 5;
const backupPattern = /^database-.+\.sqlite$/u;

/**
 * Copies the sqlite database before pending migrations change it, so an upgrade can be undone by
 * restoring the copy and starting the previous image. Keeps the newest few backups.
 *
 * @param   {String}  version  current database version
 * @param   {String}  reason   what the copy is for, in the log line
 * @returns {Promise}
 */
const backupSqlite = async (version, reason) => {
	await mkdir(backupDir, { recursive: true, mode: 0o700 });
	const stamp = new Date().toISOString().replaceAll(/[:.]/gu, "-");
	const file = `${backupDir}/database-${stamp}-v${version}.sqlite`;
	// VACUUM INTO writes a consistent copy, also while the database is in WAL mode
	await db().raw("VACUUM INTO ?", [file]);
	logger.info(`Database backed up to ${file} before ${reason}`);

	const backups = (await readdir(backupDir)).filter((name) => backupPattern.test(name)).sort();
	for (const name of backups.slice(0, -keepBackups)) {
		await rm(`${backupDir}/${name}`, { force: true });
	}
};

const migrateUp = async () => {
	// unknown migrations stop the start before any change; a database of an older develop image is converted first
	await prepareMigrations(db(), {
		log: logger,
		backup: async () => {
			if (isSqlite()) {
				const version = await db().migrate.currentVersion(migrationConfig);
				await backupSqlite(version, BACKUP_REASON);
			} else {
				logger.warn(
					`No copy of a MySQL or Postgres database is taken before ${BACKUP_REASON}; keep your own backup of it`,
				);
			}
		},
	});
	const version = await db().migrate.currentVersion(migrationConfig);
	logger.info("Current database version:", version);

	// a fresh database has nothing worth backing up
	if (isSqlite() && version !== "none") {
		const [, pending] = await db().migrate.list(migrationConfig);
		if (pending.length > 0) {
			await backupSqlite(version, `${pending.length} migration(s)`);
		}
	}

	const result = await db().migrate.latest(migrationConfig);

	if (isSqlite()) {
		await db().raw("PRAGMA journal_mode = WAL");
		// full auto_vacuum gives freed pages back on every commit, so the database is only rewritten (VACUUM, which
		// needs the time and the free space of a whole copy) once, to switch an older database to it
		const pragma = await db().raw("PRAGMA auto_vacuum");
		const autoVacuum = (Array.isArray(pragma) ? pragma[0] : pragma)?.auto_vacuum;
		if (Number(autoVacuum) !== 1) {
			await db().raw("PRAGMA auto_vacuum = 1");
			await db().raw("VACUUM");
			logger.info("Sqlite database switched to auto_vacuum and vacuumed once");
		}
		// the write-ahead log can still hold old pages (old secrets)
		await db().raw("PRAGMA wal_checkpoint(TRUNCATE)");
		// a database created by this start got the default mode; only the backend reads it (SQLite gives the -wal and
		// -shm files the mode of the database when it creates them again)
		for (const suffix of ["", "-wal", "-shm"]) {
			await chmod(`${sqliteFile()}${suffix}`, 0o600).catch(() => {});
		}
		await db().raw("PRAGMA optimize");
	}

	return result;
};

export { migrateUp };
