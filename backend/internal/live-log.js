import Access from "../lib/access.js";
import { bearerOf } from "../lib/api-token.js";
import errs from "../lib/error.js";
import { COOKIE } from "../lib/express/jwt-decode.js";
import { backendRing } from "../lib/logs/backend-ring.js";
import { createBackendSource, withBackendSource } from "../lib/logs/backend-source.js";
import { createLineFilter, isHiddenLine, lineClasses } from "../lib/logs/filter.js";
import { readHistory } from "../lib/logs/history.js";
import { closeAtOnce, createLogHub } from "../lib/logs/hub.js";
import { fieldsOf } from "../lib/logs/parse-live.js";
import { parseLiveLogQuery } from "../lib/logs/query.js";
import { redactLine } from "../lib/logs/redact.js";
import { RING_SIZE } from "../lib/logs/ring.js";
import { BACKEND_STATE, LOG_FILES, sourceStates } from "../lib/logs/sources.js";
import { createTailerPool } from "../lib/logs/tailer.js";
import { getMonitoringConfig } from "../lib/monitoring-config.js";
import { hiddenClasses } from "../lib/monitoring-rules.js";
import { getRuntimeConfig } from "../lib/runtime-config.js";
import { global as logger } from "../logger.js";
import deadHostModel from "../models/dead_host.js";
import proxyHostModel from "../models/proxy_host.js";
import redirectionHostModel from "../models/redirection_host.js";

const HOST_MODELS = {
	proxy: proxyHostModel,
	redirection: redirectionHostModel,
	dead: deadHostModel,
};

/**
 * The credential a request carries, from the same places the API's decoder reads: an API token bearer, which
 * acts alone, or the signed session cookie.
 *
 * @param   {import("express").Request}  req
 * @returns {{cookie?: string, bearer?: string}}
 */
const credentialOf = (req) => {
	const bearer = bearerOf(req.get("authorization"));
	if (bearer !== null) {
		return { bearer };
	}
	const cookie = req.signedCookies?.[COOKIE];
	return cookie ? { cookie } : {};
};

const EXPIRED = /^(?:API t|T)oken has expired$/u;
const HOST_KEY = /^(?<type>proxy|redirection|dead)-(?<id>\d+)$/u;

/** @returns {Promise<string[]>} the domain names of `proxy-3`, `redirection-1` or `dead-2` (none for the others) */
const findHostNames = async (host) => {
	const { type, id } = HOST_KEY.exec(host ?? "")?.groups ?? {};
	if (!type) {
		return [];
	}
	const row = await HOST_MODELS[type].query().where("id", Number(id)).first();
	return row?.domain_names ?? [];
};

const pickHistory = (count, isBackend, fromRing, fromFile) => {
	if (count === 0) {
		return null;
	}
	return isBackend ? fromRing : fromFile;
};

const newAccess = ({ cookie, bearer }) =>
	bearer === undefined ? new Access(cookie ?? null) : new Access(null, { apiToken: bearer });

let shared = null;
// set when the backend stops: a stream still opening then is closed at once and no new pool or hub is made
let stopped = false;

const STOPPED_HUB = {
	open: ({ res }) => {
		if (!res.destroyed) {
			closeAtOnce(res, "shutdown", true);
		}
	},
	count: () => 0,
	closeAll: () => {},
};

// The tests set NPMPRO_TEST_LOG_LIMITS (JSON of hub limits, for example a short re-check) together with their
// temporary root, which the image never sets.
const testLimits = () => {
	const text = process.env.NPMPRO_TEST_ROOT ? process.env.NPMPRO_TEST_LOG_LIMITS : undefined;
	return text ? JSON.parse(text) : undefined;
};

/** The one pool and hub of the process, created on first use; after `stopLiveLog` a hub that only closes. */
const sharedHub = () => {
	if (stopped) {
		return STOPPED_HUB;
	}
	if (shared === null) {
		const pool = createTailerPool({ files: LOG_FILES, log: logger });
		const sources = withBackendSource(pool, createBackendSource(backendRing));
		shared = { pool, hub: createLogHub({ pool: sources, log: logger, limits: testLimits() }) };
	}
	return shared.hub;
};

/**
 * Ends every stream with `closed shutdown` (the browser reconnects), stops the pool's timers and forgets the shared
 * pool and hub; safe when nothing was ever opened. The backend calls it first when it stops: a stream that is still
 * opening then is closed with `shutdown` too, and no new pool or hub is made.
 */
const stopLiveLog = () => {
	stopped = true;
	if (shared === null) {
		return;
	}
	const { hub, pool } = shared;
	shared = null;
	hub.closeAll("shutdown");
	pool.stopAll();
};

/** For tests: stops like the backend does, then allows a new pool and hub again. */
const resetLiveLog = () => {
	stopLiveLog();
	stopped = false;
};

/**
 * @param   {object}    [deps]  every dependency can be replaced in tests
 * @returns {{getSources: Function, openStream: Function}}
 */
