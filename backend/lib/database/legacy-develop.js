import { readdir } from "node:fs/promises";
import errs from "../error.js";
import { AUTH_REQUEST_PROVIDERS } from "../forward-auth.js";
import { engineOf } from "./engine.js";
import { carryOver } from "./legacy-develop-carry.js";
import { MIGRATIONS } from "./schema.js";

// Older develop image databases list up to 25 migrations NPMpro has no file for. They change the schema and data in
// ways NPMpro's code does not read (admin flag, renamed columns, UTC dates, ...). Before knex runs,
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
	"20261208200836_unique_user_email.js",
	"20261212225000_audit_log_request.js",
	"20261213205750_sessions.js",
	"20261213214000_session_jti.js",
	"20261214180000_hash_access_list_passwords.js",
	"20261218160000_upstreams.js",
	"20261221180000_access_list_geo.js",
	"20261222180420_group_columns.js",
	"20261222192723_stream_name.js",
	"20261222194500_notes.js",
	"20261224025953_default_avatar_svg.js",
	"20261225001500_acme_provider.js",
];
// every develop migration name; the first is not develop-only (nginx-proxy-manager 2.17.0 wrote it too and NPMpro
// has the file), so it never marks a develop database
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

const HOST_TABLES = ["proxy_host", "redirection_host", "dead_host", "stream"];

const hasColumn = (knex, table, column) => knex.schema.hasColumn(table, column);
const json = (value) => (typeof value === "string" ? JSON.parse(value || "null") : value);
const renameColumn = async (knex, table, from, to) => {
	if ((await hasColumn(knex, table, from)) && !(await hasColumn(knex, table, to))) {
		await knex.schema.alterTable(table, (t) => t.renameColumn(from, to));
	}
};

const locationColumnNames = async (knex) => {
	await renameColumn(knex, "npmplus_location", "enabled", "npmplus_enabled");
	await renameColumn(knex, "npmplus_location", "npmplus_location_config", "advanced_config");
};

// the develop names mean the same (a set switch turns the feature off): a plain rename, no inversion
const disableColumns = async (knex) => {
	for (const table of ["proxy_host", "npmplus_location"]) {
		await renameColumn(knex, table, "npmplus_disable_crowdsec_appsec", "npmplus_crowdsec_appsec");
		await renameColumn(knex, table, "npmplus_disable_proxy_request_buffering", "npmplus_proxy_request_buffering");
	}
};

const admins = async (knex, { log }) => {
	if (!(await hasColumn(knex, "user", "npmplus_is_admin"))) return;
	const ids = await knex("user").where("npmplus_is_admin", 1).pluck("id");
	if (ids.length > 0)
		await knex("user")
			.whereIn("id", ids)
			.update({ roles: JSON.stringify(["admin"]) });
	await knex.schema.alterTable("user", (t) => t.dropColumn("npmplus_is_admin"));
	log.info(`Database conversion: ${ids.length} administrator(s) keep the admin role`);
};

// NPMpro revokes sessions by id in session_revocation; the develop list (later its session table) has no equivalent, so
// every token issued so far stops working once (its signing key is not taken over either)
const sessions = async (knex, { log, now }) => {
	const revokedList = await hasColumn(knex, "user", "npmplus_revoked_sessions");
	const sessionTable = await knex.schema.hasTable("npmplus_session");
	if (!(revokedList || sessionTable)) return;
	await knex("user").update({ npmplus_token_valid_after: Math.floor(now() / 1000) });
	if (revokedList) await knex.schema.alterTable("user", (t) => t.dropColumn("npmplus_revoked_sessions"));
	await knex.schema.dropTableIfExists("npmplus_session");
	log.info("Database conversion: every user has to sign in again");
};

// a group is what the release images call a directory, a stream's name is its description
const groupsAndStreamNames = async (knex) => {
	for (const table of HOST_TABLES) await renameColumn(knex, table, "npmplus_group", "npmplus_directory");
	await renameColumn(knex, "stream", "npmplus_name", "npmplus_description");
};

const EMAIL_INDEX = "user_email_unique";
// NPMpro keeps addresses distinct in its code, a fresh database has no such index
const emailIndex = async (knex, { engine }) => {
	if (engine === "sqlite") await knex.raw("DROP INDEX IF EXISTS ??", [EMAIL_INDEX]);
	else if (engine === "postgres") {
		await knex.raw('ALTER TABLE "user" DROP CONSTRAINT IF EXISTS ??', [EMAIL_INDEX]);
	} else {
		const found = await knex("information_schema.statistics")
			.whereRaw("table_schema = DATABASE()")
			.where({ table_name: "user", index_name: EMAIL_INDEX })
			.first(knex.raw("1 as found"));
		if (found) await knex.schema.alterTable("user", (t) => t.dropUnique(["email"], EMAIL_INDEX));
	}
};

