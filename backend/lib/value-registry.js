// The one place where the class of an environment variable or a stored value, and every flag that goes with it, is
// written. Every other list is derived from here at run time or checked against it by a test. This file imports
// nothing, so any module may import it without a cycle.
//
// class: "secret" (never returned or shown), "personal" (identifies a person, hidden from token reads) or "plain".
// credentialId: a plain value that is half of a login (hidden from token reads like a personal value).
// display "set": shown as set or unset only, never as a value. fileForm: may come from NAME_FILE. copied and seed: the
// one sync and the first-start seeds. plainCopy: the documented plain copy. page: the Environment page group. locks:
// the setting the variable locks. sealed: stored encrypted with the instance key. hashed: stored as a one-way hash.

const CLASSES = Object.freeze(["secret", "personal", "plain"]);

const freezeAll = (list) => Object.freeze(list.map((entry) => Object.freeze(entry)));

const plain = (names, extra = {}) => names.map((name) => ({ name, class: "plain", ...extra }));
const lockedIn = (group, pairs) =>
	Object.entries(pairs).map(([name, key]) => ({ name, class: "plain", locks: { group, key } }));
const lockedAs = (cls, group, pairs, extra = {}) =>
	Object.entries(pairs).map(([name, key]) => ({ name, class: cls, ...extra, locks: { group, key } }));

