import path from "node:path";
import { global as logger } from "../../logger.js";
import { isPreset } from "../ddns/presets.js";
import { sealWebhookText } from "../notify/webhook-seal.js";
import { urlHint, validateWebhookUrl } from "../notify/webhook-url.js";
import { RUNTIME_GROUPS } from "../runtime-rules.js";
import { TABLE as SCHEDULE_TABLE, SCHEDULE_TYPE } from "./schedule-rows.js";
import { nextRun } from "./schedule-time.js";

// What a backup can hold, by type: tables, files under the data folder and how stored secrets are opened for an
// archive, stripped, or sealed again with the target's secret box. Secret functions return new rows. Paths are
// relative to the data folder, without a leading or trailing slash.

const CATEGORIES = [
	{ id: "hosts", types: ["proxy_hosts", "redirection_hosts", "dead_hosts", "streams"] },
	{ id: "certificates", types: ["certificates"] },
	{ id: "access_lists", types: ["access_lists"] },
	{ id: "dns_credentials", types: ["dns_credentials"] },
	{ id: "ddns", types: ["ddns"] },
	{ id: "users", types: ["users"] },
	{
		id: "settings",
		types: [
			"settings_runtime",
			"settings_default_site",
			"settings_landing_pages",
			"settings_oidc",
			"settings_notifications",
			"settings_monitoring",
			"settings_crowdsec",
			SCHEDULE_TYPE,
		],
	},
	{ id: "webhooks", types: ["webhooks"] },
	{ id: "custom_files", types: ["custom_nginx", "crowdsec_files"] },
];

const RESTORE_ORDER = [
	"users",
	"dns_credentials",
	"certificates",
	"access_lists",
	"proxy_hosts",
	"redirection_hosts",
	"dead_hosts",
	"streams",
	// after the hosts: a host record follows its host, which a merge writes under a new id
	"ddns",
	"settings_runtime",
	"settings_default_site",
	"settings_landing_pages",
	"settings_oidc",
	"settings_notifications",
	"settings_monitoring",
	"settings_crowdsec",
	SCHEDULE_TYPE,
	"webhooks",
	"custom_nginx",
	"crowdsec_files",
];

const SEALED_PREFIX = "v1:";
const TOTP_AUTH_TYPES = new Set(["totp", "totp_pending"]);
const PRIVATE_KEY = /^privkey\d*\.pem$/u;

const isSealed = (value) => typeof value === "string" && value.startsWith(SEALED_PREFIX);

const isPlainPath = (rel) =>
	typeof rel === "string" &&
	rel !== "" &&
	rel.split("/").every((part) => part !== "" && part !== "." && part !== "..");

// the temporary folder of a Replace account (it holds the EAB pair): never part of a backup, wherever it is
const isReplaceFolder = (part) => part.startsWith(".replace-");

const isUnder = (root) => (rel) => rel === root || rel.startsWith(`${root}/`);

const parentsOf = (paths) =>
	new Set(
		paths.flatMap((rel) => {
			const parts = rel.split("/");
			return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join("/"));
		}),
	);

/**
 * @param   {Object}      options
 * @param   {string[]}    options.roots    the files and folders export copies (folders recursively, through allow)
 * @param   {Function[]}  options.matches  (rel) => boolean, the allowed files and folders
 * @param   {Function}    [options.secret] (rel) => boolean, files left out when a backup has no secrets
 * @param   {string[]}    [options.importOnly] files an older backup holds: a restore places them, an export never writes them
 */
const fileRules = ({ roots, matches, secret = () => false, importOnly = [] }) => {
	const parents = parentsOf([...roots, ...importOnly]);
	return {
		roots,
		importOnly,
		allow: (rel) =>
			isPlainPath(rel) &&
			!rel.split("/").some(isReplaceFolder) &&
			(parents.has(rel) || roots.includes(rel) || matches.some((match) => match(rel))),
		secret: (rel) => isPlainPath(rel) && secret(rel),
	};
};

const NO_FILES = fileRules({ roots: [], matches: [] });

const NO_SECRETS = {
	export: (rowsByTable) => rowsByTable,
	strip: (rowsByTable) => rowsByTable,
	seal: (rowsByTable) => rowsByTable,
};

