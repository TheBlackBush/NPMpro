import { CROWDSEC_ENV_KEYS } from "./crowdsec/settings.js";
import { EMAIL_ENV_KEYS, NOTIFICATION_ENV_KEYS } from "./mail/settings-rules.js";
import { GEOIP_ENV_KEYS, MONITORING_ENV_KEYS } from "./monitoring-rules.js";
import { ENV_KEYS as OIDC_ENV_KEYS } from "./oidc-rules.js";
import { RUNTIME_RULES } from "./runtime-rule-table.js";
import { SETTING_LOCK_REASONS, userSetNames } from "./runtime-rules.js";
import { displaysSet, envEntry } from "./value-registry.js";

const ENVIRONMENT_GROUPS = ["network", "users", "modules", "goaccess", "database", "certificates-account"];

const GOACLA_DEFAULT =
	"--agent-list --real-os --double-decode --anonymize-ip --anonymize-level=1 --keep-last=30 --with-output-resolver --no-query-string";

const item = (group, name, fallback = "") => {
	const secret = displaysSet(envEntry(name));
	return {
		group,
		name,
		default: secret ? null : fallback,
		secret,
		firstStartOnly: envEntry(name)?.firstStartOnly === true,
		description_key: `environment.${group}.${name}`,
	};
};

const flag = (group, name, fallback = "false") => item(group, name, fallback);
// a default that envs.sh works out at start (shown as the value it exported, still marked as the default)
// also a setting that applies after a restart (Settings section id): set by env it locks the setting, else the value
// shown is the one from the section the container started with
const settingItem = (group, name, fallback, section) => ({ ...item(group, name, fallback), setting: section });

/**
 * The startup (container) variables shown on the read-only Environment page. Variables that are also runtime settings
 * are not listed here (they appear in their settings section). A variable shows `set` only when the registry says so
 * (lib/value-registry.js): its value is then never returned. The names must be listed in
 * NPMPRO_STARTUP_ENVS in rootfs/usr/local/bin/envs.sh (checked by a test), so that values filled in by its defaults do
 * not look user-set.
 */
const ENVIRONMENT_ITEMS = [
	item("network", "NPM_PORT", "81"),
	item("network", "HTTP_PORT", "80"),
	item("network", "HTTPS_PORT", "443"),
	item("network", "IPV4_BINDING", "0.0.0.0"),
	item("network", "IPV6_BINDING", "[::]"),
	item("network", "NPM_IPV4_BINDING", "0.0.0.0"),
	item("network", "NPM_IPV6_BINDING", "[::]"),
	flag("network", "NPM_LISTEN_LOCALHOST"),
	flag("network", "DISABLE_IPV6"),
	flag("network", "DISABLE_HTTP"),
	flag("network", "DISABLE_H3_QUIC"),
	flag("network", "LISTEN_PROXY_PROTOCOL"),
	flag("network", "LISTEN_PROXY_PROTOCOL_HTTP"),
	flag("network", "LISTEN_PROXY_PROTOCOL_HTTPS"),
	flag("network", "ENABLE_MPTCP"),
	flag("network", "NGINX_QUIC_BPF"),
	flag("network", "CLEAR_CLIENT_HEADERS", "true"),
	flag("network", "NC_AIO"),
	item("network", "NC_DOMAIN"),

	item("users", "PUID", "0"),
	item("users", "PGID", "0"),
	settingItem("users", "TZ", "UTC", "advanced"),

	flag("modules", "PHP83"),
	flag("modules", "PHP84"),
	flag("modules", "PHP85"),
	item("modules", "PHP83_APKS"),
	item("modules", "PHP84_APKS"),
	item("modules", "PHP85_APKS"),
	item("modules", "PHP_APKS"),

	settingItem("goaccess", "GOA", "false", "monitoring"),
	item("goaccess", "GOACLA", GOACLA_DEFAULT),

	item("database", "DB_MYSQL_HOST"),
	item("database", "DB_MYSQL_PORT", "3306"),
	item("database", "DB_MYSQL_NAME"),
	item("database", "DB_MYSQL_USER"),
	item("database", "DB_MYSQL_PASSWORD"),
	flag("database", "DB_MYSQL_SSL"),
	flag("database", "DB_MYSQL_SSL_REJECT_UNAUTHORIZED", "true"),
	flag("database", "DB_MYSQL_SSL_VERIFY_IDENTITY", "true"),
	item("database", "DB_POSTGRES_HOST"),
	item("database", "DB_POSTGRES_PORT", "5432"),
	item("database", "DB_POSTGRES_NAME"),
	item("database", "DB_POSTGRES_USER"),
	item("database", "DB_POSTGRES_PASSWORD"),
	item("database", "INITIAL_ADMIN_EMAIL"),
	item("database", "INITIAL_ADMIN_PASSWORD"),
	item("database", "INITIAL_DEFAULT_PAGE"),
	item("database", "COOKIE_SECRET"),
	item("database", "SECRET_KEY"),
	item("database", "NPMPRO_SECRET_KEY_FILE", "/data/npmpro/secret.key"),
	// read by entrypoint.sh, before envs.sh
	flag("database", "ENABLE_PRERUN"),

	item("certificates-account", "NODE_TLS_REJECT_UNAUTHORIZED"),
];