const ENV_VALUES = freezeAll([
	// network
	...plain(
		[
			"NPM_PORT",
			"HTTP_PORT",
			"HTTPS_PORT",
			"IPV4_BINDING",
			"IPV6_BINDING",
			"NPM_IPV4_BINDING",
			"NPM_IPV6_BINDING",
			"NPM_LISTEN_LOCALHOST",
			"DISABLE_IPV6",
			"DISABLE_HTTP",
			"DISABLE_H3_QUIC",
			"LISTEN_PROXY_PROTOCOL",
			"LISTEN_PROXY_PROTOCOL_HTTP",
			"LISTEN_PROXY_PROTOCOL_HTTPS",
			"ENABLE_MPTCP",
			"NGINX_QUIC_BPF",
			"CLEAR_CLIENT_HEADERS",
			"NC_AIO",
			"NC_DOMAIN",
		],
		{ page: "network" },
	),
	// users, modules, goaccess (TZ and GOA are also settings: they lock the Settings field)
	...plain(["PUID", "PGID"], { page: "users" }),
	{ name: "TZ", class: "plain", page: "users", locks: { group: "advanced", key: "time_zone" } },
	...plain(["PHP83", "PHP84", "PHP85", "PHP83_APKS", "PHP84_APKS", "PHP85_APKS", "PHP_APKS"], { page: "modules" }),
	{ name: "GOA", class: "plain", page: "goaccess", locks: { group: "logs", key: "goaccess" } },
	{ name: "GOACLA", class: "plain", page: "goaccess", locks: { group: "logs", key: "goaccess_keep_days" } },
	// database
	...plain(
		["DB_MYSQL_HOST", "DB_MYSQL_PORT", "DB_MYSQL_NAME", "DB_POSTGRES_HOST", "DB_POSTGRES_PORT", "DB_POSTGRES_NAME"],
		{
			page: "database",
		},
	),
	...plain(["DB_MYSQL_SSL", "DB_MYSQL_SSL_REJECT_UNAUTHORIZED", "DB_MYSQL_SSL_VERIFY_IDENTITY"], {
		page: "database",
	}),
	...["DB_MYSQL_USER", "DB_POSTGRES_USER"].map((name) => ({
		name,
		class: "plain",
		credentialId: true,
		display: "set",
		fileForm: true,
		page: "database",
	})),
	...["DB_MYSQL_PASSWORD", "DB_POSTGRES_PASSWORD"].map((name) => ({
		name,
		class: "secret",
		fileForm: true,
		page: "database",
	})),
	{
		name: "INITIAL_ADMIN_EMAIL",
		class: "personal",
		fileForm: true,
		seed: "user.email",
		firstStartOnly: true,
		page: "database",
	},
	{
		name: "INITIAL_ADMIN_USERNAME",
		class: "personal",
		seed: "user.npmpro_username",
		firstStartOnly: true,
		page: "database",
	},
	{
		name: "INITIAL_ADMIN_PASSWORD",
		class: "secret",
		fileForm: true,
		seed: "auth.secret",
		firstStartOnly: true,
		page: "database",
	},
	{
		name: "INITIAL_DEFAULT_PAGE",
		class: "plain",
		seed: "setting:default-site",
		firstStartOnly: true,
		page: "database",
	},
	{ name: "ENABLE_PRERUN", class: "plain", page: "database" },
	{ name: "COOKIE_SECRET", class: "secret", fileForm: true, page: "database" },
	{ name: "SECRET_KEY", class: "secret", fileForm: true, page: "database" },
	{ name: "NPMPRO_SECRET_KEY_FILE", class: "plain", page: "database" },
	{ name: "NODE_TLS_REJECT_UNAUTHORIZED", class: "plain", page: "certificates-account" },
	// ACME account
	{ name: "ACME_SERVER", class: "plain", locks: { group: "acme", key: "server" } },
	{
		name: "ACME_EMAIL",
		class: "personal",
		fileForm: true,
		copied: "npmpro_acme_account.email",
		locks: { group: "acme", key: "email" },
	},
	...lockedAs("secret", "acme", { ACME_EAB_KID: "eab_kid", ACME_EAB_HMAC_KEY: "eab_hmac_key" }, { fileForm: true }),
	// runtime settings (RUNTIME_RULES): no credential among them
	...lockedIn("certificates", {
		ACME_KEY_TYPE: "key_type",
		ACME_KEY_SIZE: "key_size",
		ACME_PROFILE: "profile",
		ACME_MUST_STAPLE: "must_staple",
		ACME_SERVER_TLS_VERIFY: "server_tls_verify",
		CERTBOT_RUN_INTERVAL: "renewal_interval",
		CERT_WARNING_DAYS: "warning_days",
		ACME_OCSP_STAPLING: "ocsp_stapling",
		CUSTOM_OCSP_STAPLING: "custom_ocsp_stapling",
		DEFAULT_CERT_ID: "default_certificate_id",
		ECH_ROTATION_INTERVAL: "ech_rotation_interval",
	}),
	...lockedIn("network", {
		TRUST_IP: "trusted_ips",
		TRUST_CLOUDFLARE: "trust_cloudflare",
		REDIRECT_HTTP_TO_HTTPS: "redirect_http",
	}),
	...lockedIn("forward-auth", {
		AUTH_REQUEST_ANUBIS_UPSTREAM: "anubis_upstream",
		AUTH_REQUEST_TINYAUTH_UPSTREAM: "tinyauth_upstream",
		AUTH_REQUEST_OAUTH2PROXY_UPSTREAM: "oauth2proxy_upstream",
		AUTH_REQUEST_VOIDAUTH_UPSTREAM: "voidauth_upstream",
		AUTH_REQUEST_AUTHELIA_UPSTREAM: "authelia_upstream",
		AUTH_REQUEST_AUTHENTIK_UPSTREAM: "authentik_upstream",
		AUTH_REQUEST_ANUBIS_USE_CUSTOM_IMAGES: "anubis_custom_images",
	}),
	...lockedIn("logs", {
		LOGROTATE: "write_log_files",
		NGINX_LOG_FORMAT: "log_format",
		NGINX_TLS_HANDSHAKE_LOG: "tls_handshake_log",
		LOGROTATIONS: "log_rotations",
	}),
	...lockedIn("nginx", {
		NGINX_WORKER_PROCESSES: "worker_processes",
		NGINX_WORKER_CONNECTIONS: "worker_connections",
		NGINX_WORKER_SHUTDOWN_TIMEOUT: "worker_shutdown_timeout",
		NGINX_RESOLVER: "resolver_addresses",
		NGINX_RESOLVER_HOSTS: "resolver_hosts",
		NGINX_RESOLVER_IPV6: "resolver_ipv6",
		NGINX_RESOLVER_VALID: "resolver_valid",
		NGINX_CPU_AFFINITY: "cpu_affinity",
		NGINX_LOG_NOT_FOUND: "log_not_found",
		NGINX_DISABLE_TLS12: "tls12",
		NGINX_FORCE_X25519MLKEM768: "force_mlkem",
		NGINX_TRUST_SECPR1: "secp_curves",
		NGINX_TRUST_RSA_PKCS1: "rsa_pkcs1",
		NGINX_LOAD_NJS_MODULE: "module_njs",
		NGINX_LOAD_LDAP_MODULE: "module_ldap",
		NGINX_LOAD_NTLM_MODULE: "module_ntlm",
		NGINX_LOAD_VHOST_TRAFFIC_STATUS_MODULE: "module_vts",
	}),
	...lockedIn("advanced", { DISABLE_NGINX_BEAUTIFIER: "config_beautifier", DISABLE_GRAVATAR: "gravatar" }),
	...lockedIn("ddns", {
		DDNS_PERIOD: "period",
		DDNS_COOLDOWN: "cooldown",
		DDNS_IPV4_SERVICES: "ipv4_services",
		DDNS_IPV6_SERVICES: "ipv6_services",
		DDNS_RESOLVER: "resolver",
	}),
	// OIDC
	...lockedIn("oidc", {
		OIDC_ISSUER_URL: "issuer_url",
		OIDC_REDIRECT_DOMAIN: "redirect_domain",
		OIDC_REQUIRE_VERIFIED_EMAIL: "require_verified_email",
		OIDC_SKIP_MFA: "skip_mfa",
		OIDC_DISABLE_PASSWORD: "disable_password",
	}),
	{
		name: "OIDC_CLIENT_ID",
		class: "plain",
		credentialId: true,
		fileForm: true,
		locks: { group: "oidc", key: "client_id" },
	},
	{ name: "OIDC_CLIENT_SECRET", class: "secret", fileForm: true, locks: { group: "oidc", key: "client_secret" } },
	// mail and notifications
	...lockedIn("email", {
		SMTP_HOST: "host",
		SMTP_PORT: "port",
		SMTP_SECURITY: "security",
		SMTP_VERIFY_TLS: "verify_tls",
		PASSWORD_RESET: "allow_password_reset",
		MAIL_INVITATIONS: "invitations",
		MAIL_ACCOUNT_NOTICES: "account_notices",
	}),
	...lockedIn("notifications", { PUBLIC_URL: "public_url", MAIL_LANGUAGE: "default_language" }),
	...lockedAs("personal", "email", {
		SMTP_FROM: "from_address",
		SMTP_FROM_NAME: "from_name",
		SMTP_REPLY_TO: "reply_to",
	}),
	...lockedAs("personal", "notifications", { ALERT_ADDRESSES: "alerts_addresses" }),
	{
		name: "SMTP_USERNAME",
		class: "plain",
		credentialId: true,
		fileForm: true,
		locks: { group: "email", key: "username" },
	},
	{ name: "SMTP_PASSWORD", class: "secret", fileForm: true, locks: { group: "email", key: "password" } },
	// monitoring and GeoIP
	...lockedIn("monitoring", {
		TRAFFIC_STATS: "traffic_enabled",
		TRAFFIC_RETENTION_DAYS: "retention_days",
		TRAFFIC_SHOW_IPS: "show_ips",
		TRAFFIC_UNIQUE_VISITORS: "unique_visitors",
		TRAFFIC_VISITORS_CAP: "visitors_cap",
		LIVE_LOG_HISTORY: "live_log_history",
		TRAFFIC_HIDE_LOCAL: "hide_local",
		TRAFFIC_HIDE_TAILSCALE: "hide_tailscale",
	}),
	...lockedIn("geoip", {
		GEOIP_PROVIDER: "provider",
		GEOIP_EDITIONS: "editions",
		GEOIP_DBIP_EDITIONS: "dbip_editions",
	}),
	{
		name: "GEOIP_ACCOUNT_ID",
		class: "plain",
		credentialId: true,
		fileForm: true,
		locks: { group: "geoip", key: "account_id" },
	},
	{ name: "GEOIP_LICENSE_KEY", class: "secret", fileForm: true, locks: { group: "geoip", key: "license_key" } },
	// CrowdSec
	...lockedIn("crowdsec", {
		CROWDSEC_ENABLED: "enabled",
		CROWDSEC_LAPI_URL: "api_url",
		CROWDSEC_APPSEC_URL: "appsec_url",
	}),
	{
		name: "CROWDSEC_API_KEY",
		class: "secret",
		fileForm: true,
		plainCopy: "npmpro/crowdsec.conf",
		locks: { group: "crowdsec", key: "api_key" },
	},
]);

