import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { global as logger } from "../logger.js";
import settingModel from "../models/setting.js";
import { HOST_TYPES } from "./regenerate.js";

const runFile = promisify(execFileCallback);

/**
 * The first start of a new install stores JSON as the log format. The default of the rule stays classic, so every
 * other database (an update, an import, a restore, a database move) keeps classic. New means: the default settings do
 * not exist yet (setup.js creates them later in the same start) and there is no host. NGINX_LOG_FORMAT=classic is the
 * user's choice: a stored JSON would only be reported as hidden behind the variable.
 *
 * @returns {Promise<boolean>}  whether JSON was stored
 */
const storeNewInstallLogFormat = async () => {
	if (process.env.NGINX_LOG_FORMAT?.trim() === "classic") return false;
	if (await settingModel.query().whereIn("id", ["default-site", "logs"]).first()) return false;
	for (const [model] of HOST_TYPES) {
		if (await model.query().select("id").first()) return false;
	}
	await settingModel
		.query()
		.insert({ id: "logs", name: "Logs", description: "Logs", value: "logs", meta: { log_format: "json" } });
	logger.info("New install: the access and stream logs use the JSON format (Settings, Logs & monitoring)");
	return true;
};

/**
 * GoAccess keeps the log format it found at its start (goaccess-run.sh), so it is restarted after the first start of a
 * new install wrote the JSON includes. --system: dinitctl run by the PUID user would look for a user instance.
 *
 * @param   {Object}    [deps]
 * @param   {Object}    [deps.env]
 * @param   {Function}  [deps.execFile]  (command, args) => Promise
 * @param   {Object}    [deps.log]
 * @returns {Promise<void>}
 */
const restartGoaccess = async ({ env = process.env, execFile = runFile, log = logger } = {}) => {
	if (env.GOA !== "true") return;
	try {
		await execFile("dinitctl", ["--system", "restart", "goaccess"]);
	} catch (err) {
		log.warn(`Could not restart GoAccess, it reads the JSON log after the next container start: ${err.message}`);
	}
};

export { restartGoaccess, storeNewInstallLogFormat };