const ENVIRONMENT_NAMES = ENVIRONMENT_ITEMS.map((entry) => entry.name);

const LOCK_GROUP_ORDER = [
	"oidc",
	"email",
	"notifications",
	"acme",
	"certificates",
	"network",
	"nginx",
	"forward-auth",
	"crowdsec",
	"logs",
	"monitoring",
	"geoip",
	"advanced",
	"ddns",
];

/**
 * The variables that lock the ACME account keys of Settings, Certificates (the card). They are not items of this page
 * (the card shows them); envs.sh still lists them in NPMPRO_STARTUP_ENVS and NPMPRO_SECRET_ENVS for NPMPRO_USER_ENV and
 * the _FILE variants. The email is no secret (the card shows it), the EAB pair is.
 */
const ACME_ENV_KEYS = {
	server: "ACME_SERVER",
	email: "ACME_EMAIL",
	eab_kid: "ACME_EAB_KID",
	eab_hmac_key: "ACME_EAB_HMAC_KEY",
};

const ENV_OF_RUNTIME = new Map(RUNTIME_RULES.map((rule) => [`${rule.group}/${rule.key}`, rule.env]));

/**
 * The runtime settings an env var locks, for the Environment page: one entry per locked key
 *
 * @param   {{group: string, key: string, env?: string, reason?: string|null}[]}  runtimeLocked  env: the variable that
 *          locks it (locked_by), else the key's own env var; reason: why another setting's variable locks it
 *          (locked_reason), null for a lock by its own variable
 * @param   {{group: string, key: string}[]}  [shadowed]  the locked settings that hide a saved value
 * @returns {{group: string, key: string, env: string, reason: string|null, shadowed: boolean}[]}
 */
const lockedRuntimeOf = (runtimeLocked, shadowed = []) =>
	(runtimeLocked ?? [])
		.map(({ group, key, env, reason }) => ({
			group,
			key,
			env: env ?? ENV_OF_RUNTIME.get(`${group}/${key}`),
			reason: reason ?? null,
			shadowed: shadowed.some((hidden) => hidden.group === group && hidden.key === key),
		}))
		// a lock caused by a setting (GoAccess report from the UI) is not set by an environment variable
		.filter((entry) => entry.env !== undefined && !SETTING_LOCK_REASONS.includes(entry.reason))
		.map((entry, index) => ({ entry, index }))
		// in the order of the settings menu, keeping the order inside a group
		.sort(
			(a, b) =>
				LOCK_GROUP_ORDER.indexOf(a.entry.group) - LOCK_GROUP_ORDER.indexOf(b.entry.group) || a.index - b.index,
		)
		.map(({ entry }) => entry);

/**
 * The OIDC, mail, notification, ACME account, monitoring, GeoIP and CrowdSec settings an env var locks, in the form of the runtime ones (each by its own variable)
 *
 * @param   {Object}  locked
 * @param   {string[]}  [locked.oidc]
 * @param   {string[]}  [locked.email]
 * @param   {string[]}  [locked.notifications]
 * @param   {string[]}  [locked.acme]
 * @param   {string[]}  [locked.monitoring]
 * @param   {string[]}  [locked.geoip]
 * @param   {string[]}  [locked.crowdsec]
 * @returns {{group: string, key: string, env: string, reason: string|null}[]}
 */