const mapRows = (rowsByTable, table, fn) =>
	Array.isArray(rowsByTable[table]) ? { ...rowsByTable, [table]: rowsByTable[table].map(fn) } : rowsByTable;

/**
 * @param   {string}  id
 * @param   {string}  key
 */
const settingMetaSecret = (id, key) => {
	const onRow = (fn) => (rowsByTable) =>
		mapRows(rowsByTable, "setting", (row) =>
			row.id === id && row.meta && typeof row.meta === "object" && Object.hasOwn(row.meta, key) ? fn(row) : row,
		);
	return {
		export: (rowsByTable, box) =>
			onRow((row) =>
				isSealed(row.meta[key]) ? { ...row, meta: { ...row.meta, [key]: box.decrypt(row.meta[key]) } } : row,
			)(rowsByTable),
		strip: onRow((row) => {
			const { [key]: _removed, ...meta } = row.meta;
			return { ...row, meta };
		}),
		seal: (rowsByTable, box) =>
			onRow((row) =>
				typeof row.meta[key] === "string" && row.meta[key] !== ""
					? { ...row, meta: { ...row.meta, [key]: box.encrypt(row.meta[key]) } }
					: row,
			)(rowsByTable),
	};
};

/**
 * settingMetaSecret for several keys of one setting row
 *
 * @param   {string}   id
 * @param   {string[]} keys
 */
const settingMetaSecrets = (id, keys) => {
	const parts = keys.map((key) => settingMetaSecret(id, key));
	return {
		export: (rowsByTable, box) => parts.reduce((rows, part) => part.export(rows, box), rowsByTable),
		strip: (rowsByTable) => parts.reduce((rows, part) => part.strip(rows), rowsByTable),
		seal: (rowsByTable, box) => parts.reduce((rows, part) => part.seal(rows, box), rowsByTable),
	};
};

const settingRows = (ids) => [{ table: "setting", where: (qb) => qb.whereIn("id", ids) }];

// the run state and owner stay with the instance; a restore starts them anew
const SCHEDULE_RUN_STATE = [
	"owner_user_id",
	"next_run_at",
	"last_run_at",
	"last_status",
	"last_error",
	"last_file",
	"last_size",
	"last_duration_ms",
];

const withoutRunState = (rowsByTable) =>
	mapRows(rowsByTable, SCHEDULE_TABLE, (row) =>
		Object.fromEntries(Object.entries(row).filter(([column]) => !SCHEDULE_RUN_STATE.includes(column))),
	);

const hasText = (value) => typeof value === "string" && value !== "";

// the engine's last error, its note and the stop after a refusal are kept in the meta next to the provider ids and
// the proxied flag: only those go, so a restored record is tried again and nothing hides a silent stop
const restartedMeta = (meta) => {
	let value = meta;
	if (typeof meta === "string") {
		try {
			value = JSON.parse(meta);
		} catch {
			return null;
		}
	}
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	const { error_i18n: _key, error_values: _values, note_i18n: _note, stopped: _stopped, ...rest } = value;
	return typeof meta === "string" ? JSON.stringify(rest) : rest;
};

const isOrphan = (row) => {
	let meta = row.meta;
	if (typeof meta === "string") {
		try {
			meta = JSON.parse(meta);
		} catch {
			return false;
		}
	}
	return meta !== null && typeof meta === "object" && meta.orphan === true;
};

// a record NPMpro made for a host is only ever created by the engine, until its first run succeeds (meta.create_only);
// after a restore that first run may meet a record the backup knows nothing about, so a restored created record starts
// as create-only again: it is accepted only when nothing is there or the record holds the value it wrote (last_ipv4,
// last_ipv6), and anything else becomes "exists" for the user to decide
const markedCreateOnly = (row, meta) => {
	if (row.origin !== "created") return meta;
	if (typeof meta === "string") return JSON.stringify({ ...JSON.parse(meta), create_only: true });
	return { ...(meta ?? {}), create_only: true };
};

