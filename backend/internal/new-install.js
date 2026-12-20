import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { global as logger } from "../logger.js";
import settingModel from "../models/setting.js";
import userModel from "../models/user.js";

const runFile = promisify(execFileCallback);

/**
 * The first start of a new install stores JSON as the log format. The default of the rule stays classic, so every
 * other database (an update, an import, a restore, a database move) keeps classic. New means: no default-site or logs
 * setting exists yet (setup.js creates them later in the same start) and there is no user. NGINX_LOG_FORMAT=classic is the
 * user's choice: a stored JSON would only be reported as hidden behind the variable.
 *
 * @returns {Promise<boolean>}  whether JSON was stored
 */
const storeNewInstallLogFormat = async () => {
	if (process.env.NGINX_LOG_FORMAT?.trim() === "classic") return false;
	if (await settingModel.query().whereIn("id", ["default-site", "logs"]).first()) return false;
	if (await userModel.query().select("id").first()) return false;
	await settingModel
		.query()
		.insert({ id: "logs", name: "Logs", description: "Logs", value: "logs", meta: { log_format: "json" } });
	logger.info("New install: the access and stream logs use the JSON format (Settings, Logs & monitoring)");
	return true;
};

/**
 * GoAccess keeps the log format it found at its start (goaccess-run.sh), so startup.js restarts it when applying the
 * settings changed the format. --system: dinitctl run by the PUID user would look for a user instance. --no-wait:
 * GoAccess may not stop on its signal, dinit then kills it after 10 seconds, and the start must not wait for it.
 * The timeout is for a control socket that does not answer. Only with GOA=true; a failure is logged, never thrown.
 *
 * @param   {Object}    [deps]
 * @param   {Object}    [deps.env]
 * @param   {Function}  [deps.execFile]  (command, args, options) => Promise
 * @param   {Object}    [deps.log]
 * @returns {Promise<void>}
 */
const restartGoaccess = async ({ env = process.env, execFile = runFile, log = logger } = {}) => {
	if (env.GOA !== "true") return;
	try {
		await execFile("dinitctl", ["--system", "--no-wait", "restart", "goaccess"], { timeout: 5000 });
	} catch (err) {
		log.warn(
			`Could not restart GoAccess, it reads the new log format after the next container start: ${err.message}`,
		);
	}
};

export { restartGoaccess, storeNewInstallLogFormat };
