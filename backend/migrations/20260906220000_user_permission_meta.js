import { migrate as logger } from "../logger.js";

const migrateName = "user_permission_meta";

/**
 * Migrate: the meta column of user_permission, as nginx-proxy-manager 2.17.0 adds it. NPMpro does not read it; the
 * column keeps every database on one schema, and a database from that version lists this migration by name.
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @returns {Promise}
 */
const up = async (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);
	// a database from nginx-proxy-manager 2.17.0 or newer has the column already; MySQL DDL is not transactional, so a
	// rerun after a partial run must work too
	if (await knex.schema.hasColumn("user_permission", "meta")) {
		logger.info(`[${migrateName}] user_permission.meta exists already`);
		return;
	}
	await knex.schema.alterTable("user_permission", (table) => {
		table.json("meta").nullable();
	});
	logger.info(`[${migrateName}] user_permission Table altered`);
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