// a restored DDNS record is checked again by the next cycle (a disabled one stays disabled); a custom or preset record
// whose sealed details did not come along (a backup without secrets) is disabled and says so
const restartedRecord = (row) => {
	const urlMissing = (row.provider === "custom" || isPreset(row.provider)) && !hasText(row.secret);
	const enabled = Number(row.enabled) && !urlMissing;
	const meta = markedCreateOnly(row, restartedMeta(row.meta));
	const marked = urlMissing
		? {
				...(typeof meta === "string" ? JSON.parse(meta) : meta),
				error_i18n: row.provider === "custom" ? "error.ddns-custom-url-missing" : "error.ddns-secret-missing",
			}
		: meta;
	return {
		...row,
		enabled: urlMissing ? 0 : row.enabled,
		state: enabled ? "pending" : "disabled",
		failures: 0,
		next_try_on: null,
		error: null,
		meta: urlMissing && typeof meta === "string" ? JSON.stringify(marked) : marked,
	};
};

// the custom provider's URL, method and expected text and a preset's account details are sealed in the record's secret column
const ddnsSecrets = {
	export: (rowsByTable, box) =>
		mapRows(rowsByTable, "npmpro_ddns_record", (row) =>
			isSealed(row.secret) ? { ...row, secret: box.decrypt(row.secret) } : row,
		),
	strip: (rowsByTable) => mapRows(rowsByTable, "npmpro_ddns_record", (row) => ({ ...row, secret: null })),
	seal: (rowsByTable, box) =>
		mapRows(rowsByTable, "npmpro_ddns_record", (row) =>
			row.secret !== null && typeof row.secret === "object" ? { ...row, secret: box.encrypt(row.secret) } : row,
		),
};

const WEBHOOK_TABLE = "npmpro_webhook";
const WEBHOOK_SECRETS = ["url", "secret", "previous_secret"];

// a sealed value opened for the archive; one this instance cannot open (saved with another key) leaves the archive as
// an empty value (the columns are NOT NULL), so that webhook comes back off and the backup goes on
const openedOrEmpty = (value, box, onFail) => {
	if (!isSealed(value)) return value;
	try {
		return box.decrypt(value);
	} catch {
		onFail();
		return "";
	}
};

// the URL and the signing secrets are sealed text columns. An export holds them clear (inside the encrypted archive),
// without secrets they are empty (the hint of the URL goes too); sealing writes them again through the one webhook
// seal helper (the hint is made from the URL, not taken from the file)
const webhookSecrets = {
	export: (rowsByTable, box) =>
		mapRows(rowsByTable, WEBHOOK_TABLE, (row) => {
			// one warning per webhook (its id and name, never a value); the backup goes on
			let unopenable = false;
			const opened = Object.fromEntries(
				Object.entries(row).map(([column, value]) => [
					column,
					WEBHOOK_SECRETS.includes(column)
						? openedOrEmpty(value, box, () => {
								unopenable = true;
							})
						: value,
				]),
			);
			if (unopenable) {
				logger.warn(
					`Backup: a stored value of the webhook ${row.id} (${row.name}) cannot be opened with this key; it is left out and the webhook restores off`,
				);
			}
			return opened;
		}),
	strip: (rowsByTable) =>
		mapRows(rowsByTable, WEBHOOK_TABLE, (row) => ({
			...row,
			url: "",
			url_hint: "",
			secret: "",
			previous_secret: null,
			previous_secret_until: null,
		})),
	seal: (rowsByTable, box) =>
		mapRows(rowsByTable, WEBHOOK_TABLE, (row) => {
			const sealed = { ...row };
			for (const column of WEBHOOK_SECRETS) {
				if (hasText(sealed[column]) && !isSealed(sealed[column])) {
					sealed[column] = sealWebhookText(sealed[column], box);
				}
			}
			// a clear URL that is no URL has no hint (the webhook then comes back disabled, asking for the URL)
			if (hasText(row.url) && !isSealed(row.url)) {
				const checked = validateWebhookUrl(row.url);
				sealed.url_hint = checked.url ? urlHint(checked.url) : "";
			}
			return sealed;
		}),
};

