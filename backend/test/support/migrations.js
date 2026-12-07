import { readdir } from "node:fs/promises";
import { engineOf } from "../../lib/database/engine.js";
import { dataTables, MIGRATIONS } from "../../lib/database/schema.js";

// recache_gravatars fetches avatars from the network and hard_delete removes avatar files below /data. Knex cannot pass
// them options, so the test source gives them a stand-in fetch and a throwaway root (db.dir).
// biome-ignore lint/security/noSecrets: a migration file name
const GRAVATARS = "20260913183435_recache_gravatars.js";
const HARD_DELETE = "20261010135653_hard_delete.js";

const migrationNames = async () => (await readdir(MIGRATIONS.directory)).filter((name) => name.endsWith(".js")).sort();

const sourceFor = (db) => ({
	getMigrations: migrationNames,
	getMigrationName: (name) => name,
	getMigration: async (name) => {
		const migration = await import(`${MIGRATIONS.directory}/${name}`);
		if (name === HARD_DELETE) return { ...migration, up: (knex) => migration.up(knex, { root: db.dir }) };
		if (name !== GRAVATARS) return migration;
		const fetchGravatar = () => "/images/default-avatar.jpg";
		return { ...migration, up: (knex) => migration.up(knex, { fetchGravatar }) };
	},
});

const configFor = (db) => ({
	tableName: MIGRATIONS.tableName,
	migrationSource: sourceFor(db),
});

/**
 * Builds a database of a given age: the migrations in knex's order, up to and including one file
 *
 * @param   {Object}  knex
 * @param   {Object}  db    the tempSqlite the knex belongs to
 * @param   {string}  last  file name, e.g. "20260802121623_unique_constraints.js"
 * @returns {Promise}
 */
const migrateThrough = async (knex, db, last) => {
	if (!(await migrationNames()).includes(last)) throw new Error(`no migration ${last}`);
	const config = configFor(db);
	while (true) {
		const [done] = await knex.migrate.list(config);
		if (done.some((item) => (item.name ?? item) === last)) return;
		await knex.migrate.up(config);
	}
};

const migrateRest = (knex, db) => knex.migrate.latest(configFor(db));

// token_valid_after is added with the time of the migration as its default; the snapshot keeps a placeholder instead
const steady = (sql) =>
	sql.replace(/(npmpro_token_valid_after" bigint NOT NULL DEFAULT )'\d+'/u, "$1'<migration time>'");

/**
 * Every table, index and trigger as sqlite_master stores it, sorted; the migration bookkeeping is left out
 */
const schemaSnapshot = async (knex) => {
	const rows = await knex("sqlite_master")
		.select("type", "name", "tbl_name", "sql")
		.where("name", "not like", "sqlite_%")
		.where("tbl_name", "not like", "migrations%")
		.orderBy(["type", "name"]);
	return rows.map(({ type, name, tbl_name: table, sql }) => ({ type, name, table, sql: sql ? steady(sql) : null }));
};

const TOKEN_DEFAULT = /token_valid_after$/u;

/**
 * Tables, columns (type, nullable, default, length), SQLite index names and migration names of any engine. Column order
 * and the CREATE TABLE text are left out: SQLite adds a column back at the end of its table, and knex's table rebuild
 * rewrites the text.
 */
const structureOf = async (knex) => {
	const tables = (await dataTables(knex)).sort();
	const columns = {};
	for (const table of tables) {
		const info = await knex(table).columnInfo();
		columns[table] = Object.fromEntries(
			Object.keys(info)
				.sort((a, b) => a.localeCompare(b))
				.map((name) => {
					const { type, nullable, defaultValue, maxLength } = info[name];
					const stable = TOKEN_DEFAULT.test(name) ? "<migration time>" : defaultValue;
					return [name, { type, nullable, defaultValue: stable, maxLength }];
				}),
		);
	}
	const indexes =
		engineOf(knex) === "sqlite"
			? (
					await knex("sqlite_master")
						.where({ type: "index" })
						.whereNotNull("sql")
						.whereNot("tbl_name", "like", "migrations%")
						.pluck("name")
				).sort()
			: [];
	const migrations = (await knex("migrations").pluck("name")).sort();
	return { tables, columns, indexes, migrations };
};

/** SQLite: the format of test/fixtures/develop-structure.json */
const pragmaStructure = async (knex) => {
	const out = {};
	const tables = await knex("sqlite_master")
		.where({ type: "table" })
		.whereNot("name", "like", "sqlite_%")
		.pluck("name");
	for (const table of tables.sort()) {
		const rows = await knex.raw("select * from pragma_table_info(?)", [table]);
		out[table] = rows
			.map(({ name, type, notnull, dflt_value: dflt, pk }) => {
				const value = TOKEN_DEFAULT.test(name) && dflt !== null ? "<migration time>" : dflt;
				return `${name} ${type}${notnull ? " NN" : ""}${value === null ? "" : ` =${value}`}${pk ? " PK" : ""}`;
			})
			.sort();
		out[`${table}#idx`] = (
			await knex("sqlite_master").where({ type: "index", tbl_name: table }).whereNotNull("sql").pluck("name")
		).sort();
	}
	return out;
};

export { migrateRest, migrateThrough, migrationNames, pragmaStructure, schemaSnapshot, structureOf };
