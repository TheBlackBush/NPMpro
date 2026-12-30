import { open } from "node:fs/promises";
import Database from "better-sqlite3";
import knexFactory from "knex";
import { detachedConfig } from "../database/detached-migrations.js";
import { knexConfigOf } from "../database/knex-config.js";
import { prepareMigrations } from "../database/legacy-develop.js";
import { dataTables, runMigrations } from "../database/schema.js";
import errs from "../error.js";
import { MigrationError } from "./errors.js";
import { isDiskFull, noSpace } from "./take-files.js";

// The database of an older installation: checked before anything of it runs, then brought to this version in the stage

const MAGIC = "SQLite format 3\0";
const NEEDED = ["migrations", "user", "auth", "user_permission", "proxy_host", "certificate", "access_list", "setting"];
// SQLite stores a statement with these words in front, however it was written, and runs what the text says, not what the
// type column of its row says
const TABLE_STATEMENT = /^CREATE TABLE /u;
const INDEX_STATEMENT = /^CREATE (?:UNIQUE )?INDEX /u;
// names SQLite keeps for itself, or looks up before its own pragma functions
const RESERVED = /^(?:sqlite|pragma)_/iu;
const INTERNAL_TABLES = new Set(["sqlite_sequence", "sqlite_stat1", "sqlite_stat4"]);
const AUTOMATIC_INDEX = /^sqlite_autoindex_/u;
// far above any real one, which has about a hundred objects
const MAX_OBJECTS = 5000;
// what SQLite's parser skips or takes as a name or text; a CHECK outside of these is a constraint, the word is reserved
const QUOTED_OR_COMMENT =
	/--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'[^']*(?:''[^']*)*'|"[^"]*(?:""[^"]*)*"|`[^`]*(?:``[^`]*)*`|\[[^\]]*\]/gu;
const CHECK = /\bcheck\b/iu;
// a DEFAULT that is a value and no expression
const LITERAL =
	/^\s*(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|0x[\da-f]+|x?'[^']*(?:''[^']*)*'|"[^"]*(?:""[^"]*)*"|null|true|false|current_(?:time|date|timestamp))\s*$/iu;
// these tables name their rows with a text
const TEXT_IDS = /^setting$|_session$/u;
// the last bytes of a journal that names a super-journal: SQLite would delete the file it names
const JOURNAL_MAGIC = Buffer.from([0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7]);
const PLACE = /^(?:location \d+ of )?proxy host \d+(?=:)/u;
const FAILED_MIGRATION = /^migration file "(?<name>[\w.-]+)" failed$/u;
const STACK_LINE = /^\s+at /u;
const MAX_VALUE = 4 * 1024 ** 2;
const MAX_ROWS = 100_000;
// the rows that are left behind anyway, by far the most of an old database
const EMPTIED = ["audit_log"];
// how the preview names the hosts of each table
const HOST_NAMES = {
	proxy_host: (row) => nameOf(row),
	redirection_host: (row) => nameOf(row),
	dead_host: (row) => nameOf(row),
	stream: (row) => `stream ${row.incoming_port}`,
};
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

// SQLite reads a stored statement up to the first zero character only
const isStatement = (text, pattern) => typeof text === "string" && pattern.test(text) && !text.includes("\0");
const isTableName = (name) => INTERNAL_TABLES.has(name) || !RESERVED.test(name);
const isPlainObject = ({ type, name, sql }) => {
	if (type === "table") return isStatement(sql, TABLE_STATEMENT) && isTableName(name);
	if (type !== "index") return false;
	// the index of a PRIMARY KEY or UNIQUE has no statement
	return sql === null ? AUTOMATIC_INDEX.test(name) : isStatement(sql, INDEX_STATEMENT) && !RESERVED.test(name);
};

// Only plain tables and indexes pass. Everything else neither project creates, and it could run SQL of the file's author
// during a check or a migration: triggers, views, virtual and shadow tables, and in a table generated columns, CHECK,
// DEFAULT expressions, indexes on an expression or with a WHERE
const foreignObjects = (db) => {
	const objects = db.prepare("select type, name, sql from sqlite_master").all();
	// the statement, not the function of that name: a table of the file could stand in for the function
	const listed = db.pragma("main.table_list").filter(({ name }) => name !== "sqlite_schema");
	const foreign = [
		...objects.filter((object) => !isPlainObject(object)).map(({ type, name }) => `${type} ${name}`),
		...listed
			.filter(({ type, name }) => type !== "table" || !isTableName(name))
			.map(({ type, name }) => `${type} table ${name}`),
	];
	if (foreign.length > 0) return { foreign, tables: [] };
	const tables = listed.map(({ name }) => name);
	for (const { type, name, sql } of objects) {
		if (type === "table" && CHECK.test(sql.replace(QUOTED_OR_COMMENT, " "))) {
			foreign.push(`check ${name}`);
		}
	}
	for (const table of tables) {
		for (const column of db.prepare("select name, hidden, dflt_value from pragma_table_xinfo(?)").all(table)) {
			if (column.hidden !== 0) foreign.push(`column ${table}.${column.name}`);
			if (column.dflt_value !== null && !LITERAL.test(column.dflt_value)) {
				foreign.push(`default ${table}.${column.name}`);
			}
		}
		for (const index of db.prepare("select name, partial from pragma_index_list(?)").all(table)) {
			const expression = db.prepare("select 1 from pragma_index_xinfo(?) where cid = -2").get(index.name);
			if (index.partial || expression) foreign.push(`index ${index.name}`);
		}
	}
	return { foreign, tables };
};

const refuseHugeSchema = (db) => {
	const { objects, bytes } = db
		.prepare(
			"select count(*) as objects, total(octet_length(type) + octet_length(name) + coalesce(octet_length(sql), 0)) as bytes from sqlite_master",
		)
		.get();
	if (objects > MAX_OBJECTS || bytes > MAX_VALUE) {
		throw new MigrationError("too-large", "The database has too large a schema", {
			status: 413,
			details: ["sqlite_schema"],
		});
	}
};

const refuseCode = (db) => {
	refuseHugeSchema(db);
	const { foreign, tables } = foreignObjects(db);
	if (foreign.length > 0) throw unexpected(foreign);
	return tables;
};

// ids become folder and file names: only the numbers both projects count with
const refuseOddIds = (db, tables) => {
	const odd = tables.filter(
		(table) =>
			!TEXT_IDS.test(table) &&
			db.prepare("select 1 from pragma_table_info(?) where lower(name) = 'id'").get(table) &&
			db.prepare(`select 1 from ${quoted(table)} where typeof(id) <> 'integer' or id < 1 limit 1`).get(),
	);
	if (odd.length > 0) throw unexpected(odd.map((table) => `${table}.id`));
};

const refuseSuperJournal = async (file) => {
	const handle = await open(`${file}-journal`, "r").catch((error) => {
		if (error.code !== "ENOENT") throw error;
		return null;
	});
	if (!handle) return;
	try {
		const { size } = await handle.stat();
		if (size < JOURNAL_MAGIC.length) return;
		const { buffer } = await handle.read(Buffer.alloc(8), 0, 8, size - 8);
		if (buffer.equals(JOURNAL_MAGIC)) {
			throw new MigrationError(
				"database-journal",
				"The database was copied in the middle of a change: stop the old container cleanly, then take its files again",
			);
		}
	} finally {
		await handle.close();
	}
};

// for the file's own connections: nothing its schema says is run
const distrust = (db) => {
	db.pragma("trusted_schema = OFF");
	db.pragma("ignore_check_constraints = ON");
	db.pragma("cell_size_check = ON");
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
	await refuseSuperJournal(file);
	let db;
	try {
		db = new Database(file);
		distrust(db);
		// first: the integrity check evaluates what the schema says
		const tables = refuseCode(db);
		if (db.pragma("integrity_check(1)", { simple: true }) !== "ok") throw damaged();
		const missing = NEEDED.filter((table) => !tables.includes(table));
		if (missing.length > 0) {
			throw new MigrationError("database-unknown", "This is not a database of one of the two projects", {
				details: missing,
			});
		}
		refuseHugeContent(db, tables);
		refuseOddIds(db, tables);
		for (const table of EMPTIED) if (tables.includes(table)) db.prepare(`delete from ${quoted(table)}`).run();
	} catch (error) {
		if (error instanceof MigrationError) throw error;
		throw isDiskFull(error) ? noSpace({ cause: error }) : damaged({ cause: error });
	} finally {
		db?.close();
	}
};

// knex logs the message of a failed statement or migration, which can quote a stored value: only the name of the
// migration goes on
const knexLogOf = (log) => ({
	warn: (message) => {
		const name = FAILED_MIGRATION.exec(String(message))?.groups.name;
		if (name) log.error(`The migration ${name} of the old database failed`);
	},
	error: () => {},
	deprecate: () => {},
	debug: () => {},
});

/** What may be logged of an error: its class, code and where it was thrown, never a line of its message */
const describeFailure = (error) =>
	[
		`${error?.name ?? "Error"}${error?.code ? ` ${error.code}` : ""}`,
		...String(error?.stack ?? "")
			.split("\n")
			.filter((line) => STACK_LINE.test(line) && !String(error.message).includes(line)),
	].join("\n");

/** The staged copy: thrown away after use, so no write waits for the disk */
const openStaged = async (file, { log = console } = {}) => {
	const config = knexConfigOf({ engine: "sqlite", file }, { log: knexLogOf(log) });
	const { afterCreate } = config.pool;
	const knex = knexFactory({
		...config,
		pool: {
			...config.pool,
			// every connection of the pool, also a later one
			afterCreate: (conn, done) =>
				afterCreate(conn, (error) => {
					try {
						distrust(conn);
						conn.pragma("synchronous = OFF");
						done(error, conn);
					} catch (failure) {
						done(failure, conn);
					}
				}),
		},
	});
	try {
		await knex.raw("select 1");
	} catch (error) {
		await knex.destroy();
		throw error;
	}
	return knex;
};

const nameOf = (host) => {
	try {
		return JSON.parse(host.domain_names).join(", ");
	} catch {
		return `#${host.id}`;
	}
};

const droppedSwitches = async (knex) => {
	const info = await knex("proxy_host").columnInfo();
	const hosts = await knex("proxy_host").where("is_deleted", 0).orderBy("id");
	const without = (column, value) =>
		column in info ? hosts.filter((host) => Number(host[column]) === value).map(nameOf) : [];
	return [
		{ code: "cache-assets", names: without("caching_enabled", 1) },
		{ code: "block-exploits", names: without("block_exploits", 0) },
		{ code: "websockets", names: without("allow_websocket_upgrade", 0) },
	].filter(({ names }) => names.length > 0);
};

/**
 * What the migrations drop without a trace: the per host switches that this version does not have
 *
 * @returns {Promise<Array<{ code: string, names: string[] }>>}
 */
const readDropped = async (knex, project) => {
	if (project !== "npm") return [];
	try {
		return await droppedSwitches(knex);
	} catch (error) {
		throw new MigrationError("database-unknown", "This is not a database of one of the two projects", {
			details: ["proxy_host"],
			cause: error,
		});
	}
};

/** The ids of the hosts that are on, by table */
const enabledHosts = async (knex) => {
	const out = new Map();
	for (const table of Object.keys(HOST_NAMES)) {
		const known = "enabled" in (await knex(table).columnInfo());
		out.set(table, new Set(known ? await knex(table).whereNot("enabled", 0).pluck("id") : []));
	}
	return out;
};

const switchedOff = async (knex, before) => {
	const names = [];
	for (const [table, ids] of before) {
		for (const row of await knex(table).where("enabled", 0).orderBy("id")) {
			if (ids.has(row.id)) names.push(HOST_NAMES[table](row));
		}
	}
	return names.length > 0 ? [{ code: "switched-off", names }] : [];
};

/**
 * Brings the staged database to this version, like the first start with an old data folder, without touching the
 * instance's files or the network
 *
 * @returns {Promise<Array<{ code: string, names: string[] }>>}  the hosts that were on and are off now, as a note
 */
const convertDatabase = async (knex, { root, log }) => {
	try {
		const before = await enabledHosts(knex);
		await prepareMigrations(knex, { log, backup: async () => {} });
		await runMigrations(knex, detachedConfig(root));
		return await switchedOff(knex, before);
	} catch (error) {
		// no cause here and below: its message holds the statement with its values
		if (isDiskFull(error)) throw noSpace();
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
			// the hosts, not the values: the message of the error holds them
			throw new MigrationError(
				"unknown-auth-request",
				"A proxy host uses a forward authentication value this NPMpro does not know",
				{ details: error.places.map((place) => PLACE.exec(place)?.[0] ?? "a proxy host") },
			);
		}
		// no message and no cause: a JSON error quotes what it could not read
		log.error(`The database of the old installation could not be converted: ${describeFailure(error)}`);
		throw new MigrationError("conversion-failed", "The database of the old installation could not be converted");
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

export { checkDatabase, convertDatabase, describeFailure, openStaged, readDropped, serverRefusals };
