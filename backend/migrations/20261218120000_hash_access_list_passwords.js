import bcrypt from "bcryptjs";
import { migrate as logger } from "../logger.js";

const migrateName = "hash_access_list_passwords";
// a migration keeps its own copy of the hash prefixes (lib/htpasswd.js isPasswordHash)
const HASH = /^(?:\$2[aby]?\$|\$apr1\$|\$1\$|\$5\$|\$6\$|\{SHA\}|\{SSHA\})[^\s\p{Cc}]*$/u;

/**
 * Migrate: a list user that nginx-proxy-manager stored with the password itself gets a bcrypt hash, so the next save
 * does not write the clear text into the access file
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @returns {Promise}
 */
const up = async (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);
	const rows = await knex("access_list_auth").select("id", "password");
	let hashed = 0;
	for (const { id, password } of rows) {
		if (!password || HASH.test(password)) continue;
		await knex("access_list_auth")
			.where({ id })
			.update({ password: await bcrypt.hash(password, 5) });
		hashed += 1;
	}
	logger.info(`[${migrateName}] ${hashed} clear text passwords hashed`);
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
