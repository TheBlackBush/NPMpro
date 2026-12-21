import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { global as logger } from "../../logger.js";
import { rooted } from "../paths.js";

// Whether CrowdSec refuses the bouncer's API key. The decisions poll and the connection test feed the LAPI part, the
// AppSec check the AppSec part. AppSec answers 401 both to a refused key and when it could not check the key with its
// LAPI (slow, down, an error answer), so only the LAPI refusing the same key confirms a refusal. While it is confirmed
// the flag file below exists, and an AppSec 401 lets the request pass (patches/lua-cs-bouncer-appsec-key-refused.patch);
// any other AppSec 401 follows the failure action. Each part is logged once when it starts and once when it ends, and
// shown in the CrowdSec status (the LAPI part also in the monitoring summary). The key itself is never in a line.

// read by the bouncer in the nginx workers (a few seconds cache); /run/npmpro is new at every container start
const FLAG_FILE = "/run/npmpro/crowdsec-key-refused";

/**
 * The flag writer: the file exists while the refusal is confirmed. Never throws: a failed write is logged, the next
 * poll writes it again.
 *
 * @param   {string}  file
 * @param   {Object}  [log]
 * @returns {(confirmed: boolean) => void}
 */
const createFlagFile =
	(file, log = logger) =>
	(confirmed) => {
		try {
			if (!confirmed) {
				rmSync(file, { force: true });
				return;
			}
			if (existsSync(file)) return;
			mkdirSync(path.dirname(file), { recursive: true });
			writeFileSync(file, "the LAPI refuses the bouncer's API key\n", { mode: 0o644 });
		} catch (err) {
			log.warn(`CrowdSec: the refused-key flag could not be written: ${err.message}`);
		}
	};

/**
 * @param   {Object}   [deps]
 * @param   {Object}   [deps.log]
 * @param   {Function} [deps.now]   () => milliseconds
 * @param   {Function} [deps.flag]  (confirmed) => void, the flag file by default
 * @returns {{ lapi: Function, appsec: Function, clear: Function, sync: Function, view: Function, onRecheck: Function,
 *          recheck: Function }}
 */
const createKeyState = ({ log = logger, now = Date.now, flag } = {}) => {
	const writeFlag = flag ?? createFlagFile(rooted(FLAG_FILE), log);
	let lapi = { on: false, code: null, byKey: true };
	let appsec = false;
	let since = null;
	let recheckAppsec = async () => {};

	const confirmed = () => lapi.on && lapi.byKey;

	/**
	 * @param {boolean} refused
	 * @param {number}  [code]
	 * @param {{ byKey?: boolean }} [options]  byKey false: the LAPI refused a TLS client certificate, not the key
	 */
	const setLapi = (refused, code, { byKey = true } = {}) => {
		const was = lapi.on;
		const wasConfirmed = confirmed();
		lapi = refused ? { on: true, code: code ?? null, byKey } : { on: false, code: null, byKey: true };
		if (!was && refused) {
			since = new Date(now()).toISOString();
			log.warn(
				`CrowdSec refused the API key (HTTP ${code ?? "unknown"}): requests pass without bans and without the AppSec check until the key is fixed in Settings, CrowdSec (API key) or CROWDSEC_API_KEY`,
			);
		} else if (was && !refused) {
			since = null;
			log.info("CrowdSec accepts the API key again");
		}
		if (wasConfirmed !== confirmed()) writeFlag(confirmed());
	};

	const setAppsec = (refused) => {
		if (!appsec && refused) {
			log.warn(
				"CrowdSec AppSec answered HTTP 401: it refuses the API key or could not check it with its LAPI. Requests skip the AppSec check only while the LAPI refuses the key too, otherwise the AppSec failure action applies",
			);
		} else if (appsec && !refused) {
			log.info("CrowdSec AppSec accepts the API key again");
		}
		appsec = refused;
	};

	return {
		lapi: (refused, code, options) => setLapi(Boolean(refused), code, options),
		appsec: (refused) => setAppsec(Boolean(refused)),
		clear: () => {
			setLapi(false);
			setAppsec(false);
		},
		/** Writes the flag from the current state, also when it did not change (a restart, a removed file) */
		sync: () => writeFlag(confirmed()),
		view: () => ({ lapi: lapi.on, appsec, confirmed: confirmed(), since, status: lapi.code }),
		/** @param {Function} fn  checks AppSec again with the saved settings and feeds the AppSec part */
		onRecheck: (fn) => {
			recheckAppsec = fn;
		},
		recheck: async () => await recheckAppsec(),
	};
};

const crowdsecKeyState = createKeyState();

export { createFlagFile, createKeyState, crowdsecKeyState, FLAG_FILE };
