import { readdir } from "node:fs/promises";
import { MIGRATIONS } from "./schema.js";

// NPMpro's migrations for a database that is not the one in use (an older installation that is taken over, a test).
// Two of them reach outside the database: recache_gravatars fetches pictures from the network, hard_delete removes
// picture files below the data folder. Knex cannot pass them options, so this source gives them a stand-in and a root.
// The DNS credentials migration runs as it is and seals with the instance key (made below the data folder when there is
// none), so that the converted rows can be read by this instance.

// biome-ignore lint/security/noSecrets: a migration file name
const GRAVATARS = "20260913183435_recache_gravatars.js";
const HARD_DELETE = "20261010135653_hard_delete.js";

const migrationNames = async () => (await readdir(MIGRATIONS.directory)).filter((name) => name.endsWith(".js")).sort();

/**
 * @param   {string}  root  the folder that stands in for the container's root, below it nothing of the instance
 * @returns {Object}  a knex migrationSource
 */
const detachedSource = (root) => ({
	getMigrations: migrationNames,
	getMigrationName: (name) => name,
	getMigration: async (name) => {
		const migration = await import(`${MIGRATIONS.directory}/${name}`);
		if (name === HARD_DELETE) {
			// without one the migration would work on the container's own files
			if (!root) throw new Error("the detached migrations need a root folder");
			return { ...migration, up: (knex) => migration.up(knex, { root }) };
		}
		if (name !== GRAVATARS) return migration;
		const fetchGravatar = () => "/images/default-avatar.jpg";
		return { ...migration, up: (knex) => migration.up(knex, { fetchGravatar }) };
	},
});

/** @returns {Object}  the config of runMigrations and knex.migrate */
const detachedConfig = (root) => ({ tableName: MIGRATIONS.tableName, migrationSource: detachedSource(root) });

export { detachedConfig, migrationNames };
