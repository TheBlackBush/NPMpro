import { migrate as logger } from "../logger.js";

const migrateName = "drop_oidc_config_setting";

/**
 * Migrate: removes the setting `oidc-config`, which nothing writes (the stored OIDC settings are `oidc`); an older
 * install may still carry the row.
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
