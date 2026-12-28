import { accessSync, constants, existsSync } from "node:fs";
import { botDetectionState, testConnection } from "../lib/crowdsec/connection-test.js";
import { applyCrowdsecFiles, bouncerLoaded } from "../lib/crowdsec/files.js";
import {
	hasHandEditedLegacyConf,
	importCrowdsecFile,
	recoverCrowdsecFromWrittenFile,
	retireLegacyCrowdsecConf,
} from "../lib/crowdsec/import.js";
import { crowdsecKeyState } from "../lib/crowdsec/key-state.js";
import {
	applyCrowdsecUpdate,
	appsecKeyMissing,
	CROWDSEC_FIELDS,
	changedCrowdsecKeys,
	isValidValue,
	requiredFiles,
	validateCrowdsec,
} from "../lib/crowdsec/settings.js";
import { renderStartupBlock, startupWarnings } from "../lib/crowdsec/startup-block.js";
import { effectiveCrowdsec, getCrowdsecConfig, hasStoredCrowdsec, saveStoredCrowdsec } from "../lib/crowdsec/store.js";
import { tlsFileParses, unusableStartFiles } from "../lib/crowdsec/tls-files.js";
import { lockedByOf } from "../lib/environment-info.js";
import errs from "../lib/error.js";
import { logFilesOn, prepareLogFiles, TLS_LOG_FILE } from "../lib/log-files.js";
import { rooted } from "../lib/paths.js";
import { getRuntimeConfig, invalidate } from "../lib/runtime-config.js";
import { defaultSecretBox } from "../lib/secret-box.js";
import { global as logger } from "../logger.js";
import internalAuditLog from "./audit-log.js";
import internalLandingPages from "./landing-pages.js";
import internalNginx from "./nginx.js";
import { runtimeExclusive } from "./runtime-queue.js";
import { shadowedFor } from "./shadowed.js";

const TEST_TIMEOUT_MS = 5000;
const NGINX_DIR = rooted("/data/nginx");
const PAGES = { ban: "ban_template_path", captcha: "captcha_template_path" };
const FIELD_OF_KEY = new Map(CROWDSEC_FIELDS.map((field) => [field.key, field]));

// Filled in at startup: the monitoring reader's last poll (status line), and a poll right after a save
const hooks = { result: () => null, onApplied: async () => {} };

/**
 * Replaces the given hooks, unknown names are ignored
 *
 * @param {{ result?: Function, onApplied?: Function }} next
 */
const setCrowdsecHooks = (next) => {
	for (const name of Object.keys(hooks)) {
		if (typeof next?.[name] === "function") hooks[name] = next[name];
	}
};

const fileExists = (file) => existsSync(rooted(file));
const fileReadable = (file) => {
	try {
		accessSync(rooted(file), constants.R_OK);
		return true;
	} catch {
		return false;
	}
};
const encrypt = (plain) => defaultSecretBox.encrypt(plain);
const FILE_CHECKS = { exists: fileExists, readable: fileReadable, parses: tlsFileParses };

const statusOf = async () => {
	const last = hooks.result();
	return {
		loaded: await bouncerLoaded(),
		reachable: Boolean(last?.reachable),
		last_contact: last?.fetched_at ?? null,
		error: last?.error ?? null,
		key_refused: crowdsecKeyState.view(),
	};
};

const HTTP_STATUS = /HTTP (?<code>\d{3})/u;

/**
 * Feeds the refused-key state from a connection test of the saved values. The LAPI check: a refusal sets the LAPI part
 * (a confirmed refusal of the key unless a TLS client certificate is the authentication), an answer clears it. The
 * AppSec check: a 401 sets the AppSec part, an answer that took the key (or no AppSec URL) clears it. Any other result
 * (unreachable, TLS) leaves a part. A bouncer that is off clears the state.
 *
 * @param {Object} values  the saved settings, secrets in plain text
 * @param {{ checks: Object[] }} [result]  testConnection's result, when the bouncer is on
 */
const feedKeyState = (values, result) => {
	if (!values.enabled) {
		crowdsecKeyState.clear();
		return;
	}
	const lapi = result?.checks.find((item) => item.name === "lapi");
	if (lapi?.result === "key_refused") {
		const code = Number(HTTP_STATUS.exec(lapi.message)?.groups.code) || undefined;
		crowdsecKeyState.lapi(true, code, { byKey: !values.use_tls_auth });
	} else if (lapi?.result === "ok") crowdsecKeyState.lapi(false);
	const appsec = result?.checks.find((item) => item.name === "appsec");
	if (!appsec) crowdsecKeyState.appsec(false);
	else if (appsec.result === "refused") crowdsecKeyState.appsec(true);
	else if (appsec.result === "ok") crowdsecKeyState.appsec(false);
};

