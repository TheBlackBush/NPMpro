import { migrate as logger } from "../logger.js";

const migrateName = "rate_limit";
const HOST_TABLES = ["proxy_host", "redirection_host", "dead_host"];

// the values a place limits with; the defaults are the Normal preset (10 r/s, burst 20, served at once)
const RATE_COLUMNS = [
	["npmpro_rate_limit_rate", (t) => t.integer("npmpro_rate_limit_rate").unsigned().notNull().defaultTo(10)],
	["npmpro_rate_limit_unit", (t) => t.string("npmpro_rate_limit_unit", 1).notNull().defaultTo("s")],
	["npmpro_rate_limit_burst", (t) => t.integer("npmpro_rate_limit_burst").unsigned().notNull().defaultTo(20)],
	["npmpro_rate_limit_excess", (t) => t.string("npmpro_rate_limit_excess", 16).notNull().defaultTo("nodelay")],
	["npmpro_rate_limit_delay", (t) => t.integer("npmpro_rate_limit_delay").unsigned().notNull().defaultTo(0)],
];

// off for every existing host: an off host renders as before
const HOST_COLUMNS = [
	["npmpro_rate_limit_enabled", (t) => t.boolean("npmpro_rate_limit_enabled").notNull().defaultTo(false)],
	...RATE_COLUMNS,
	["npmpro_rate_limit_status", (t) => t.integer("npmpro_rate_limit_status").unsigned().notNull().defaultTo(429)],
	["npmpro_rate_limit_dry_run", (t) => t.boolean("npmpro_rate_limit_dry_run").notNull().defaultTo(false)],
	["npmpro_rate_limit_exclude", (t) => t.json("npmpro_rate_limit_exclude").notNull().defaultTo([])],
	["npmpro_rate_limit_private", (t) => t.boolean("npmpro_rate_limit_private").notNull().defaultTo(false)],
];

// a location follows the host's limit unless it sets its own values or no limit
const LOCATION_COLUMNS = [
	["npmpro_rate_limit_mode", (t) => t.string("npmpro_rate_limit_mode", 8).notNull().defaultTo("host")],
	...RATE_COLUMNS,
];

const addColumns = async (knex, table, columns) => {
	// MySQL DDL is not transactional, so a rerun after a partial run must work
	for (const [name, add] of columns) {
		if (!(await knex.schema.hasColumn(table, name))) await knex.schema.alterTable(table, add);
	}
	logger.info(`[${migrateName}] ${table} Table altered`);
};

/**
 * Migrate: the rate limit of the proxy, redirection and 404 hosts and of custom locations, off everywhere
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @returns {Promise}
 */
const up = async (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);
	for (const table of HOST_TABLES) await addColumns(knex, table, HOST_COLUMNS);
	await addColumns(knex, "npmpro_location", LOCATION_COLUMNS);
};

/**
 * Undo Migrate
 *
 * @param   {Object}  _knex
 * @returns {Promise}
 */
const down = (_knex) => {
	throw new Error(`[${migrateName}] You can't migrate down this one.`);
};

export { down, up };
