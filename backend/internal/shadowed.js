import { SETTING_LOCK_REASONS } from "../lib/runtime-rules.js";
import { shadowedOf } from "../lib/shadowed-settings.js";
import settingModel from "../models/setting.js";

// the saved keys that hold a secret: they count as hidden whenever one is saved (their value is never compared)
const SECRET_KEYS_OF = {
	oidc: ["client_secret"],
	email: ["password"],
	geoip: ["license_key"],
	crowdsec: ["api_key", "captcha_secret_key"],
};

/**
 * The saved keys of one settings group an environment variable hides: names only, never a value
 *
 * @param   {string}  group  the settings row id (a runtime group, oidc, email, notifications, monitoring, geoip, crowdsec)
 * @param   {{values: Object, locked: string[], locked_reason?: Object}}  cfg  the effective config of the group
 * @returns {Promise<string[]>}  sorted keys
 */
const shadowedFor = async (group, cfg) => {
	const stored = (await settingModel.query().where("id", group).first())?.meta ?? {};
	// a lock the settings themselves cause (GoAccess report from the UI) is not an environment variable
	const locked = (cfg.locked ?? []).filter((key) => !SETTING_LOCK_REASONS.includes(cfg.locked_reason?.[key]));
	return shadowedOf({ stored, envValues: cfg.values, locked, secretKeys: SECRET_KEYS_OF[group] });
};

export { shadowedFor };
