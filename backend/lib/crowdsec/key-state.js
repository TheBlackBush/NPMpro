import { global as logger } from "../../logger.js";

// Whether CrowdSec refuses the bouncer's API key. The decisions poll feeds the LAPI part, the AppSec check the AppSec
// part. A refused key fails open (no bans, no AppSec check), so it is logged once when it starts and once when it
// ends, and shown in the CrowdSec status and the monitoring summary. The key itself is never in a line.

/**
 * @param   {Object}   [deps]
 * @param   {Object}   [deps.log]
 * @param   {Function} [deps.now]  () => milliseconds
 * @returns {{ lapi: Function, appsec: Function, clear: Function, view: Function }}
 */
const createKeyState = ({ log = logger, now = Date.now } = {}) => {
	const parts = { lapi: { on: false, code: null }, appsec: { on: false, code: null } };
	let since = null;
	let status = null;

	const anyOn = () => parts.lapi.on || parts.appsec.on;

	const set = (name, refused, code) => {
		const was = anyOn();
		parts[name] = { on: refused, code: refused ? (code ?? null) : null };
		if (refused) status = code ?? null;
		const is = anyOn();
		if (!was && is) {
			since = new Date(now()).toISOString();
			log.warn(
				`CrowdSec refused the API key (HTTP ${code ?? "unknown"}): requests pass without bans and without the AppSec check until the key is fixed in Settings, CrowdSec (API key) or CROWDSEC_API_KEY`,
			);
		} else if (was && !is) {
			since = null;
			status = null;
			log.info("CrowdSec accepts the API key again");
		} else if (is && !refused) {
			status = (parts.lapi.on ? parts.lapi : parts.appsec).code;
		}
	};

	return {
		lapi: (refused, code) => set("lapi", Boolean(refused), code),
		appsec: (refused, code) => set("appsec", Boolean(refused), code),
		clear: () => {
			set("lapi", false);
			set("appsec", false);
		},
		view: () => ({ lapi: parts.lapi.on, appsec: parts.appsec.on, since, status }),
	};
};

const crowdsecKeyState = createKeyState();

export { createKeyState, crowdsecKeyState };
