import { migrate as logger } from "../logger.js";

const migrateName = "drop_oidc_config_setting";

/**
 * Migrate: nothing writes the setting `oidc-config` any more (the stored OIDC settings are `oidc`); an install that
 * came from nginx-proxy-manager may still carry the old row, which start-up used to delete on every start.
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @returns {Promise}
 */
const up = async (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);
	await knex("setting").where({ id: "oidc-config" }).del();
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