// the address and browser of an audit log entry have no place in NPMpro, the entry itself stays
const auditLogRequest = async (knex, { log }) => {
	const columns = [];
	for (const column of ["npmplus_ip", "npmplus_user_agent"]) {
		if (await hasColumn(knex, "audit_log", column)) columns.push(column);
	}
	if (columns.length === 0) return;
	await knex.schema.alterTable("audit_log", (t) => t.dropColumns(...columns));
	log.info("Database conversion: the audit log is kept without the IP address and browser of its entries");
};

const defaultAvatars = async (knex) => {
	await knex("user").where("avatar", "/images/default-avatar.svg").update({ avatar: "/images/default-avatar.jpg" });
};

const defaultSiteSettings = async (knex) => {
	if (!(await hasColumn(knex, "setting", "npmplus_redirect"))) return;
	// every row, as the develop migration moved every row's meta into the columns; only default-site has values
	const rows = await knex("setting").select("id", "meta", "npmplus_redirect", "npmplus_html", "npmplus_status");
	for (const row of rows) {
		const meta = { ...(json(row.meta) ?? {}) };
		if (row.npmplus_redirect) meta.redirect = row.npmplus_redirect;
		if (row.npmplus_html) meta.html = row.npmplus_html;
		if (Number(row.npmplus_status) > 0) meta.status = Number(row.npmplus_status);
		await knex("setting")
			.where("id", row.id)
			.update({ meta: JSON.stringify(meta) });
	}
	await knex.schema.alterTable("setting", (t) => t.dropColumns("npmplus_redirect", "npmplus_html", "npmplus_status"));
};

// the definitions NPMpro's own migrations gave these columns (shape T); every attribute is written out, since a MySQL
// alter drops what it does not name
const userAndSettingDefaults = async (knex) => {
	await knex.schema.alterTable("user", (t) => {
		t.string("avatar").notNull().alter();
		t.json("roles").notNull().alter();
	});
	await knex.schema.alterTable("setting", (t) => {
		t.string("name", 100).notNull().alter();
		t.string("description", 255).notNull().alter();
		t.json("meta").notNull().alter();
	});
	await knex.schema.alterTable("user_permission", (t) => t.json("meta").nullable().alter());
	for (const table of ["access_list", "access_list_auth", "access_list_client", "auth"]) {
		await knex.schema.alterTable(table, (t) => t.json("meta").notNull().alter());
	}
	await knex.schema.alterTable("audit_log", (t) => t.string("object_type").notNull().defaultTo("").alter());
};

const PATH_LIMIT = 255;
// the develop image's "$" type is no nginx modifier: it rendered `location $/api`, a prefix location whose path begins
// with "$". A plain prefix with the path "$/api" renders as `location "$/api"`, the same match, and saves again.
const dollarLocations = async (knex, { log }) => {
	const rows = await knex("npmplus_location").where("location_type", "$").select("id", "proxy_host_id", "path");
	const mapped = [];
	const kept = [];
	for (const row of rows) {
		const path = `$${row.path}`;
		if (path.length > PATH_LIMIT) {
			kept.push(`location ${row.id} of proxy host ${row.proxy_host_id}`);
			continue;
		}
		await knex("npmplus_location").where({ id: row.id, location_type: "$" }).update({ location_type: "", path });
		mapped.push(`proxy host ${row.proxy_host_id}: ${path}`);
	}
	if (mapped.length > 0) {
		log.warn(
			`Database conversion: locations of the older develop image's $ type became prefix locations whose path begins with $ (nginx matches the same): ${mapped.join("; ")}`,
		);
	}
	if (kept.length > 0) {
		log.warn(
			`Database conversion: $ type locations kept as they are, as their path with $ would pass ${PATH_LIMIT} characters; change them before the host is saved: ${kept.join("; ")}`,
		);
	}
};

const SPACED_TYPES = ["=", "^~", "~", "~*"];
const locationTypes = async (knex, { log }) => {
	await dollarLocations(knex, { log });
	let changed = 0;
	for (const type of SPACED_TYPES) {
		// the length test keeps a rerun from adding a second space (MySQL compares "~" and "~ " as equal)
		changed += await knex("npmplus_location")
			.where("location_type", type)
			.whereRaw("LENGTH(location_type) = ?", [type.length])
			.update({ location_type: `${type} ` });
	}
	await knex.schema.alterTable("npmplus_location", (t) =>
		t.string("npmplus_auth_request").notNull().defaultTo("none").alter(),
	);
	if (changed > 0) log.info(`Database conversion: ${changed} location type(s) written as NPMpro reads them`);
};