const settingLocksOf = ({
	oidc = [],
	email = [],
	notifications = [],
	acme = [],
	monitoring = [],
	geoip = [],
	crowdsec = [],
} = {}) => {
	const entries = [];
	const add = (group, keys, names) => {
		for (const key of keys) {
			if (names[key]) entries.push({ group, key, env: names[key], reason: null });
		}
	};
	add("oidc", oidc, OIDC_ENV_KEYS);
	add("email", email, EMAIL_ENV_KEYS);
	add("notifications", notifications, NOTIFICATION_ENV_KEYS);
	add("acme", acme, ACME_ENV_KEYS);
	add("monitoring", monitoring, MONITORING_ENV_KEYS);
	add("geoip", geoip, GEOIP_ENV_KEYS);
	add("crowdsec", crowdsec, CROWDSEC_ENV_KEYS);
	return entries;
};

const SETTING_ENV_KEYS = {
	oidc: OIDC_ENV_KEYS,
	email: EMAIL_ENV_KEYS,
	notifications: NOTIFICATION_ENV_KEYS,
	monitoring: MONITORING_ENV_KEYS,
	geoip: GEOIP_ENV_KEYS,
	crowdsec: CROWDSEC_ENV_KEYS,
};

/**
 * The variable that locks each locked key of the OIDC, monitoring, GeoIP or CrowdSec setting (locked_by in the response): key to
 * variable NAME, never a value. A key without a name in the map has no entry.
 *
 * @param   {"oidc"|"email"|"notifications"|"monitoring"|"geoip"|"crowdsec"}  group
 * @param   {string[]}  [locked]  the locked keys
 * @returns {Object<string, string>}
 */
const lockedByOf = (group, locked) => {
	const names = SETTING_ENV_KEYS[group];
	return Object.fromEntries((locked ?? []).filter((key) => names[key]).map((key) => [key, names[key]]));
};

/**
 * The Environment page data. A secret item has no `value` key, whether it is set or not.
 *
 * @param   {Object}  env            process.env or a test object
 * @param   {{group: string, key: string, env?: string, reason?: string|null}[]}  runtimeLocked  runtime settings locked
 *          by env, with the variable that locks each and the reason of an indirect lock
 * @param   {{group: string, key: string}[]}  [shadowed]  the locked settings that hide a saved value (a `shadowed` flag each)
 * @returns {{groups: {id: string, items: Object[]}[], locked_runtime: {group: string, key: string, env: string, reason: string|null}[]}}
 */
const environmentInfo = (env, runtimeLocked, shadowed = []) => {
	const userSet = userSetNames(env, ENVIRONMENT_NAMES);
	const groups = ENVIRONMENT_GROUPS.map((id) => ({
		id,
		items: ENVIRONMENT_ITEMS.filter((entry) => entry.group === id).map((entry) => {
			const set = userSet.has(entry.name);
			const first = entry.firstStartOnly ? { first_start_only: true } : {};
			if (entry.secret) {
				return { name: entry.name, default: null, is_default: !set, secret: true, set, ...first };
			}
			if (entry.setting) {
				// a startup setting: without the variable, the value from the settings section the container runs with
				const value = env[entry.name] || entry.default;
				return {
					name: entry.name,
					value,
					default: entry.default,
					is_default: value === entry.default,
					secret: false,
					set,
					setting: entry.setting,
					...first,
				};
			}
			const value = set ? env[entry.name] : entry.default;
			return {
				name: entry.name,
				value,
				default: entry.default,
				is_default: !set || value === entry.default,
				secret: false,
				set,
				...first,
			};
		}),
	}));
	return { groups, locked_runtime: lockedRuntimeOf(runtimeLocked, shadowed) };
};

export {
	ACME_ENV_KEYS,
	ENVIRONMENT_GROUPS,
	ENVIRONMENT_ITEMS,
	environmentInfo,
	LOCK_GROUP_ORDER,
	lockedByOf,
	settingLocksOf,
};
