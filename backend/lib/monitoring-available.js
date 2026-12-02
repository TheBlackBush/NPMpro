import { global as logger } from "../logger.js";
import { isCrowdsecConfigured, parseCrowdsecConf, readCrowdsecConf } from "./crowdsec/config.js";

/**
 * Whether the Monitoring page has anything to show: traffic statistics are on (effective value, env included) or
 * the CrowdSec bouncer is configured (the condition of the CrowdSec tab). A source that cannot be read counts as off.
 *
 * @param   {Object}    deps
 * @param   {Function}  deps.getConfig    () => Promise<{values: {traffic_enabled: boolean}}> (getMonitoringConfig)
 * @param   {Function}  [deps.readConf]   () => Promise<string>  bouncer config text
 * @param   {Object}    [deps.log]
 * @returns {() => Promise<boolean>}
 */
const createMonitoringAvailable =
	({ getConfig, readConf = readCrowdsecConf, log = logger }) =>
	async () => {
		try {
			if ((await getConfig()).values.traffic_enabled) return true;
		} catch (err) {
			log.error(`Could not read the monitoring settings: ${err.message}`);
		}
		try {
			return isCrowdsecConfigured(parseCrowdsecConf(await readConf()));
		} catch (err) {
			log.error(`Could not read the CrowdSec config: ${err.message}`);
			return false;
		}
	};

/**
 * Whether a live log source is available: true when one of the states from `getStates()` (the effective settings)
 * is available. A read that fails counts as no source, and the error is logged, so the sign-in is not blocked.
 *
 * @param   {Object}    deps
 * @param   {Function}  deps.getStates  () => Promise<Array<{id: string, available: boolean}>> (getSourceStates)
 * @param   {Object}    [deps.log]
 * @returns {() => Promise<boolean>}
 */
const createLiveLogAvailable =
	({ getStates, log = logger }) =>
	async () => {
		try {
			return (await getStates()).some((state) => state.available);
		} catch (err) {
			log.error(`Could not read the live log sources: ${err.message}`);
			return false;
		}
	};

/**
 * Sets `monitoring` on the user of GET /users/:id when it is the requesting user: false for non-admins, else the
 * result of `available()`. It also sets `live_log` the same way from `liveLogAvailable()`, which is false when not
 * given. Other users are returned unchanged.
 *
 * @param   {Object}    user              the loaded user row
 * @param   {number}    tokenUserId       id of the requesting user
 * @param   {Function}  available         createMonitoringAvailable() result
 * @param   {Function}  [liveLogAvailable] () => Promise<boolean>, true while a live log source is available
 * @returns {Promise<Object>}  the same user object
 */
const addMonitoringFlag = async (user, tokenUserId, available, liveLogAvailable = async () => false) => {
	if (user?.id !== tokenUserId) return user;
	const admin = Boolean(user.roles?.includes("admin"));
	user.monitoring = admin && (await available());
	user.live_log = admin && (await liveLogAvailable());
	return user;
};

export { addMonitoringFlag, createLiveLogAvailable, createMonitoringAvailable };
