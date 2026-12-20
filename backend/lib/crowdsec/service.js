import { global as logger } from "../../logger.js";
import { isCrowdsecConfigured, parseCrowdsecConf, readCrowdsecConf } from "./config.js";
import { fetchDecisions, summariseDecisions } from "./decisions.js";
import { crowdsecKeyState } from "./key-state.js";

const POLL_MS = 60000;
// how long CrowdSec stays unreachable before the state goes bad
const UNREACHABLE_MS = 5 * 60 * 1000;
// first seen time for the decisions of the first poll: they existed before, so they never count as added
const SEEDED = 0;

const text = (v) => (typeof v === "string" ? v : String(v ?? ""));

/** Every newest item with all fields, also when the LAPI left one out (the schema requires them). */
const withCompleteNewest = (summary) => ({
	...summary,
	newest: summary.newest.map((d) => ({
		id: Number.isFinite(d.id) ? d.id : 0,
		value: text(d.value),
		scope: text(d.scope),
		scenario: text(d.scenario),
		origin: text(d.origin),
		type: text(d.type),
		duration: text(d.duration),
		seconds_left: d.seconds_left,
		country: d.country ?? null,
	})),
});

const emptySummary = () => summariseDecisions([], 0, null, new Map());

const defaultTimers = {
	setInterval: (fn, ms) => setInterval(fn, ms),
	clearInterval: (t) => clearInterval(t),
};

/**
 * Polls the active CrowdSec decisions every 60 s while the bouncer config is enabled and has credentials. Keeps the
 * last summary (also after a failed poll, with the error) and when each decision id was first seen: the first poll
 * after start (or after the config was off) seeds all ids so they do not count as added.
 *
 * @param   {Object}    [deps]
 * @param   {Function}  [deps.readConf]   () => Promise<string>  bouncer config text ("" when missing)
 * @param   {Function}  [deps.fetch]      (conf) => Promise<object[]>
 * @param   {Function}  [deps.geoLookup]  (ip) => country code | null
 * @param   {Function}  [deps.now]
 * @param   {Object}    [deps.timers]
 * @param   {Object}    [deps.keyState]   the refused-key state: a 401 or 403 sets its LAPI part, a good answer clears it
 *                                        (and rechecks a set AppSec part); every poll writes its flag file again
 * @param   {Function}  [deps.onState]    ({ state: "bad" | "ok" | "off", error?, secrets? }) after a poll: bad once
 *                                        CrowdSec has been unreachable for 5 minutes in a row, ok when reachable, off
 *                                        when not configured; returning false means not written, told again next poll
 * @returns {Object}
 */
const createCrowdsecService = ({
	readConf = readCrowdsecConf,
	fetch = (conf) => fetchDecisions(conf),
	geoLookup = () => null,
	now = Date.now,
	timers = defaultTimers,
	log = logger,
	onState = null,
	keyState = crowdsecKeyState,
} = {}) => {
	const firstSeen = new Map();
	let seeded = false;
	let polling = null;
	let timer = null;
	let loggedError = null;
	let unreachableSince = null;
	// the last ok or off told, so a quiet minute does not write the state again
	let told = null;
	let state = { configured: false, reachable: false, error: null, fetched_at: null, ...emptySummary() };

	const reset = (fields) => {
		firstSeen.clear();
		seeded = false;
		state = { reachable: false, error: null, fetched_at: null, ...emptySummary(), ...fields };
	};

	const remember = (list) => {
		const time = now();
		const ids = new Set();
		for (const d of list) {
			if (d && typeof d === "object" && d.id !== undefined) ids.add(d.id);
		}
		for (const id of firstSeen.keys()) {
			if (!ids.has(id)) firstSeen.delete(id);
		}
		for (const id of ids) {
			if (!firstSeen.has(id)) firstSeen.set(id, seeded ? time : SEEDED);
		}
		seeded = true;
	};

	// the state callback never breaks a poll
	const tell = async (change) => {
		if (!onState) return;
		const quiet = change.state !== "bad";
		if (quiet && told === change.state) return;
		try {
			// told only after the write worked: a failed or skipped ok or off is tried again at the next poll
			if ((await onState(change)) === false) return;
			told = quiet ? change.state : null;
		} catch (err) {
			log.warn(`CrowdSec state: ${err?.message ?? err}`);
		}
	};

	const pollOnce = async () => {
		let conf;
		try {
			conf = parseCrowdsecConf(await readConf());
		} catch (err) {
			reset({ configured: false, error: `Could not read the CrowdSec config: ${err.message}` });
			unreachableSince = null;
			await tell({ state: "off" });
			return;
		}
		if (!isCrowdsecConfigured(conf)) {
			reset({ configured: false });
			unreachableSince = null;
			keyState.clear();
			keyState.sync();
			await tell({ state: "off" });
			return;
		}
		try {
			const list = await fetch(conf);
			remember(list);
			const time = now();
			state = {
				configured: true,
				reachable: true,
				error: null,
				fetched_at: new Date(time).toISOString(),
				...withCompleteNewest(summariseDecisions(list, time, geoLookup, firstSeen)),
			};
			loggedError = null;
			unreachableSince = null;
			keyState.lapi(false);
			keyState.sync();
			// the LAPI takes the key: an AppSec 401 seen earlier is checked again, so a key fixed at runtime clears it
			if (keyState.view().appsec) {
				try {
					await keyState.recheck();
				} catch (err) {
					log.warn(`CrowdSec: the AppSec key check failed: ${err?.message ?? err}`);
				}
			}
			await tell({ state: "ok" });
		} catch (err) {
			const error = err?.message || String(err);
			// keep the last list, so the page still shows it with its fetched_at
			state = { ...state, configured: true, reachable: false, error };
			if (error !== loggedError) log.warn(`CrowdSec decisions: ${error}`);
			loggedError = error;
			// with a TLS client certificate the LAPI refused the certificate, which says nothing about AppSec's key
			if (err?.status === 401 || err?.status === 403) keyState.lapi(true, err.status, { byKey: !conf.useTls });
			keyState.sync();
			unreachableSince ??= now();
			if (now() - unreachableSince >= UNREACHABLE_MS)
				await tell({ state: "bad", error, secrets: [conf.apiKey].filter(Boolean) });
		}
	};

	/** One poll; a poll still running is shared instead of starting a second one. */
	const poll = () => {
		polling ??= pollOnce()
			.catch((err) => log.error(`CrowdSec decisions: ${err.message}`))
			.finally(() => {
				polling = null;
			});
		return polling;
	};

	return {
		start: () => {
			if (timer) return;
			const run = () => {
				poll().catch((err) => log.error(`CrowdSec decisions: ${err?.message ?? err}`));
			};
			timer = timers.setInterval(run, POLL_MS);
			timer?.unref?.();
			run();
		},
		stop: () => {
			if (timer) timers.clearInterval(timer);
			timer = null;
		},
		poll,
		/** The last result: { configured, reachable, error, fetched_at, total, added_24h, by_*, newest, countries } */
		result: () => state,
	};
};

export { createCrowdsecService };