// the settings a connection test depends on for the key: when a test used these, its answer is about the saved key
const sameTarget = (a, b) =>
	a.api_key === b.api_key &&
	a.api_url === b.api_url &&
	a.appsec_url === b.appsec_url &&
	a.ssl_verify === b.ssl_verify;

// the poll asks for this while the AppSec part is set and the LAPI takes the key: a key fixed at runtime clears it
crowdsecKeyState.onRecheck(async () => {
	const { values } = await getCrowdsecConfig();
	feedKeyState(values, values.enabled ? await testConnection(values, { timeoutMs: TEST_TIMEOUT_MS }) : undefined);
});

// a check that ran with the saved values feeds the state only while they are still saved (a later save wins)
const feedIfStillSaved = async (values, result) => {
	const current = (await getCrowdsecConfig()).values;
	if (current.enabled === values.enabled && sameTarget(values, current)) feedKeyState(values, result);
};

// the GET answer: the values without the two secrets, whether each is set, the locks and the status line
const viewOf = async (cfg) => {
	const { api_key: apiKey, captcha_secret_key: captchaSecret, ...values } = cfg.values;
	return {
		...values,
		api_key_set: apiKey !== "" || cfg.failed.includes("api_key"),
		captcha_secret_set: captchaSecret !== "" || cfg.failed.includes("captcha_secret_key"),
		locked: cfg.locked,
		locked_by: lockedByOf("crowdsec", cfg.locked),
		shadowed: await shadowedFor("crowdsec", cfg),
		secret_error: cfg.secretError,
		status: await statusOf(),
	};
};

// the save step of applyCrowdsec: nginx -t, the row, the reload; a failed reload puts the row back
const testSaveReload = (planned) => async () => {
	try {
		await internalNginx.test();
	} catch (err) {
		throw new errs.ValidationError(err.message || "nginx config test failed", undefined, { cause: err });
	}
	await saveStoredCrowdsec(planned.next);
	try {
		await internalNginx.reload();
	} catch (err) {
		try {
			await saveStoredCrowdsec(planned.before.stored);
		} catch (restoreErr) {
			logger.error(`CrowdSec: the settings could not be put back after the failed reload: ${restoreErr.message}`);
		}
		throw new errs.ValidationError(err.message || "nginx reload failed", undefined, { cause: err });
	}
};

/**
 * CrowdSec reads the log files: turning it on writes them (Write log files stays as stored, the rules lock it). The
 * file on disk still says the old CrowdSec state, so its value tells whether the includes are off now.
 *
 * @param   {Object}  values  the CrowdSec values about to be written
 * @returns {Promise<{ turnsOn: boolean, extraFiles: Object[] }>}
 */
const logFilesForCrowdsec = async (values) => {
	const logs = (await getRuntimeConfig("logs")).values;
	const logsOn = logs.write_log_files;
	const turnsOn = !logsOn && Boolean(values.enabled);
	if (turnsOn) {
		await prepareLogFiles({ nginxDir: NGINX_DIR });
		if (logs.tls_handshake_log) await prepareLogFiles({ nginxDir: NGINX_DIR, names: [TLS_LOG_FILE], links: false });
	}
	return { turnsOn, extraFiles: turnsOn ? logFilesOn(logs.log_format, logs.tls_handshake_log) : [] };
};

/**
 * Inside the runtime queue: plan() reads the row and works out the new settings (so a save that committed meanwhile is
 * not lost), then the files of the new values, nginx -t, the row, the reload; a failed test or reload puts the files
 * and that row back.
 *
 * @param   {Function} plan  async () => { before, next, after }
 * @returns {Promise<{ before: Object, next: Object, after: Object }>}
 */
const applyCrowdsec = (plan) =>
	runtimeExclusive(async () => {
		const planned = await plan();
		const { extraFiles } = await logFilesForCrowdsec(planned.after.values);
		try {
			await applyCrowdsecFiles(planned.after.values, testSaveReload(planned), { extraFiles });
		} finally {
			// the CrowdSec lock of Write log files follows the saved state
			invalidate("logs");
		}
		return planned;
	});

// the pages the bouncer reads (ban, captcha): a missing one is only a warning, the bouncer runs without it
const missingPagesOf = (values) =>
	values.enabled ? requiredFiles({ ...values, use_tls_auth: false }).filter((file) => !fileReadable(file)) : [];

