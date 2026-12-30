import { open } from "node:fs/promises";
import Database from "better-sqlite3";
import knexFactory from "knex";
import { detachedConfig } from "../database/detached-migrations.js";
import { knexConfigOf } from "../database/knex-config.js";
import { prepareMigrations } from "../database/legacy-develop.js";
import { dataTables, runMigrations } from "../database/schema.js";
import errs from "../error.js";
import { MigrationError } from "./errors.js";

// The database of an older installation: checked before anything of it runs, then brought to this version in the stage

const MAGIC = "SQLite format 3\0";
const NEEDED = ["migrations", "user", "auth", "user_permission", "proxy_host", "certificate", "access_list", "setting"];
const VIRTUAL_TABLE = /^\s*create\s+virtual\b/iu;
const MAX_VALUE = 4 * 1024 ** 2;
const MAX_ROWS = 100_000;
// the rows that are left behind anyway, by far the most of an old database
const EMPTIED = ["audit_log"];
const MYSQL_TEXT = 65_535;
const VARCHAR = /char/iu;
const TEXT = /^text$/iu;

const damaged = (options) =>
	new MigrationError("database-damaged", "The database of the old installation is damaged", options);
const unexpected = (names) =>
	new MigrationError("database-unexpected", "The database holds objects that neither project creates", {
		details: names,
	});

const quoted = (name) => `"${name.replaceAll('"', '""')}"`;

const isSqlite = async (file) => {
	const handle = await open(file, "r");
	try {
		const { buffer } = await handle.read(Buffer.alloc(16), 0, 16, 0);
		return buffer.toString("latin1") === MAGIC;
	} finally {
		await handle.close();
	}
};

// neither project creates a trigger, a view, a virtual table or a generated column; each could run SQL of the file's
// author during the migrations
const refuseCode = (db) => {
	const objects = db.prepare("select type, name, sql from sqlite_master").all();
	const foreign = objects.filter(
		({ type, sql }) => type === "trigger" || type === "view" || (type === "table" && VIRTUAL_TABLE.test(sql ?? "")),
	);
	if (foreign.length > 0) throw unexpected(foreign.map(({ type, name }) => `${type} ${name}`));
	const tables = objects
		.filter(({ type, name }) => type === "table" && !name.startsWith("sqlite_"))
		.map(({ name }) => name);
	const generated = tables.flatMap((table) =>
		db
			.prepare("select name from pragma_table_xinfo(?) where hidden <> 0")
			.all(table)
			.map(({ name }) => `column ${table}.${name}`),
	);
	if (generated.length > 0) throw unexpected(generated);
	return tables;
};

const refuseHugeContent = (db, tables) => {
	for (const table of tables) {
		if (EMPTIED.includes(table)) continue;
		const { rows } = db.prepare(`select count(*) as rows from ${quoted(table)}`).get();
		if (rows > MAX_ROWS)
			throw new MigrationError("too-large", "A table has too many rows", { status: 413, details: [table] });
		for (const { name } of db.prepare("select name from pragma_table_info(?)").all(table)) {
			const column = quoted(name);
			const found = db
				.prepare(`select 1 from ${quoted(table)} where octet_length(${column}) > ? limit 1`)
				.get(MAX_VALUE);
			if (found) {
				throw new MigrationError("too-large", "A stored value is too large", {
					status: 413,
					details: [`${table}.${name}`],
				});
			}
		}
	}
};

/** Refuses a file that is no intact database of one of the two projects, and empties the tables that stay behind */
const checkDatabase = async (file) => {
	if (!(await isSqlite(file))) throw damaged();
	let db;
	try {
		db = new Database(file);
		db.pragma("trusted_schema = OFF");
		db.pragma("cell_size_check = ON");
		// first: reading a damaged schema can fail anywhere
		if (db.pragma("integrity_check(1)", { simple: true }) !== "ok") throw damaged();
		const tables = refuseCode(db);
		const missing = NEEDED.filter((table) => !tables.includes(table));
		if (missing.length > 0) {
			throw new MigrationError("database-unknown", "This is not a database of one of the two projects", {
				details: missing,
			});
		}
		refuseHugeContent(db, tables);
		for (const table of EMPTIED) if (tables.includes(table)) db.prepare(`delete from ${quoted(table)}`).run();
	} catch (error) {
		throw error instanceof MigrationError ? error : damaged({ cause: error });
	} finally {
		db?.close();
	}
};

/** The staged copy: thrown away after use, so no write waits for the disk */
const openStaged = async (file) => {
	const knex = knexFactory(knexConfigOf({ engine: "sqlite", file }));
	await knex.raw("pragma synchronous = off");
	return knex;
};

/**
 * What the migrations drop without a trace: the per host switches that this version does not have
 *
 * @returns {Promise<Array<{ code: string, names: string[] }>>}
 */
const readDropped = async (knex, project) => {
	if (project !== "npm") return [];
	const info = await knex("proxy_host").columnInfo();
	const hosts = await knex("proxy_host").where("is_deleted", 0).orderBy("id");
	const nameOf = (host) => {
		try {
			return JSON.parse(host.domain_names).join(", ");
		} catch {
			return `#${host.id}`;
		}
	};
	const without = (column, value) =>
		column in info ? hosts.filter((host) => Number(host[column]) === value).map(nameOf) : [];
	return [
		{ code: "cache-assets", names: without("caching_enabled", 1) },
		{ code: "block-exploits", names: without("block_exploits", 0) },
		{ code: "websockets", names: without("allow_websocket_upgrade", 0) },
	].filter(({ names }) => names.length > 0);
};

/**
 * Brings the staged database to this version, like the first start with an old data folder, without touching the
 * instance's files or the network
 */
const convertDatabase = async (knex, { root, log }) => {
	try {
		await prepareMigrations(knex, { log, backup: async () => {} });
		await runMigrations(knex, detachedConfig(root));
	} catch (error) {
		if (error instanceof errs.UnknownMigrationsError) {
			throw new MigrationError(
				"newer-database",
				"The database was written by a version this NPMpro does not know",
				{
					details: error.names,
					cause: error,
				},
			);
		}
		if (error instanceof errs.UnknownAuthRequestError) {
			throw new MigrationError("unknown-auth-request", error.message, { cause: error });
		}
		log.error(`The database of the old installation could not be converted: ${error.message}`);
		throw new MigrationError("conversion-failed", "The database of the old installation could not be converted", {
			cause: error,
		});
	}
};

/** The columns with a value that MySQL, MariaDB or PostgreSQL would refuse, as "table.column" */
const serverRefusals = async (knex) => {
	const out = [];
	for (const table of await dataTables(knex)) {
		for (const [column, { type, maxLength }] of Object.entries(await knex(table).columnInfo())) {
			const isText = TEXT.test(type);
			if (!(isText || VARCHAR.test(type))) continue;
			const max = Number(maxLength);
			const query = knex(table).where((or) => {
				or.whereRaw("instr(??, char(0)) > 0", [column]);
				if (isText) or.orWhereRaw("octet_length(??) > ?", [column, MYSQL_TEXT]);
				else if (max > 0) or.orWhereRaw("length(??) > ?", [column, max]);
			});
			if (await query.first(column)) out.push(`${table}.${column}`);
		}
	}
	return out;
};

export { checkDatabase, convertDatabase, openStaged, readDropped, serverRefusals };
