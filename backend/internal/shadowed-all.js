import { storedAcmeServer } from "../lib/acme-server.js";
import { getCrowdsecConfig } from "../lib/crowdsec/store.js";
import { lockedByOf } from "../lib/environment-info.js";
import { getGeoipConfig, getMonitoringConfig } from "../lib/monitoring-config.js";
import { getOidcConfig } from "../lib/oidc-config.js";
import { getRuntimeConfig } from "../lib/runtime-config.js";
import { RUNTIME_GROUPS } from "../lib/runtime-rules.js";
import { acmeServerShadowed } from "../lib/shadowed-settings.js";
import { getEmailConfig, getNotificationsConfig } from "./mail-setting.js";
import { shadowedFor } from "./shadowed.js";

const byText = (a, b) => a.localeCompare(b);

/**
 * Every saved setting an environment variable hides, over all the settings groups: variable and key names only, never
 * a value. The instance CA is the one setting outside a settings row (its saved server).
 *
 * @returns {Promise<{env: string, group: string, key: string}[]>}  sorted by variable name, then group and key
 */
const shadowedEntries = async () => {
	const entries = [];
	const add = async (group, cfg, envOf) => {
		for (const key of await shadowedFor(group, cfg)) entries.push({ env: envOf(key), group, key });
	};
	for (const group of RUNTIME_GROUPS) {
		const cfg = await getRuntimeConfig(group);
		await add(group, cfg, (key) => cfg.locked_by?.[key]);
	}
	for (const [group, read] of [
		["oidc", getOidcConfig],
		["email", getEmailConfig],
		["notifications", getNotificationsConfig],
		["monitoring", getMonitoringConfig],
		["geoip", getGeoipConfig],
		["crowdsec", getCrowdsecConfig],
	]) {
		const cfg = await read();
		await add(group, cfg, (key) => lockedByOf(group, [key])[key]);
	}
	entries.push(...acmeServerShadowed({ saved: storedAcmeServer(), userEnv: process.env }));
	const seen = new Set();
	return entries
		.filter((entry) => entry.env !== undefined)
		.filter(({ env, group, key }) => !seen.has(`${env}/${group}/${key}`) && seen.add(`${env}/${group}/${key}`))
		.sort((a, b) => byText(a.env, b.env) || byText(a.group, b.group) || byText(a.key, b.key));
};

/**
 * The start-up line: variable names and group.key only
 *
 * @param   {{env: string, group: string, key: string}[]}  entries
 * @returns {string|null}  null when nothing is hidden
 */
const shadowedLine = (entries) =>
	entries.length === 0
		? null
		: `Saved settings hidden by environment variables (they apply again when the variable is removed): ${entries
				.map(({ env, group, key }) => `${env} (${group}.${key})`)
				.join(", ")}`;

/**
 * Writes the start-up line (level info) when a variable hides a saved setting; a failed check is only a warning
 *
 * @param   {{info: Function, warn: Function}}  log
 * @returns {Promise<boolean>}  whether the check ran (false: it failed and warned)
 */
const logShadowed = async (log) => {
	try {
		const line = shadowedLine(await shadowedEntries());
		if (line !== null) log.info(line);
		return true;
	} catch (err) {
		log.warn(`Could not check for saved settings hidden by environment variables: ${err.message}`);
		return false;
	}
};

let checkedOnce = false;

/**
 * The start-up line once per process: index.js retries a failed start every second, the line is not repeated then
 *
 * @param {{info: Function, warn: Function}}  log
 */
const logShadowedOnce = async (log) => {
	if (!checkedOnce) checkedOnce = await logShadowed(log);
};

export { logShadowed, logShadowedOnce, shadowedEntries, shadowedLine };
