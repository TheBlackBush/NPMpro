import { getCrowdsecConfig } from "../lib/crowdsec/store.js";
import { environmentInfo, settingLocksOf } from "../lib/environment-info.js";
import { getGeoipConfig, getMonitoringConfig } from "../lib/monitoring-config.js";
import { getOidcConfig } from "../lib/oidc-config.js";
import { getRuntimeConfig } from "../lib/runtime-config.js";
import { RUNTIME_GROUPS } from "../lib/runtime-rules.js";
import { forReaderEnvironment } from "../lib/token-filter.js";
import { lockedKeys as acmeLockedKeys } from "./acme-account.js";
import { getEmailConfig, getNotificationsConfig } from "./mail-setting.js";
import { shadowedEntries } from "./shadowed-all.js";

const internalEnvironment = {
	/**
	 * Startup environment variables (secret values are never included) and the settings locked by env (runtime
	 * settings, OIDC, monitoring and GeoIP)
	 *
	 * @param   {Access}  access
	 * @returns {Promise<Object>}
	 */
	get: async (access) => {
		access.canAdmin();
		const locked = [];
		for (const group of RUNTIME_GROUPS) {
			const { locked: keys, locked_by: lockedBy, locked_reason: lockedReason } = await getRuntimeConfig(group);
			for (const key of keys) {
				locked.push({ group, key, env: lockedBy?.[key], reason: lockedReason?.[key] ?? null });
			}
		}
		locked.push(
			...settingLocksOf({
				oidc: (await getOidcConfig()).locked,
				email: (await getEmailConfig()).locked,
				notifications: (await getNotificationsConfig()).locked,
				acme: acmeLockedKeys(),
				monitoring: (await getMonitoringConfig()).locked,
				geoip: (await getGeoipConfig()).locked,
				crowdsec: (await getCrowdsecConfig()).locked,
			}),
		);
		return forReaderEnvironment(access, environmentInfo(process.env, locked, await shadowedEntries()));
	},
};

export default internalEnvironment;
