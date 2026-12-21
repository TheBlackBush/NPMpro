import { migrate as logger } from "../logger.js";

const migrateName = "stream_rate_limit";

// off for every existing stream: an off stream renders as before
const COLUMNS = [
	["npmpro_rate_limit_enabled", (t) => t.boolean("npmpro_rate_limit_enabled").notNull().defaultTo(false)],
	[
		"npmpro_rate_limit_connections",
		(t) => t.integer("npmpro_rate_limit_connections").unsigned().notNull().defaultTo(10),
	],
	["npmpro_rate_limit_dry_run", (t) => t.boolean("npmpro_rate_limit_dry_run").notNull().defaultTo(false)],
];

/**
 * Migrate: the connection limit of streams, off everywhere
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @returns {Promise}
 */
const up = async (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);
	// MySQL DDL is not transactional, so a rerun after a partial run must work
	for (const [name, add] of COLUMNS) {
		if (!(await knex.schema.hasColumn("stream", name))) await knex.schema.alterTable("stream", add);
	}
	logger.info(`[${migrateName}] stream Table altered`);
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
