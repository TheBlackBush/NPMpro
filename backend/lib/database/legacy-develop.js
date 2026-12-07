import { readdir } from "node:fs/promises";
import errs from "../error.js";
import { engineOf } from "./engine.js";
import { MIGRATIONS } from "./schema.js";

// Older develop image databases list 13 migrations NPMpro has no file for. They change the schema and data in
// ways NPMpro's code does not read (admin flag, buffering modes, renamed columns, UTC dates, ...). Before knex runs,
// such a database is turned back into the shape NPMpro's own chain has just before 20261023120000_dns_credentials, and
// its migrations table into the one of a release-image database; knex then runs NPMpro's own migrations on it.

const BACKUP_REASON = "the conversion of an older develop image database";

const DEVELOP_ONLY = [
	"20261025170922_utc_dates.js",
	"20261106000930_location_auth_request_global.js",
	"20261106144700_user_is_admin.js",
	"20261108114500_location_type_without_space.js",
	"20261108232614_not_null_user_permission_meta.js",
	"20261115200436_proxy_buffering.js",
	"20261115200829_disable_columns.js",
	"20261119002126_drop_dns_challenge.js",
	"20261130122500_setting_meta_to_columns.js",
	"20261130124500_location_column_names.js",
	"20261130215000_consistent_defaults.js",
	"20261130222038_nullable_placeholders.js",
	"20261204114207_revoked_sessions.js",
];
// NPMpro has the first as a file since nginx-proxy-manager 2.17.0 wrote it too
const DEVELOP_KNOWN = ["20260906220000_user_permission_meta.js", ...DEVELOP_ONLY];
// the image deletes these rows at every start; NPMpro has the files, and 20260161994605_reset_button_values would
// switch caching, block exploits and websockets off on every host if it ran again
const RESTORED_OLD = [
	"14022026145603_http3_support.js",
	"20260161994605_reset_button_values.js",
	"202602081406011_new_proxy_buttons.js",
	"202602142050081_new_and_split_proxy_buttons.js",
	"20261402145603_http3_support.js",
];

/**
 * What the migrations table says about the database: rows of the develop image, and rows of no known migration
 *
 * @param   {Object}  knex
 * @param   {Object}  [options]
 * @param   {string}  [options.directory]  the migrations folder
 * @returns {Promise<{ develop: boolean, unknown: string[] }>}
 */
const inspectMigrations = async (knex, { directory = MIGRATIONS.directory } = {}) => {
	if (!(await knex.schema.hasTable(MIGRATIONS.tableName))) return { develop: false, unknown: [] };
	const names = await knex(MIGRATIONS.tableName).pluck("name");
	const files = new Set((await readdir(directory)).filter((name) => name.endsWith(".js")));
	const known = new Set(DEVELOP_KNOWN);
	return {
		develop: names.some((name) => DEVELOP_ONLY.includes(name)),
		unknown: names.filter((name) => !(files.has(name) || known.has(name))).sort(),
	};
};

// filled by the conversion tasks; each step is idempotent: a start that died after any step converts again from there
const CONVERSION_STEPS = [];

/**
 * The last part, in one transaction (DML only, so also atomic on MySQL): the migrations table of a release-image database
 *
 * @param   {Object}  knex
 * @param   {Object}  ctx  { engine, log, now }
 * @returns {Promise}
 */
const finishConversion = async (knex, ctx) => {
	await knex.transaction(async (trx) => {
		await trx(MIGRATIONS.tableName).whereIn("name", DEVELOP_ONLY).del();
		const present = new Set(await trx(MIGRATIONS.tableName).whereIn("name", RESTORED_OLD).pluck("name"));
		const [{ batch }] = await trx(MIGRATIONS.tableName).max({ batch: "batch" });
		const rows = RESTORED_OLD.filter((name) => !present.has(name)).map((name) => ({
			name,
			batch: Number(batch ?? 1),
			migration_time: new Date(ctx.now()),
		}));
		if (rows.length > 0) await trx(MIGRATIONS.tableName).insert(rows);
	});
};

/**
 * Converts a database of an older develop image to NPMpro's shape
 *
 * @param   {Object}    knex
 * @param   {Object}    options
 * @param   {Object}    options.log    { info, warn }
 * @param   {Function}  [options.now]  () => epoch ms
 * @returns {Promise}
 */
const convertDevelopDatabase = async (knex, { log, now = Date.now } = {}) => {
	const ctx = { engine: engineOf(knex), log, now };
	log.info("Converting an older develop image database to NPMpro");
	for (const step of CONVERSION_STEPS) await step.run(knex, ctx);
	await finishConversion(knex, ctx);
	log.info("The older develop image database is converted; NPMpro's migrations run next");
};

/**
 * Runs before knex: refuses unknown migrations, converts an older develop image database (after one backup), else nothing
 *
 * @param   {Object}    knex
 * @param   {Object}    options
 * @param   {string}    [options.directory]
 * @param   {Object}    options.log
 * @param   {Function}  options.backup     async () => void, before the first change
 * @returns {Promise<{ converted: boolean }>}
 */
const prepareMigrations = async (knex, { directory, log, backup }) => {
	const { develop, unknown } = await inspectMigrations(knex, { directory });
	if (unknown.length > 0) throw new errs.UnknownMigrationsError(unknown);
	if (!develop) return { converted: false };
	await backup();
	await convertDevelopDatabase(knex, { log });
	return { converted: true };
};

export {
	BACKUP_REASON,
	CONVERSION_STEPS,
	convertDevelopDatabase,
	DEVELOP_KNOWN,
	DEVELOP_ONLY,
	finishConversion,
	inspectMigrations,
	prepareMigrations,
	RESTORED_OLD,
};