/**
 * The start gate, shared by the start and a restore: the files the bouncer cannot start without (unusableStartFiles),
 * and an AppSec URL without an API key (appsecKeyMissing); while either applies the include leaves the bouncer off and
 * the row stays as it is.
 *
 * @param   {Object}   values
 * @param   {Object}   log
 * @param   {string[]} [failedSecrets]  saved keys that cannot be decrypted: the AppSec key is then not missing but
 *                                      unreadable, and the log says so
 * @returns {{ missingFiles: string[], appsecNoKey: boolean, bouncerOff: boolean }}
 */
const startGate = (values, log, failedSecrets = []) => {
	const missingFiles = unusableStartFiles(values);
	if (missingFiles.length > 0) {
		log.warn(
			`CrowdSec: ${missingFiles.join(", ")} is not set, missing, unreadable or not valid PEM, the bouncer stays off`,
		);
	}
	const appsecNoKey = appsecKeyMissing(values);
	if (appsecNoKey) {
		log.warn(
			failedSecrets.includes("api_key")
				? "CrowdSec: the saved API key cannot be decrypted, the bouncer stays off until the key is entered again in Settings, CrowdSec"
				: "CrowdSec: AppSec has no API key, the bouncer stays off until the key is entered in Settings, CrowdSec",
		);
	}
	return { missingFiles, appsecNoKey, bouncerOff: missingFiles.length > 0 || appsecNoKey };
};

/**
 * At every start: the one-time import, then crowdsec.conf and the two includes written from the row (with the log
 * includes when CrowdSec is on) and checked with nginx -t (the reload at the end of prepareApp loads them). A failed nginx -t puts the previous files back (the
 * bouncer stays as nginx loaded it) and is returned for the startup block. Never throws.
 *
 * @param   {Object} [deps]
 * @param   {Object} [deps.nginx]  { test }
 * @param   {Object} [deps.log]
 * @returns {Promise<{ values: Object, locked: string[], nginxError: string|null, missingFiles: string[],
 *          appsecNoKey: boolean, missingPages: string[], secretError: boolean, failedSecrets: string[] } | null>}
 *          null when the row could not be read; missingFiles: the files that keep the bouncer off, appsecNoKey: an
 *          AppSec URL without a key keeps it off, missingPages: the pages it runs without, failedSecrets: the saved
 *          keys that cannot be decrypted and are not set by a variable (secretError is true exactly when
 *          failedSecrets is not empty)
 */
const startCrowdsec = async ({ nginx = internalNginx, log = logger } = {}) => {
	try {
		if (!(await hasStoredCrowdsec())) await importCrowdsecFile({ log });
		const cfg = await getCrowdsecConfig();
		if (cfg.invalid.length > 0) log.warn(`CrowdSec: ignored invalid values of ${cfg.invalid.join(", ")}`);
		const failedSecrets = cfg.failed.filter((key) => !cfg.locked.includes(key));
		// the bouncer parses its TLS client files when nginx starts, which nginx -t does not do: one it cannot parse
		// would stop nginx
		const { missingFiles, appsecNoKey, bouncerOff } = startGate(cfg.values, log, failedSecrets);
		const missingPages = missingPagesOf(cfg.values);
		let nginxError = null;
		try {
			await runtimeExclusive(async () => {
				// the logs settings were worked out from the file the last start left, which may say the other state
				try {
					const { extraFiles } = await logFilesForCrowdsec(cfg.values);
					await applyCrowdsecFiles(cfg.values, () => nginx.test(), { bouncerOff, extraFiles });
				} finally {
					invalidate("logs");
				}
			});
		} catch (err) {
			nginxError = err.message;
			log.error(`CrowdSec: the settings did not pass nginx -t and were not applied: ${err.message}`);
		}
		// the new file is written: the old one is not read anymore
		if (nginxError === null) await retireLegacyCrowdsecConf({ log });
		return {
			values: cfg.values,
			locked: cfg.locked,
			nginxError,
			missingFiles,
			appsecNoKey,
			missingPages,
			secretError: cfg.secretError,
			failedSecrets,
		};
	} catch (err) {
		log.error(`Could not apply the CrowdSec settings at startup: ${err.message}`);
		return null;
	}
};

const STARTUP_TEST_MS = 2000;
const LOCAL_CONF = "/data/crowdsec/crowdsec.conf.local";