// A restored webhook sends only when it came with its URL and its secret: one without (a backup without secrets, or
// values this instance could not open) comes back off with the reason "restore", asks for its URL again and gets a new
// secret on that save. No webhook.disabled event and no mail goes out for it: a restore is the administrator's own
// action and notifications are paused while it runs. A restored webhook is not failing: its failing period starts over.
// Runs after seal (a usable row then holds a sealed URL, a sealed secret and a hint made from a valid URL). Anything
// less is unusable, whatever it was (empty, null, an unopenable value or an invalid URL): the whole row's secrets are
// cleared so the NOT NULL columns hold "" and no half state stays.
const restoredWebhook = (row) => {
	const usable = hasText(row.url) && hasText(row.secret) && hasText(row.url_hint);
	// an empty or unopenable previous secret is dropped with its date (a usable row then signs with its secret only)
	const previous = hasText(row.previous_secret) ? {} : { previous_secret: null, previous_secret_until: null };
	return {
		...row,
		failing_since: null,
		...previous,
		...(usable
			? {}
			: {
					enabled: false,
					disabled_reason: "restore",
					url: "",
					url_hint: "",
					secret: "",
					previous_secret: null,
					previous_secret_until: null,
				}),
	};
};

const scheduleSecrets = {
	export: (rowsByTable, box) =>
		mapRows(withoutRunState(rowsByTable), SCHEDULE_TABLE, (row) =>
			isSealed(row.passphrase) ? { ...row, passphrase: box.decrypt(row.passphrase).passphrase } : row,
		),
	strip: (rowsByTable) =>
		mapRows(withoutRunState(rowsByTable), SCHEDULE_TABLE, (row) => ({ ...row, passphrase: null })),
	seal: (rowsByTable, box) =>
		mapRows(rowsByTable, SCHEDULE_TABLE, (row) =>
			hasText(row.passphrase) && !isSealed(row.passphrase)
				? { ...row, passphrase: box.encrypt({ passphrase: row.passphrase }) }
				: row,
		),
};

// EAB values serve one registration only: never in a backup, also not in one with secrets (rule 3)
const withoutEab = (rowsByTable) =>
	mapRows(rowsByTable, "npmpro_acme_account", (row) => ({ ...row, eab_kid: null, eab_hmac_key: null }));

const CERTIFICATE_FILES = [
	/^tls\/certbot\/archive\/npm-\d+$/u,
	/^tls\/certbot\/archive\/npm-\d+\/[a-z]+\d+\.pem$/u,
	/^tls\/certbot\/renewal\/npm-\d+\.conf$/u,
	/^tls\/certbot\/accounts(?:\/[A-Za-z0-9._-]+)*$/u,
	/^tls\/custom\/npm-\d+$/u,
	/^tls\/custom\/npm-\d+\/[a-z_]+\.pem$/u,
	/^tls\/custom\/npm-\d+\.der$/u,
	/^tls\/certbot\/live\/npm-\d+\.der$/u,
	/^tls\/mtls\/npm-\d+\.pem$/u,
].map((pattern) => (rel) => pattern.test(rel));

// the pages the bouncer shows; crowdsec.conf is written from the crowdsec setting row (settings_crowdsec) and is no
// longer exported, but older backups hold it: it stays allowed, and a restore imports it (reloadSettings.crowdsec)
const CROWDSEC_FILES = ["crowdsec/ban.html", "crowdsec/captcha.html"];
const LEGACY_CROWDSEC_CONF = "crowdsec/crowdsec.conf";

