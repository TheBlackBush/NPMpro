import { migrate as logger } from "../logger.js";

const migrateName = "crowdsec_bot_detection_off";
const COLUMN = "npmpro_crowdsec_bot_detection_off";

/**
 * Migrate: turn off only CrowdSec's bot detection for a proxy host or a custom location, off for the existing ones
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @returns {Promise}
 */
const up = async (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);

	for (const tableName of ["proxy_host", "npmpro_location"]) {
		// MySQL DDL is not transactional, so a rerun after a partial run must work
		if (await knex.schema.hasColumn(tableName, COLUMN)) continue;
		await knex.schema.alterTable(tableName, (table) => {
			table.integer(COLUMN).notNull().unsigned().defaultTo(0);
		});
		logger.info(`[${migrateName}] ${tableName}.${COLUMN} added`);
	}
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