/**
 * Prints the CrowdSec block of the startup log; the connection checks have short timeouts and startup does not wait
 * for this (prepareApp does not await it). Never throws.
 *
 * @param   {Object|null} start   startCrowdsec's result
 * @param   {Object}      [deps]
 * @param   {Function}    [deps.print]
 * @param   {number}      [deps.timeoutMs]
 * @param   {Function}    [deps.test]
 * @returns {Promise<void>}
 */
const logCrowdsecBlock = async (
	start,
	{ print = (text) => console.log(text), timeoutMs = STARTUP_TEST_MS, test = testConnection } = {},
) => {
	if (!start) return;
	try {
		const {
			values,
			locked,
			nginxError,
			missingFiles = [],
			appsecNoKey = false,
			missingPages = [],
			failedSecrets = [],
		} = start;
		const bouncerOff = missingFiles.length > 0 || appsecNoKey;
		const active = values.enabled && !nginxError && !bouncerOff;
		const result = active ? await test(values, { timeoutMs }) : null;
		const checks = result ? result.checks : [];
		feedKeyState(values, result ?? undefined);
		const warnings = startupWarnings({
			values,
			checks,
			nginxError,
			missingFiles,
			missingPages,
			localOverride: fileExists(LOCAL_CONF),
			failedSecrets,
		});
		print(
			renderStartupBlock({
				values,
				lockedBy: lockedByOf("crowdsec", locked),
				checks,
				warnings,
				bouncerOff,
				failedSecrets,
			}),
		);
	} catch (err) {
		logger.warn(`CrowdSec: the startup check failed: ${err.message}`);
	}
};

const internalCrowdsecSetting = {
	/**
	 * @param   {Access}  access
	 * @returns {Promise<Object>}
	 */
	get: async (access) => {
		access.canAdmin();
		return await viewOf(await getCrowdsecConfig());
	},

	/**
	 * Validates, runs the connection test while the bouncer is on (unless force), then in the runtime queue reads the
	 * row again, applies the changes to it, validates again, writes the files, tests nginx, saves the row and reloads;
	 * any failure from nginx on puts the files and the row back.
	 *
	 * @param   {Access}  access
	 * @param   {Object}  body  validated against the PUT schema
	 * @returns {Promise<Object>}  the same as get()
	 */
	update: async (access, body) => {
		access.canAdmin();
		const { force = false, ...changes } = body ?? {};
		// the schema checks the form of each value; what only the rules know (a path with "..") is refused here, as a
		// stored value the rules refuse would silently fall back to its default
		const refused = Object.keys(changes).filter(
			(key) =>
				FIELD_OF_KEY.has(key) && changes[key] !== null && !isValidValue(FIELD_OF_KEY.get(key), changes[key]),
		);
		if (refused.length > 0) throw new errs.ValidationError(`Invalid value of ${refused.join(", ")}.`);
		// read again inside the runtime queue, so two saves that overlap both keep their changes
		const plan = async () => {
			const before = await getCrowdsecConfig();
			const next = applyCrowdsecUpdate(before.stored, changes, before.locked, encrypt);
			const after = effectiveCrowdsec(next);
			const problems = validateCrowdsec(after.values, FILE_CHECKS);
			if (problems.length > 0) throw new errs.ValidationError(problems.join(" "));
			return { before, next, after };
		};
		// the connection test (up to 5 s) runs before the queue, so it does not hold the other runtime changes
		const tested = await plan();
		const values = tested.after.values;
		// AppSec answers 401 to a wrong key and with "deny" every request is refused, the admin UI included while it is
		// checked like every host: saving that is never allowed, not even forced
		const lockoutRisk =
			values.appsec_url !== "" && values.appsec_failure_action === "deny" && values.admin_ui === "checked";
		if (values.enabled && (!force || lockoutRisk)) {
			const result = await testConnection(values, { timeoutMs: TEST_TIMEOUT_MS });
			const blocked = lockoutRisk && result.checks.some((item) => item.name === "appsec" && item.result !== "ok");
			if (blocked || (!result.ok && !force)) {
				throw new errs.ConnectionTestError(result.checks, undefined, blocked ? "appsec_deny_admin" : undefined);
			}
		}
		const { before, after } = await applyCrowdsec(plan);
		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "setting",
			meta: {
				id: "crowdsec",
				changed: changedCrowdsecKeys(before.values, after.values, changes, before.locked),
				...(force ? { forced: true } : {}),
			},
		});
		void Promise.resolve()
			.then(() => hooks.onApplied())
			.catch((err) => logger.warn(`CrowdSec: the poll after the save failed: ${err.message}`));
		void (after.values.enabled ? testConnection(after.values, { timeoutMs: TEST_TIMEOUT_MS }) : Promise.resolve())
			.then((result) => feedIfStillSaved(after.values, result))
			.catch((err) => logger.warn(`CrowdSec: the key check after the save failed: ${err.message}`));
		return await internalCrowdsecSetting.get(access);
	},

	/**
	 * The connection test with the submitted (unsaved) values; a secret left empty uses the saved one. Never throws
	 * the upstream status of a bad key: testConnection maps every failure to a check.
	 *
	 * @param   {Access}  access
	 * @param   {Object}  body  validated against the test schema
	 * @returns {Promise<{ ok: boolean, checks: Object[] }>}
	 */
	test: async (access, body) => {
		access.canAdmin();
		const { force: _force, ...changes } = body ?? {};
		const before = await getCrowdsecConfig();
		const { values } = effectiveCrowdsec(applyCrowdsecUpdate(before.stored, changes, before.locked, encrypt));
		const result = await testConnection(values, { timeoutMs: TEST_TIMEOUT_MS });
		// only a test of the saved key and addresses says anything about the saved state
		const saved = effectiveCrowdsec(before.stored).values;
		if (sameTarget(values, saved)) feedKeyState(saved, result);
		return result;
	},

	/**
	 * Whether visitors get CrowdSec's bot detection check, asked from AppSec with the saved settings. While the bouncer
	 * is not loaded nobody gets it, whatever AppSec says. While the check is on, also whether CrowdSec has the rule that
	 * leaves it out for a host or location with bot detection off.
	 *
	 * @param   {Access}  access
	 * @returns {Promise<{ state: "active"|"inactive"|"crowdsec_off"|"appsec_off"|"unknown",
	 *                     exemption: "ready"|"missing"|"unknown" }>}
	 */
	botDetection: async (access) => {
		access.canAdmin();
		const { values } = await getCrowdsecConfig();
		if (!values.enabled || !(await bouncerLoaded())) return { state: "crowdsec_off", exemption: "unknown" };
		if (values.appsec_url === "") return { state: "appsec_off", exemption: "unknown" };
		return await botDetectionState(values, { timeoutMs: TEST_TIMEOUT_MS });
	},

	/**
	 * The ban or captcha page as the global landing pages give it, in its preview form (internalLandingPages.preview)
	 *
	 * @param   {Access}  access
	 * @param   {"ban"|"captcha"} page
	 * @returns {Promise<string>}
	 */
	preview: async (access, page) => {
		access.canAdmin();
		if (!Object.hasOwn(PAGES, page)) throw new errs.ItemNotFoundError(page);
		return await internalLandingPages.preview(access, { source: "global", type: page });
	},
};