// a settings row: the value is a key of its meta column
const settingOf = (id, key, rest) => ({
	store: `setting:${id}`,
	key,
	table: "setting",
	column: "meta",
	metaKey: key,
	rowFilter: { id },
	...rest,
});
const columnOf = (table, key, rest) => ({ store: table, key, table, column: key, idColumn: "id", ...rest });
const sealedOf = (entry) => ({ ...entry, class: "secret", sealed: true });

const STORED_VALUES = freezeAll([
	sealedOf(
		settingOf("oidc", "client_secret", {
			backupType: "settings_oidc",
			env: "OIDC_CLIENT_SECRET",
			mcpKey: "client_secret",
		}),
	),
	settingOf("oidc", "client_id", {
		class: "plain",
		credentialId: true,
		backupType: "settings_oidc",
		env: "OIDC_CLIENT_ID",
	}),
	sealedOf(
		settingOf("email", "password", {
			backupType: "settings_notifications",
			env: "SMTP_PASSWORD",
			mcpKey: "password",
		}),
	),
	settingOf("email", "username", {
		class: "plain",
		credentialId: true,
		backupType: "settings_notifications",
		env: "SMTP_USERNAME",
	}),
	settingOf("email", "from_address", { class: "personal", backupType: "settings_notifications", env: "SMTP_FROM" }),
	settingOf("email", "from_name", { class: "personal", backupType: "settings_notifications", env: "SMTP_FROM_NAME" }),
	settingOf("email", "reply_to", { class: "personal", backupType: "settings_notifications", env: "SMTP_REPLY_TO" }),
	settingOf("notifications", "alerts_addresses", {
		class: "personal",
		backupType: "settings_notifications",
		env: "ALERT_ADDRESSES",
	}),
	sealedOf(
		settingOf("geoip", "license_key", {
			backupType: "settings_monitoring",
			env: "GEOIP_LICENSE_KEY",
			mcpKey: "license_key",
		}),
	),
	settingOf("geoip", "account_id", {
		class: "plain",
		credentialId: true,
		backupType: "settings_monitoring",
		env: "GEOIP_ACCOUNT_ID",
	}),
	sealedOf(
		settingOf("crowdsec", "api_key", {
			backupType: "settings_crowdsec",
			env: "CROWDSEC_API_KEY",
			mcpKey: "api_key",
			plainCopy: "npmpro/crowdsec.conf",
		}),
	),
	sealedOf(
		settingOf("crowdsec", "captcha_secret_key", { backupType: "settings_crowdsec", mcpKey: "captcha_secret_key" }),
	),
	sealedOf(settingOf("traffic-state", "visitor_key", { backupType: "never", mcpKey: "visitor_key" })),
	sealedOf(
		columnOf("npmpro_acme_account", "eab_kid", { backupType: "never", env: "ACME_EAB_KID", mcpKey: "eab_kid" }),
	),
	sealedOf(
		columnOf("npmpro_acme_account", "eab_hmac_key", {
			backupType: "never",
			env: "ACME_EAB_HMAC_KEY",
			mcpKey: "eab_hmac_key",
		}),
	),
	columnOf("npmpro_acme_account", "email", {
		class: "personal",
		backupType: "certificates",
		env: "ACME_EMAIL",
	}),
	sealedOf(columnOf("npmpro_dns_credential", "values", { backupType: "dns_credentials", mcpKey: "values" })),
	sealedOf(columnOf("npmpro_ddns_record", "secret", { backupType: "ddns", mcpKey: "secret" })),
	sealedOf(
		columnOf("npmpro_webhook", "url", {
			backupType: "webhooks",
			mcpKey: null,
			why: "never in an answer: only url_hint is returned",
		}),
	),
	sealedOf(columnOf("npmpro_webhook", "secret", { backupType: "webhooks", mcpKey: "secret" })),
	sealedOf(columnOf("npmpro_webhook", "previous_secret", { backupType: "webhooks", mcpKey: "previous_secret" })),
	sealedOf(
		columnOf("npmpro_backup_schedule", "passphrase", { backupType: "backup_schedules", mcpKey: "passphrase" }),
	),
	sealedOf(
		columnOf("auth", "secret", {
			rowFilter: { type: ["totp", "totp_pending"] },
			backupType: "users",
			mcpKey: "secret",
			why: "legacy rows may still be plain; the rotation seals them",
		}),
	),
	sealedOf({
		store: "file:database.json",
		key: "password",
		backupType: "never",
		mcpKey: "password",
		why: "re-sealed by secret-key.js rotate with the new instance key",
	}),
	// hashed, not sealed: never rotated
	{
		...columnOf("auth", "secret", { rowFilter: { type: ["password", "backup_code"] } }),
		class: "secret",
		hashed: "argon2id",
		backupType: "users",
	},
	{ ...columnOf("npmpro_api_token", "secret_hash"), class: "secret", hashed: "sha256", backupType: "never" },
	{ ...columnOf("access_list_auth", "password"), class: "secret", hashed: "bcrypt", backupType: "access_lists" },
	// personal values of users
	columnOf("user", "email", { class: "personal", backupType: "users" }),
	columnOf("user", "name", { class: "personal", backupType: "users" }),
	columnOf("user", "nickname", { class: "personal", backupType: "users" }),
	columnOf("user", "npmpro_username", { class: "personal", backupType: "users" }),
	// the plain crowdsec.conf copy the lua bouncer reads
	{
		store: "file:crowdsec.conf",
		key: "API_KEY",
		class: "secret",
		backupType: "never",
		plainCopy: "npmpro/crowdsec.conf",
		why: "the lua bouncer reads it; mode 0600",
	},
	{
		store: "file:crowdsec.conf",
		key: "SECRET_KEY",
		class: "secret",
		backupType: "never",
		plainCopy: "npmpro/crowdsec.conf",
		why: "the lua bouncer reads it; mode 0600",
	},
	// the instance key that encrypts the saved secrets: a backup holds the sealed values, never the key that opens them
	{
		store: "file:secret.key",
		key: "key",
		class: "secret",
		backupType: "never",
		why: "encrypts the saved secrets; a backup holds the sealed values, never this key",
	},
	// the sealed text that proves the instance key opens the saved secrets
	{
		store: "file:secret-key.check",
		key: "check",
		class: "secret",
		backupType: "never",
		why: "proves the instance key opens the saved secrets; never in a backup",
	},
]);

