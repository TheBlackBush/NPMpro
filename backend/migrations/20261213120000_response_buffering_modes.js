import { migrate as logger } from "../logger.js";

const migrateName = "response_buffering_modes";
const COLUMN = "npmpro_proxy_response_buffering";
const TABLES = ["proxy_host", "npmpro_location"];
// the API's modes (schema/common.json); a migration keeps its own copy
const MODES = ["on_auto", "on_forced", "ram_only_auto", "ram_only_forced", "off_auto", "off_forced"];
const TEXT_TYPE = /char|text/iu;

/**
 * Migrate: response buffering of proxy hosts and custom locations becomes one of six modes. The switch that was on
 * (it wrote proxy_buffering off) becomes off_auto, the rest on_auto, so every host renders the lines it had
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @returns {Promise}
 */
const up = async (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);
	for (const table of TABLES) {
		// a column that already holds text (an older develop image database, or a rerun after a partial run: MySQL
		// DDL is not transactional) keeps its type and its modes
		const { type } = (await knex(table).columnInfo())[COLUMN];
		if (!TEXT_TYPE.test(String(type))) {
			await knex.schema.alterTable(table, (t) =>
				t.string(COLUMN, 255).notNullable().defaultTo("on_auto").alter(),
			);
		}
		// in this order, so a rerun keeps the values it already mapped
		await knex(table)
			.whereIn(COLUMN, ["1", "true"])
			.update({ [COLUMN]: "off_auto" });
		await knex(table)
			.whereNotIn(COLUMN, MODES)
			.update({ [COLUMN]: "on_auto" });
		logger.info(`[${migrateName}] ${table} Table altered`);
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
