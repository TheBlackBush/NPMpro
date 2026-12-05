import { acmeEnvSet } from "./acme-server.js";
import { isRestartRule, RUNTIME_RULES, userSetEnvNames } from "./runtime-rules.js";

/**
 * Saved settings an environment variable hides. Pure: it reads nothing and answers key and variable names only, never a
 * value. ACME_EMAIL is copied into its row, so it is never listed here.
 */

const isEmpty = (value) => value === undefined || value === null || value === "";

/**
 * The saved keys of one group an environment variable hides
 *
 * @param   {Object}    args
 * @param   {string}    args.group       the group (for the caller's own bookkeeping, not used to pick keys)
 * @param   {Object}    args.stored      the saved values of the group, by key
 * @param   {Object}    args.envValues   the values the variables give, by key, in the same form as `stored`
 * @param   {string[]}  args.locked      the keys a variable locks
 * @param   {string[]}  [args.secretKeys] the locked keys that hold a secret: they count when a value is saved
 * @returns {string[]}  sorted keys
 */
const shadowedOf = ({ stored, envValues, locked, secretKeys = [] }) => {
	const secrets = new Set(secretKeys);
	return [...new Set(locked ?? [])]
		.filter((key) => {
			const saved = stored?.[key];
			if (isEmpty(saved)) return false;
			if (secrets.has(key)) return true;
			return JSON.stringify(saved) !== JSON.stringify(envValues?.[key]);
		})
		.sort((a, b) => a.localeCompare(b));
};

const STARTUP_NAMES = new Set([
	"ACME_SERVER",
	...RUNTIME_RULES.filter(isRestartRule).map((rule) => rule.fileName ?? rule.env),
]);

/**
 * The NAME=value lines of the startup settings file (rootfs/usr/local/bin/startup-settings.sh reads the same format):
 * comments and unknown names are skipped, the last line of a name wins
 *
 * @param   {string}  text
 * @returns {Object}  { NAME: value }
 */
const parseStartupSettings = (text) => {
	const out = {};
	for (const line of String(text ?? "").split("\n")) {
		const at = line.indexOf("=");
		if (at < 1 || line.startsWith("#")) continue;
		const name = line.slice(0, at);
		if (STARTUP_NAMES.has(name)) out[name] = line.slice(at + 1);
	}
	return out;
};

/**
 * The startup settings saved in the file whose environment variable the user set, so the file value is not used
 *
 * @param   {Object}  args
 * @param   {Object}  args.fileValues  { NAME: value } from parseStartupSettings
 * @param   {Object}  args.userEnv     process.env or a test object
 * @returns {{env: string, group: string, key: string}[]}  sorted by variable name, then key
 */
const startupShadowed = ({ fileValues, userEnv }) => {
	const userSet = userEnvSet(userEnv ?? {});
	const out = [];
	for (const rule of RUNTIME_RULES.filter(isRestartRule)) {
		const name = rule.fileName ?? rule.env;
		if (fileValues?.[name] !== undefined && userSet.has(rule.env))
			out.push({ env: rule.env, group: rule.group, key: rule.key });
	}
	if (fileValues?.ACME_SERVER !== undefined && acmeEnvSet(userEnv ?? {}).has("ACME_SERVER"))
		out.push({ env: "ACME_SERVER", group: "acme", key: "server" });
	return out.sort((a, b) => a.env.localeCompare(b.env) || a.key.localeCompare(b.key));
};

const userEnvSet = (env) => userSetEnvNames(env);

export { parseStartupSettings, shadowedOf, startupShadowed };
