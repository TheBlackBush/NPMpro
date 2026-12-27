import { migrate as logger } from "../logger.js";

const migrateName = "user_username";
const INDEX = "user_npmpro_username_uq";
// an index that is already there: SQLite and Postgres say "already exists", MySQL "Duplicate key name"
const INDEX_EXISTS = /exists|duplicate key name/iu;

/**
 * Migrate: the username of a user, an extra beside the email address
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @returns {Promise}
 */
const up = async (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);

	// MySQL DDL is not transactional, so a rerun after a partial run must work
	if (!(await knex.schema.hasColumn("user", "npmpro_username"))) {
		await knex.schema.alterTable("user", (table) => {
			// lower case, null for a user without one (lib/username.js)
			table.string("npmpro_username", 32).nullable();
		});
	}

	// several users without a username (NULL) are allowed by the unique index on every supported database
	try {
		await knex.schema.alterTable("user", (table) => {
			table.unique(["npmpro_username"], { indexName: INDEX });
		});
	} catch (err) {
		if (!INDEX_EXISTS.test(String(err.message))) throw err;
	}
	logger.info(`[${migrateName}] user.npmpro_username added`);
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