const createLiveLog = ({
	getMonitoring = getMonitoringConfig,
	getRuntime = getRuntimeConfig,
	getHub = sharedHub,
	readLines = readHistory,
	hostNamesOf = findHostNames,
	createAccess = newAccess,
	files = LOG_FILES,
} = {}) => {
	// the effective values (env locks applied) the nginx config renders from
	const readState = async () => {
		const [monitoring, logs] = await Promise.all([getMonitoring(), getRuntime("logs")]);
		const states = sourceStates({
			writeLogFiles: logs.values.write_log_files === true,
			tlsHandshakeLog: logs.values.tls_handshake_log === true,
			trafficEnabled: monitoring.values.traffic_enabled === true,
		});
		return {
			states,
			historyMax: monitoring.values.live_log_history,
			hide: hiddenClasses(monitoring.values),
		};
	};

	/** Is the credential still an admin session or token: ok, or the reason it ended. */
	const checkCredential = async (credential) => {
		try {
			const access = createAccess(credential);
			await access.load();
			return access.isAdmin ? { ok: true } : { ok: false, reason: "revoked" };
		} catch (err) {
			if (EXPIRED.test(err.message) && (err instanceof errs.PermissionError || err instanceof errs.AuthError)) {
				return { ok: false, reason: "session" };
			}
			if (err instanceof errs.PermissionError || err instanceof errs.AuthError) {
				return { ok: false, reason: "revoked" };
			}
			throw err;
		}
	};

	return {
		/**
		 * @param   {object}  access
		 * @returns {Promise<{sources: Array<{id: string, available: boolean, reason?: string}>, history: number,
		 *   hidden: {classes: string[]}}>}
		 */
		async getSources(access) {
			access.canAdmin();
			const { states, historyMax, hide } = await readState();
			return { sources: [...states, BACKEND_STATE], history: historyMax, hidden: { classes: hide } };
		},

		/**
		 * Opens the event stream on `res`. Throws before writing when the access, the query or a read fails.
		 *
		 * @param   {object}  access
		 * @param   {{req: object, res: object, query: object}}  request
		 * @returns {Promise<void>}
		 */
		async openStream(access, { req, res, query }) {
			access.canAdmin();
			const { states, historyMax, hide } = await readState();
			const params = parseLiveLogQuery(query, { historyMax });
			// a changed setting reaches an open stream with its next re-check; hide_local=0 shows every line whatever
			// the settings say
			let hidden = params.hideLocal ? hide : [];
			const { source } = params;
			const hostNames = ["error", "tls"].includes(source) && params.host ? await hostNamesOf(params.host) : [];
			const unavailable = states.find((state) => state.id === source)?.reason;
			const credential = credentialOf(req);

			const isBackend = source === "backend";
			// a backend line was scrubbed when it was kept, so it is shown as it is
			// classes only while something is hidden; the hub and the history call transform and filter one after the
			// other in one step, so the value is the current one
			const transform = (raw, bytes) => {
				if (isBackend) {
					return { raw };
				}
				const line = redactLine(source, raw, { redact: params.redact });
				const fields = fieldsOf(source, line);
				const classes = hidden.length > 0 ? lineClasses(source, raw, fields, bytes) : [];
				return { raw: line, fields, classes };
			};
			// the hub and the history filter the transformed line: a hidden value never matches
			const matches = createLineFilter({ ...params, hostNames });
			const filter = (line) => !isHiddenLine(line.classes ?? [], hidden) && matches(line);
			const expiry = access.token.getExpiry?.();

			// the kept backend lines up to `end.seq` (what the hub took when it subscribed): the last ones that pass the
			// filter
			const ringHistory = (end) => {
				const kept = [];
				for (const entry of backendRing.ring().last(RING_SIZE)) {
					const line = transform(entry.raw);
					if (entry.seq <= end.seq && filter(line)) {
						kept.push(line);
					}
				}
				return kept.slice(-params.history);
			};
			// each line read is transformed once; the kept ones are sent as they were filtered
			const fileHistory = async (end) => {
				const kept = new Map();
				const lines = await readLines(files[source], {
					count: params.history,
					accept: (raw) => {
						const line = transform(raw);
						if (!filter(line)) {
							return false;
						}
						kept.set(raw, line);
						return true;
					},
					end,
				});
				return lines.map((raw) => kept.get(raw) ?? transform(raw));
			};

			const historyReader = pickHistory(params.history, isBackend, ringHistory, fileHistory);

			getHub().open({
				res,
				userId: access.token.getUserId(),
				source,
				filter,
				transform,
				history: historyReader,
				lastEventId: req.get("last-event-id") || undefined,
				expiresAt: expiry === undefined ? undefined : expiry * 1000,
				...(unavailable === undefined ? {} : { off: unavailable }),
				recheck: async () => {
					const verdict = await checkCredential(credential);
					if (!verdict.ok) {
						return verdict;
					}
					const state = await readState();
					hidden = params.hideLocal ? state.hide : [];
					const now = state.states.find((entry) => entry.id === source)?.reason;
					return now === undefined ? { ok: true } : { ok: true, off: now };
				},
			});
		},
	};
};

const internalLiveLog = createLiveLog();

export { createLiveLog, credentialOf, resetLiveLog, sharedHub, stopLiveLog };
export default internalLiveLog;