const sessionOnlyAt = (file, route, why, extra = {}) => ({ route, file, ...extra, sessionOnlyWrite: true, why });
const USER_WHY = "an account and its sign-in belong to the person at the keyboard; no token manages users";

const SESSION_ONLY = freezeAll([
	sessionOnlyAt("api-tokens.js", "ALL /api-tokens", "lists every token with its owner; a token cannot manage tokens"),
	sessionOnlyAt("api-tokens.js", "ALL /api-tokens/:token_id", "a token cannot manage tokens"),
	...[
		"GET /migration",
		"POST /migration/upload",
		"POST /migration/folder",
		"POST /migration/:token/apply",
		"DELETE /migration/:token",
	].map((route) =>
		sessionOnlyAt("migration.js", route, "a takeover replaces the users and every item of the instance"),
	),
	sessionOnlyAt("settings-oidc.js", "PUT /settings/oidc", "it decides who can sign in"),
	sessionOnlyAt(
		"settings-oidc.js",
		"ALL /settings/oidc/test",
		"sends the stored client secret to the issuer in the request",
	),
	sessionOnlyAt("settings-oidc.js", "ALL /settings/oidc/icon", "it decides what the sign-in page shows"),
	sessionOnlyAt("settings-oidc.js", "ALL /settings/oidc/icon/url", "fetches a URL the request chooses"),
	sessionOnlyAt(
		"settings-runtime.js",
		"PUT /settings/runtime/:group",
		"forward-auth decides who signs in; the IP services and resolvers decide where lookups go",
		{
			groups: ["forward-auth"],
			keys: { ddns: ["ipv4_services", "ipv6_services", "resolver"], nginx: ["resolver_addresses"] },
		},
	),
	sessionOnlyAt(
		"settings-crowdsec.js",
		"PUT /settings/crowdsec",
		"sends the stored key to the chosen LAPI and AppSec; the bouncer decides what traffic passes",
	),
	sessionOnlyAt("settings-crowdsec.js", "POST /settings/crowdsec/test", "sends the stored key to a URL in the body"),
	sessionOnlyAt(
		"settings-monitoring.js",
		"PUT /settings/geoip",
		"the account id and the stored license key travel together",
	),
	sessionOnlyAt(
		"settings-acme.js",
		"PUT /settings/acme",
		"the instance CA receives the account and every new certificate request",
		{ keys: ["server"] },
	),
	sessionOnlyAt("users.js", "ALL /users", "no token manages users; a token reads only its own user", { guard: true }),
	sessionOnlyAt(
		"../internal/backup.js",
		"POST /backups (types)",
		"a restore or merge of these types changes who signs in or where a stored secret goes",
		{
			types: [
				"users",
				"settings_oidc",
				"settings_notifications",
				"settings_runtime",
				"settings_crowdsec",
				"settings_monitoring",
				"webhooks",
			],
		},
	),
	sessionOnlyAt(
		"backups.js",
		"POST /backups",
		"a backup with secrets holds private keys, password hashes and credentials; the file comes back in this request",
		{ keys: ["secrets"] },
	),
	sessionOnlyAt(
		"backups.js",
		"POST /backups/export",
		"an export with secrets holds private keys, access list passwords and DNS credential values; the file comes back in this request",
		{ keys: ["secrets"] },
	),
	sessionOnlyAt(
		"../lib/express/backup-schedule-router.js",
		"POST /backups/schedules",
		"a passphrase the token chooses opens the secrets of every scheduled backup",
		{ keys: ["passphrase"] },
	),
	sessionOnlyAt(
		"../lib/express/backup-schedule-router.js",
		"PUT /backups/schedules/:id",
		"a passphrase the token chooses opens the secrets of every scheduled backup",
		{ keys: ["passphrase"] },
	),
	sessionOnlyAt("tokens.js", "GET /tokens", "refreshes the token of a caller who already has one"),
	sessionOnlyAt("main.js", "GET /auth", "auth_request for browser pages: a session only"),
	sessionOnlyAt("main.js", "GET /auth/admin", "auth_request for browser pages: a session only"),
	sessionOnlyAt("settings-email.js", "PUT /settings/email", "the server and the login the app mails go through"),
	sessionOnlyAt(
		"settings-acme.js",
		"ALL /settings/acme/replace",
		"deactivates an account at the CA, which cannot be undone",
	),
	sessionOnlyAt("settings-acme.js", "DELETE /settings/acme/accounts/:account_id", "deactivates an account at the CA"),
	sessionOnlyAt(
		"settings-notifications.js",
		"PUT /settings/notifications",
		"the public URL is the address of reset links",
	),
	sessionOnlyAt(
		"webhooks.js",
		"POST /webhooks",
		"the signing secret is in this answer only, and the URL is chosen by the request",
	),
	sessionOnlyAt("webhooks.js", "PUT /webhooks/:id", "changes where signed deliveries go"),
	sessionOnlyAt("webhooks.js", "POST /webhooks/:id/rotate-secret", "the new signing secret is in this answer only"),
	sessionOnlyAt(
		"../lib/express/database-router.js",
		"POST /database/test",
		"it connects to a server the request chooses and sends a password there",
	),
	sessionOnlyAt(
		"../lib/express/database-router.js",
		"POST /database/move",
		"the target receives every table, password and token hashes included",
	),
	...[
		"ALL /users/:user_id/auth",
		"ALL /users/:user_id/invite",
		"ALL /users/:user_id/mfa",
		"ALL /users/:user_id/mfa/totp",
		"ALL /users/:user_id/mfa/totp/enable",
		"ALL /users/:user_id/mfa/totp/disable",
		"ALL /users/:user_id/mfa/backup-codes",
		"ALL /users/:user_id/sessions",
		"ALL /users/:user_id/oidc",
		"ALL /users/me/language",
		"ALL /users/:user_id/avatar",
		"ALL /users/:user_id/api-tokens",
		"ALL /users/:user_id/api-tokens/:token_id",
	].map((route) => sessionOnlyAt("users.js", route, USER_WHY)),
]);

