import { leftoverTables } from "../lib/database/legacy-develop.js";
import { migrate as logger } from "../logger.js";

const migrateName = "drop_leftover_knex_tables";

/**
 * Migrate: an install that came from nginx-proxy-manager still has its empty knex_migrations tables, which a database
 * move refuses. NPMpro's own bookkeeping table is `migrations` and is never touched.
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @returns {Promise}
 */
const up = async (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);
	await leftoverTables(knex, { log: logger });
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