const TYPES = {
	proxy_hosts: {
		tables: [
			{ table: "proxy_host" },
			{ table: "npmpro_location" },
			{ table: "npmpro_proxy_host_access_list" },
			{ table: "npmpro_proxy_host_server" },
			{ table: "npmpro_location_server" },
		],
		files: NO_FILES,
		secrets: NO_SECRETS,
	},
	redirection_hosts: { tables: [{ table: "redirection_host" }], files: NO_FILES, secrets: NO_SECRETS },
	dead_hosts: { tables: [{ table: "dead_host" }], files: NO_FILES, secrets: NO_SECRETS },
	streams: {
		tables: [{ table: "stream" }, { table: "npmpro_stream_server" }],
		files: NO_FILES,
		secrets: NO_SECRETS,
	},
	certificates: {
		// certificate first: its count is the type's count
		tables: [{ table: "certificate" }, { table: "npmpro_acme_account" }],
		// live/npm-<id>/ holds symlinks into archive/ and is recreated on restore; only the .der files next to it
		files: fileRules({
			roots: [
				"tls/certbot/archive",
				"tls/certbot/renewal",
				"tls/certbot/accounts",
				"tls/certbot/live",
				"tls/custom",
				"tls/mtls",
			],
			matches: CERTIFICATE_FILES,
			secret: (rel) =>
				PRIVATE_KEY.test(path.posix.basename(rel)) ||
				(rel.startsWith("tls/certbot/accounts/") && path.posix.basename(rel) === "private_key.json"),
		}),
		secrets: { export: withoutEab, strip: withoutEab, seal: (rowsByTable) => rowsByTable },
	},
	access_lists: {
		tables: [
			{ table: "access_list" },
			{ table: "access_list_auth" },
			{ table: "access_list_client" },
			{ table: "npmpro_access_list_country" },
		],
		files: NO_FILES,
		secrets: {
			...NO_SECRETS,
			// the passwords are hashes; blank ones let nobody in until a password is set
			strip: (rowsByTable) => mapRows(rowsByTable, "access_list_auth", (row) => ({ ...row, password: "" })),
		},
	},
	dns_credentials: {
		// the domains of a credential hold only names: no secret column
		tables: [{ table: "npmpro_dns_credential" }, { table: "npmpro_dns_domain" }],
		files: NO_FILES,
		secrets: {
			export: (rowsByTable, box) =>
				mapRows(rowsByTable, "npmpro_dns_credential", (row) =>
					isSealed(row.values) ? { ...row, values: box.decrypt(row.values) } : row,
				),
			strip: (rowsByTable) => mapRows(rowsByTable, "npmpro_dns_credential", (row) => ({ ...row, values: {} })),
			seal: (rowsByTable, box) =>
				mapRows(rowsByTable, "npmpro_dns_credential", (row) =>
					isSealed(row.values) ? row : { ...row, values: box.encrypt(row.values ?? {}) },
				),
		},
	},
	// the update history is not backed up. A restored record starts over: the next cycle checks it
	ddns: {
		tables: [{ table: "npmpro_ddns_record" }],
		files: NO_FILES,
		secrets: ddnsSecrets,
		// a host record whose delete at the provider failed (an orphan) is a note for this instance only
		exportFilter: (rowsByTable) =>
			Array.isArray(rowsByTable.npmpro_ddns_record)
				? { ...rowsByTable, npmpro_ddns_record: rowsByTable.npmpro_ddns_record.filter((row) => !isOrphan(row)) }
				: rowsByTable,
		restoreRows: (rowsByTable) => mapRows(rowsByTable, "npmpro_ddns_record", restartedRecord),
	},
	users: {
		tables: [{ table: "user" }, { table: "auth" }, { table: "user_permission" }],
		files: fileRules({ roots: ["public/avatar"], matches: [isUnder("public/avatar")] }),
		secrets: {
			// TOTP secrets are sealed as { totp }; rows from before are plaintext base32 (lib/totp-secret.js)
			export: (rowsByTable, box) =>
				mapRows(rowsByTable, "auth", (row) =>
					TOTP_AUTH_TYPES.has(row.type) && isSealed(row.secret)
						? { ...row, secret: box.decrypt(row.secret).totp }
						: row,
				),
			// every auth row is a credential (password and backup code hashes, TOTP secrets, and any type added later),
			// so they all go: these users cannot sign in until an admin sets a password
			strip: (rowsByTable) => ({ ...rowsByTable, auth: [] }),
			seal: (rowsByTable, box) =>
				mapRows(rowsByTable, "auth", (row) =>
					TOTP_AUTH_TYPES.has(row.type) && typeof row.secret === "string" && row.secret !== ""
						? { ...row, secret: box.encrypt({ totp: row.secret }) }
						: row,
				),
		},
	},
	// the webhooks of Settings, Notifications; their deliveries are never part of a backup
	webhooks: {
		tables: [{ table: WEBHOOK_TABLE }],
		files: NO_FILES,
		secrets: webhookSecrets,
		restoreRows: (rowsByTable) => mapRows(rowsByTable, WEBHOOK_TABLE, restoredWebhook),
	},
	settings_runtime: { tables: settingRows([...RUNTIME_GROUPS, "acme"]), files: NO_FILES, secrets: NO_SECRETS },
	settings_default_site: {
		tables: settingRows(["default-site"]),
		files: fileRules({ roots: ["public/html"], matches: [isUnder("public/html")] }),
		secrets: NO_SECRETS,
	},
	// the choices and custom pages; their files under /data/public/pages are written from the database
	settings_landing_pages: { tables: settingRows(["landing_pages"]), files: NO_FILES, secrets: NO_SECRETS },
	settings_oidc: {
		tables: settingRows(["oidc"]),
		files: NO_FILES,
		secrets: settingMetaSecret("oidc", "client_secret"),
	},
	// the mail server and the notification rules; the mail password is the one secret
	settings_notifications: {
		tables: settingRows(["email", "notifications"]),
		files: NO_FILES,
		secrets: settingMetaSecret("email", "password"),
	},
	settings_monitoring: {
		tables: settingRows(["monitoring", "geoip"]),
		files: NO_FILES,
		secrets: settingMetaSecret("geoip", "license_key"),
	},
	settings_crowdsec: {
		tables: settingRows(["crowdsec"]),
		files: NO_FILES,
		secrets: settingMetaSecrets("crowdsec", ["api_key", "captcha_secret_key"]),
	},
	custom_nginx: {
		tables: [],
		files: fileRules({ roots: ["custom_nginx"], matches: [isUnder("custom_nginx")] }),
		secrets: NO_SECRETS,
	},
	crowdsec_files: {
		tables: [],
		files: fileRules({
			roots: CROWDSEC_FILES,
			importOnly: [LEGACY_CROWDSEC_CONF],
			matches: [(rel) => CROWDSEC_FILES.includes(rel) || rel === LEGACY_CROWDSEC_CONF],
			// an older backup's crowdsec.conf holds the bouncer API key
			secret: (rel) => rel === LEGACY_CROWDSEC_CONF,
		}),
		secrets: NO_SECRETS,
	},
	[SCHEDULE_TYPE]: { tables: [{ table: SCHEDULE_TABLE }], files: NO_FILES, secrets: scheduleSecrets },
};