const isTokenHidden = (entry) => entry.class === "personal" || entry.credentialId === true;
const displaysSet = (entry) => entry.class === "secret" || entry.display === "set";

const envNames = (test) => ENV_VALUES.filter(test).map((entry) => entry.name);

const envEntry = (name) => ENV_VALUES.find((entry) => entry.name === name);
const secretEnvNames = () => envNames((entry) => entry.class === "secret");
const fileFormNames = () => envNames((entry) => entry.fileForm === true);
const pageNames = () => envNames((entry) => entry.page !== undefined);
const lockOf = (name) => envEntry(name)?.locks;
const sealedValues = () => STORED_VALUES.filter((entry) => entry.sealed === true);
const tokenHiddenKeys = (store) =>
	STORED_VALUES.filter((entry) => entry.store === store && isTokenHidden(entry)).map((entry) => entry.key);
// The answers an API token reads with the token hidden values set to null (lib/token-filter.js). Each is the store of
// the values and the places of the store's keys in the answer; the paths are derived from the stored entries, so a
// value the registry marks token hidden cannot be left out.
const ANSWER_SHAPES = Object.freeze({
	"settings/oidc": { store: "setting:oidc", prefixes: [""] },
	"settings/email": { store: "setting:email", prefixes: [""] },
	"settings/notifications": { store: "setting:notifications", prefixes: [""] },
	"settings/geoip": { store: "setting:geoip", prefixes: [""] },
	"settings/acme": { store: "npmpro_acme_account", prefixes: ["", "account.", "accounts[]."] },
	"settings-row:oidc": { store: "setting:oidc", prefixes: ["meta."] },
	"settings-row:geoip": { store: "setting:geoip", prefixes: ["meta."] },
});
const TOKEN_ANSWERS = Object.freeze(
	Object.fromEntries(
		Object.entries(ANSWER_SHAPES).map(([id, { store, prefixes }]) => [
			id,
			Object.freeze(prefixes.flatMap((prefix) => tokenHiddenKeys(store).map((key) => `${prefix}${key}`))),
		]),
	),
);
const sessionOnlyEntry = (routeId) => SESSION_ONLY.find((entry) => entry.route === routeId);

export {
	CLASSES,
	displaysSet,
	ENV_VALUES,
	envEntry,
	fileFormNames,
	isTokenHidden,
	lockOf,
	pageNames,
	SESSION_ONLY,
	STORED_VALUES,
	sealedValues,
	secretEnvNames,
	sessionOnlyEntry,
	TOKEN_ANSWERS,
	tokenHiddenKeys,
};