const placeholders = async (knex) => {
	for (const table of HOST_TABLES) {
		await knex(table).whereNull("certificate_id").update({ certificate_id: 0 });
		await knex(table).whereNull("npmplus_mtls_certificate_id").update({ npmplus_mtls_certificate_id: 0 });
	}
	await knex("proxy_host").whereNull("forward_port").update({ forward_port: 0 });
	await knex("npmplus_location").whereNull("forward_port").update({ forward_port: 0 });
	await knex("certificate").whereNull("npmplus_propagation_seconds").update({ npmplus_propagation_seconds: 0 });
};

const hostAndLocationDefaults = async (knex) => {
	for (const table of HOST_TABLES) {
		await knex.schema.alterTable(table, (t) => {
			t.integer("certificate_id").notNull().unsigned().defaultTo(0).alter();
			t.integer("npmplus_mtls_certificate_id").notNull().unsigned().defaultTo(0).alter();
			t.text("npmplus_nginx_err").notNull().defaultTo("").alter();
			t.json("meta").notNull().alter();
			if (table === "stream") t.text("npmplus_advanced_config").notNull().defaultTo("").alter();
			else t.text("advanced_config").notNull().defaultTo("").alter();
			if (table === "proxy_host") {
				t.integer("forward_port").notNull().unsigned().defaultTo(0).alter();
				t.text("npmplus_location_config").notNull().defaultTo("").alter();
			}
		});
	}
	await knex.schema.alterTable("npmplus_location", (t) => {
		t.integer("forward_port").notNull().unsigned().defaultTo(0).alter();
		t.text("advanced_config").notNull().defaultTo("").alter();
	});
	await knex.schema.alterTable("npmplus_proxy_host_access_list", (t) => {
		t.integer("location_id").notNull().unsigned().defaultTo(0).alter({ alterNullable: false });
		t.integer("position").notNull().unsigned().defaultTo(0).alter();
	});
};

const AUTH_REQUEST = "npmplus_auth_request";
const TINYAUTH_BASIC = "tinyauth-send-basic-auth";
// "" is an unset value, "global" (Same as host) exists on locations
const KNOWN_AUTH_REQUESTS = new Set(["", "none", "global", "authentik-send-basic-auth", ...AUTH_REQUEST_PROVIDERS]);
const AUTH_REQUEST_TABLES = ["proxy_host", "npmplus_location"];

/**
 * The hosts and locations whose forward authentication value NPMpro does not know: the templates would write no
 * auth_request for them, so they would be open. The other image adds values without a migration.
 *
 * @param   {Object}   knex
 * @param   {boolean}  develop  the conversion runs next, which replaces TINYAUTH_BASIC
 * @returns {Promise<string[]>}  "proxy host 3: value"
 */
const unknownAuthRequests = async (knex, develop) => {
	const out = [];
	for (const table of AUTH_REQUEST_TABLES) {
		if (!((await knex.schema.hasTable(table)) && (await hasColumn(knex, table, AUTH_REQUEST)))) continue;
		for (const row of await knex(table).orderBy("id")) {
			const value = row[AUTH_REQUEST] ?? "";
			if (KNOWN_AUTH_REQUESTS.has(value) || (develop && value === TINYAUTH_BASIC)) continue;
			const host = row.proxy_host_id;
			out.push(`${host ? `location ${row.id} of proxy host ${host}` : `proxy host ${row.id}`}: ${value}`);
		}
	}
	return out;
};

// that image split Tinyauth in two values; NPMpro's tinyauth sends the Authorization header like the longer one
const tinyauthBasic = async (knex) => {
	for (const table of AUTH_REQUEST_TABLES) {
		await knex(table)
			.where(AUTH_REQUEST, TINYAUTH_BASIC)
			.update({ [AUTH_REQUEST]: "tinyauth" });
	}
};

// the develop image calls the provider of a certbot certificate "acme"; its files stay in the same folders
const certificateProvider = async (knex) => {
	await knex("certificate").where("provider", "acme").update({ provider: "letsencrypt" });
};