// restored schedules: the restoring admin owns them, unknown types go, one that cannot run comes back paused
TYPES[SCHEDULE_TYPE].restoreRows = (rowsByTable, { adminUserId, nowMs }) =>
	mapRows(rowsByTable, SCHEDULE_TABLE, (row) => {
		const types = (Array.isArray(row.types) ? row.types : []).filter((typeId) => Object.hasOwn(TYPES, typeId));
		const missingPassphrase = row.protection === "passphrase" && !hasText(row.passphrase);
		const enabled = Boolean(Number(row.enabled)) && types.length > 0 && !missingPassphrase;
		const base = Object.fromEntries(SCHEDULE_RUN_STATE.map((column) => [column, null]));
		return {
			...row,
			...base,
			types,
			owner_user_id: adminUserId,
			enabled,
			next_run_at: enabled ? nextRun({ ...row, last_run_at: null }, new Date(nowMs)).toISOString() : null,
		};
	});

const FILES_PREFIX = "files/";

/**
 * The allow callback for extractTo: whether one of the chosen types takes the archive path.
 *
 * @param   {string[]}  types
 * @param   {string}    relUnderArchive   e.g. files/custom_nginx/http.conf
 * @returns {boolean}
 */
const allowFile = (types, relUnderArchive) => {
	if (typeof relUnderArchive !== "string" || !relUnderArchive.startsWith(FILES_PREFIX)) return false;
	const rel = relUnderArchive.slice(FILES_PREFIX.length);
	return types.some((type) => Object.hasOwn(TYPES, type) && TYPES[type].files.allow(rel));
};

export { allowFile, CATEGORIES, LEGACY_CROWDSEC_CONF, RESTORE_ORDER, TYPES };
