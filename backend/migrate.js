import { chmod } from "node:fs/promises";
import db from "./db.js";
import { isSqlite, sqliteFile } from "./lib/config.js";
import { BACKUP_REASON, prepareMigrations } from "./lib/database/legacy-develop.js";
import { backupBeforeConversion, backupSqlite } from "./lib/database/sqlite-backup.js";
import { rooted } from "./lib/paths.js";
import { migrate as logger } from "./logger.js";

const migrationConfig = { tableName: "migrations", directory: "migrations" };
// VACUUM INTO writes a consistent copy, also while the database is in WAL mode
const backup = {
	dir: rooted("/data/backups/database"),
	copy: (file) => db().raw("VACUUM INTO ?", [file]),
	log: logger,
};

// Two first starts on one empty database can each insert knex's lock row; knex then updates two rows, counts two and
// reports "Migration table is already locked" for good. A lock that is held (is_locked = 1) is never touched.
const dropDoubledLockRows = async (knex) => {
	const table = `${migrationConfig.tableName}_lock`;
	if (!(await knex.schema.hasTable(table))) return;
	const rows = await knex(table).select("index", "is_locked").orderBy("index");
	if (rows.length < 2 || rows.some((row) => Number(row.is_locked) !== 0)) return;
	const removed = await knex(table).where("index", ">", rows[0].index).where("is_locked", 0).del();
	logger.warn(`Removed ${removed} doubled row(s) from ${table}`);
};

const migrateUp = async () => {
	// unknown migrations stop the start before any change; a database of an older develop image is converted first
	await prepareMigrations(db(), {
		log: logger,
		backup: async () => {
			if (isSqlite()) {
				const version = await db().migrate.currentVersion(migrationConfig);
				await backupBeforeConversion({ ...backup, version, reason: BACKUP_REASON });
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
			await backupSqlite({ ...backup, version, reason: `${pending.length} migration(s)` });
		}
	}

	await dropDoubledLockRows(db());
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
		// biome-ignore lint/security/noSecrets: a SQLite pragma, not a secret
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

export { dropDoubledLockRows, migrateUp };