const DROP_DNS_CHALLENGE = "20261119002126_drop_dns_challenge.js";
const certificates = async (knex) => {
	if (!(await hasColumn(knex, "certificate", "npmplus_dns_challenge"))) {
		await knex.schema.alterTable("certificate", (t) =>
			t.integer("npmplus_dns_challenge").notNull().unsigned().defaultTo(0),
		);
	}
	// only where the image dropped the flag: it blanked the provider of every certificate without a DNS challenge then,
	// so a provider means one. A database from before that keeps its own flag (an HTTP certificate can still hold the
	// provider of an earlier DNS challenge). The row stays listed until the final transaction, so a rerun decides the same.
	const dropped = await knex(MIGRATIONS.tableName).where("name", DROP_DNS_CHALLENGE).first();
	if (dropped) await knex("certificate").whereNot("npmplus_dns_provider", "").update({ npmplus_dns_challenge: 1 });
	await knex.schema.alterTable("certificate", (t) => {
		t.string("nice_name").notNull().defaultTo("").alter();
		t.json("domain_names").notNull().alter();
		t.json("meta").notNull().alter();
		t.text("npmplus_dns_provider_credentials").notNull().defaultTo("").alter();
		t.integer("npmplus_propagation_seconds").notNull().unsigned().defaultTo(0).alter();
	});
};

// an empty knex_migrations table (and its lock table) left from an old knex default; a database move compares tables,
// so an empty one goes. One with rows stays, and the log says so.
const leftoverTables = async (knex, { log }) => {
	if (!(await knex.schema.hasTable("knex_migrations"))) return;
	const [{ n }] = await knex("knex_migrations").count({ n: "*" });
	if (Number(n) > 0) {
		log.warn("Database conversion: the table knex_migrations has rows and is kept; NPMpro does not use it");
		return;
	}
	await knex.schema.dropTable("knex_migrations");
	await knex.schema.dropTableIfExists("knex_migrations_lock");
};

// the tables whose dates the develop image moved to UTC (its 20261025170922_utc_dates)
const DATE_COLUMNS = [
	["auth", ["created_on", "modified_on"]],
	["user", ["created_on", "modified_on"]],
	["user_permission", ["created_on", "modified_on"]],
	["proxy_host", ["created_on", "modified_on"]],
	["redirection_host", ["created_on", "modified_on"]],
	["dead_host", ["created_on", "modified_on"]],
	["stream", ["created_on", "modified_on"]],
	["access_list", ["created_on", "modified_on"]],
	["certificate", ["created_on", "modified_on", "expires_on"]],
	["access_list_auth", ["created_on", "modified_on"]],
	["access_list_client", ["created_on", "modified_on"]],
	["audit_log", ["created_on", "modified_on"]],
];

// UTC back to the zone NPMpro writes in: the process zone on SQLite (datetime('now','localtime')), the session zone on
// MySQL (lib/database/knex-config.js sets it from TZ). Postgres was never shifted. Not idempotent, so it runs in the
// final transaction with the bookkeeping rows.
const shiftDates = async (trx, engine) => {
	if (engine === "postgres") return;
	for (const [table, columns] of DATE_COLUMNS) {
		for (const column of columns) {
			const local =
				engine === "mysql"
					? trx.raw("coalesce(convert_tz(??, '+00:00', @@session.time_zone), ??)", [column, column])
					: trx.raw("coalesce(datetime(??, 'localtime'), ??)", [column, column]);
			await trx(table).update(column, local);
		}
	}
};

// filled by the conversion tasks; each step is idempotent: a start that died after any step converts again from there
const CONVERSION_STEPS = [
	{ name: "groups and stream names", run: groupsAndStreamNames },
	{ name: "email index", run: emailIndex },
	{ name: "audit log request", run: auditLogRequest },
	{ name: "default avatars", run: defaultAvatars },
	{ name: "location column names", run: locationColumnNames },
	{ name: "disable columns", run: disableColumns },
	{ name: "admins", run: admins },
	{ name: "sessions", run: sessions },
	{ name: "default site settings", run: defaultSiteSettings },
	// after the settings step: until then the settings table has columns the packed row does not fill
	{ name: "carry over", run: carryOver },
	{ name: "user and setting defaults", run: userAndSettingDefaults },
	{ name: "location types", run: locationTypes },
	{ name: "placeholders", run: placeholders },
	{ name: "host and location defaults", run: hostAndLocationDefaults },
	{ name: "tinyauth values", run: tinyauthBasic },
	{ name: "certificate provider", run: certificateProvider },
	{ name: "certificates", run: certificates },
	{ name: "leftover tables", run: leftoverTables },
];

/**
 * The last part, in one transaction (DML only, so also atomic on MySQL): the migrations table of a release-image database
 *
 * @param   {Object}  knex
 * @param   {Object}  ctx  { engine, log, now }
 * @returns {Promise}
 */
const finishConversion = async (knex, ctx) => {
	await knex.transaction(async (trx) => {
		await shiftDates(trx, ctx.engine);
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
 * Runs before knex: refuses unknown migrations and forward authentication values, converts an older develop image database (after one backup), else nothing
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
	const open = await unknownAuthRequests(knex, develop);
	if (open.length > 0) throw new errs.UnknownAuthRequestError(open);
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
	leftoverTables,
	prepareMigrations,
	RESTORED_OLD,
};
