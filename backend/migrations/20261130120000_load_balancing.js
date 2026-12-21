import { migrate as logger } from "../logger.js";

const migrateName = "load_balancing";

// the balancing method and the first server's own options; the defaults are nginx's (round robin, weight=1,
// max_fails=1, fail_timeout=10s, not backup, not down), so an existing host renders as before
const OWNER_COLUMNS = [
	["npmpro_lb_method", (table) => table.string("npmpro_lb_method", 16).notNull().defaultTo("round_robin")],
	["npmpro_lb_hash_key", (table) => table.string("npmpro_lb_hash_key", 16).notNull().defaultTo("")],
	["npmpro_lb_weight", (table) => table.integer("npmpro_lb_weight").unsigned().notNull().defaultTo(1)],
	["npmpro_lb_max_fails", (table) => table.integer("npmpro_lb_max_fails").unsigned().notNull().defaultTo(1)],
	["npmpro_lb_fail_timeout", (table) => table.integer("npmpro_lb_fail_timeout").unsigned().notNull().defaultTo(10)],
	["npmpro_lb_backup", (table) => table.boolean("npmpro_lb_backup").notNull().defaultTo(false)],
	["npmpro_lb_down", (table) => table.boolean("npmpro_lb_down").notNull().defaultTo(false)],
];

// the extra servers of one owner, in order (the first server stays in the owner's forward_host and forward_port)
const serverTable = (name, ownerColumn, ownerTable) => (table) => {
	table.increments().primary();
	table.integer(ownerColumn).unsigned().notNull().references("id").inTable(ownerTable).onDelete("CASCADE");
	table.integer("position").unsigned().notNull().defaultTo(0);
	table.string("host", 255).notNull();
	table.integer("port").unsigned().notNull().defaultTo(0);
	table.integer("weight").unsigned().notNull().defaultTo(1);
	table.integer("max_fails").unsigned().notNull().defaultTo(1);
	table.integer("fail_timeout").unsigned().notNull().defaultTo(10);
	table.boolean("backup").notNull().defaultTo(false);
	table.boolean("down").notNull().defaultTo(false);
	table.unique([ownerColumn, "position"], { indexName: `${name}_owner_position` });
};

/**
 * Migrate
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @returns {Promise}
 */
const up = async (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);

	// MySQL DDL is not transactional, so a rerun after a partial run must work
	for (const owner of ["proxy_host", "npmpro_location"]) {
		for (const [name, add] of OWNER_COLUMNS) {
			if (!(await knex.schema.hasColumn(owner, name))) await knex.schema.alterTable(owner, add);
		}
	}
	for (const [name, ownerColumn, ownerTable] of [
		["npmpro_proxy_host_server", "proxy_host_id", "proxy_host"],
		["npmpro_location_server", "location_id", "npmpro_location"],
	]) {
		if (!(await knex.schema.hasTable(name))) {
			await knex.schema.createTable(name, serverTable(name, ownerColumn, ownerTable));
		}
	}
	logger.info(`[${migrateName}] server tables and balancing columns added`);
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