/**
 * After a restore or merge of the CrowdSec row or files: without a restored row the current settings are read back
 * from the file NPMpro wrote (never replaced by the defaults), otherwise an older backup's crowdsec.conf is imported
 * into the row. Then the three files are written from the row, through the start gate of startCrowdsec. The restore
 * runs nginx -t and the reload afterwards (applyRestored); this runs inside its queue job, so it does not queue itself.
 *
 * @returns {Promise<void>}
 */
const reloadCrowdsecAfterRestore = async () => {
	// a restored older backup's hand-edited file is imported; the written file is read back only when there is none
	if (
		!(await hasStoredCrowdsec()) &&
		!(await hasHandEditedLegacyConf()) &&
		(await recoverCrowdsecFromWrittenFile())
	) {
		logger.info("CrowdSec: the settings of this instance were kept through the restore");
	} else {
		await importCrowdsecFile();
	}
	const cfg = await getCrowdsecConfig();
	// the TLS client files are in no backup, and a backup without secrets has no API key: restoring TLS auth onto an
	// instance without the files, or an AppSec URL without a key, keeps the bouncer off
	const { extraFiles } = await logFilesForCrowdsec(cfg.values);
	try {
		await applyCrowdsecFiles(cfg.values, undefined, {
			bouncerOff: startGate(cfg.values, logger).bouncerOff,
			extraFiles,
		});
	} finally {
		invalidate("logs");
	}
	await retireLegacyCrowdsecConf({ log: logger });
	void Promise.resolve()
		.then(() => hooks.onApplied())
		.catch((err) => logger.warn(`CrowdSec: the poll after the restore failed: ${err.message}`));
};

export { logCrowdsecBlock, reloadCrowdsecAfterRestore, setCrowdsecHooks, startCrowdsec };
export default internalCrowdsecSetting;
