import { RING_SIZE } from "./ring.js";
import { sseComment, sseEvent, sseRetry } from "./sse.js";

const HEADERS = {
	"Content-Type": "text/event-stream; charset=utf-8",
	"Cache-Control": "no-store",
	"X-Accel-Buffering": "no",
	Connection: "keep-alive",
};

const DEFAULT_LIMITS = {
	perUser: 5,
	total: 20,
	tickCap: 500,
	drainMs: 10000,
	heartbeatMs: 15000,
	recheckMs: 60000,
	lifetimeMs: 3600000,
};

const MAX_TIMEOUT = 2147483647;

/** The opening bytes of every stream: headers, the retry time and the `open` comment. */
const openResponse = (res) => {
	res.writeHead(200, HEADERS);
	res.write(sseRetry(3000));
	res.write(sseComment("open"));
};

/** Answers a stream that cannot start with its opening bytes, `closed` and the end. */
const closeAtOnce = (res, reason, reconnect) => {
	openResponse(res);
	res.write(sseEvent("closed", { reason, reconnect }));
	res.end();
};

/**
 * The subscribers of the live log streams: framing, history or resume, the per-tick cap, backpressure, the
 * heartbeat, the session re-check and the limits. Each stream is one `res`; a closed request frees its slot, drops
 * its timers and its pool subscription, and nothing is written after it.
 *
 * `spec` of `open`:
 * - `res`, `userId`, `source` (the pool's source name)
 * - `transform(raw)`: `{ raw, fields? }` (redaction and parsing), called once per ring entry
 * - `filter(line)`: does a transformed line `{ raw, fields? }` belong to this stream
 * - `history`: `null`, or a function called with the reader's `{ inode, offset }` (or null) once the pool
 *   subscription resolved; it returns the already transformed and filtered lines `{ raw, fields? }`, oldest first
 *   (not called with a `lastEventId`)
 * - `lastEventId`: the browser's resume id; unknown, too old, malformed or from another epoch gives `gap`
 * - `off`: the reason (`files-off`, `tls-off`, `access-off`) when the source is not written at open: the stream writes
 *   `state off` and waits (no subscription, no history, no `live`), and the first re-check that reports the source
 *   available starts it like a new stream (`state live`, the history, `live`)
 * - `expiresAt`: ms timestamp where the credential ends (`closed session`)
 * - `recheck()`: `{ ok: true, off? }` or `{ ok: false, reason: "revoked" | "session" }`, asked every `recheckMs`
 *
 * Lines the pool delivers while the subscription or the history is still pending are queued and written after
 * `live`, once each. Right after the subscription resolves the hub takes the reader's current file position and
 * the ring's last seq with no await in between: `history` receives that position (read backwards from it), and
 * only lines above that seq are queued, so history and live lines never overlap or leave a hole.
 *
 * @param   {object}   options
 * @param   {object}   options.pool  `createTailerPool` result
 * @param   {object}   [options.timers]  setInterval, clearInterval, setTimeout, clearTimeout
 * @param   {Function} [options.now]
 * @param   {object}   [options.limits]
 * @param   {{warn: Function}} [options.log]
 * @returns {{open: Function, count: Function, closeAll: Function}}
 */
export const createLogHub = ({
	pool,
	timers = globalThis,
	now = Date.now,
	limits = DEFAULT_LIMITS,
	log = { warn: () => {} },
}) => {
	const cfg = { ...DEFAULT_LIMITS, ...limits };
	const streams = new Set();
	const perUser = new Map();

	const release = (stream) => {
		if (!streams.delete(stream)) {
			return;
		}
		const left = (perUser.get(stream.userId) ?? 1) - 1;
		if (left <= 0) {
			perUser.delete(stream.userId);
		} else {
			perUser.set(stream.userId, left);
		}
	};

	const cleanup = (stream) => {
		if (stream.closed) {
			return;
		}
		stream.closed = true;
		for (const handle of stream.intervals) {
			timers.clearInterval(handle);
		}
		for (const handle of stream.timeouts) {
			timers.clearTimeout(handle);
		}
		stream.intervals.clear();
		stream.timeouts.clear();
		stream.slow = null;
		stream.res.removeListener("close", stream.onClose);
		stream.res.removeListener("drain", stream.onDrain);
		stream.queue.length = 0;
		stream.unsubscribe?.();
		stream.unsubscribe = null;
		release(stream);
	};

	const write = (stream, chunk) => {
		if (stream.closed) {
			return;
		}
		let ok;
		try {
			ok = stream.res.write(chunk);
		} catch (err) {
			// A broken socket: nothing more can be written, so only free what the stream holds.
			log.warn(`Live log write failed for ${stream.source}: ${err?.message ?? err}`);
			cleanup(stream);
			return;
		}
		if (ok === false && !stream.blocked) {
			stream.blocked = true;
			stream.slow = timers.setTimeout(() => close(stream, "slow", true), cfg.drainMs);
			stream.timeouts.add(stream.slow);
		}
	};

	const close = (stream, reason, reconnect) => {
		if (stream.closed) {
			return;
		}
		try {
			stream.res.write(sseEvent("closed", { reason, reconnect }));
			stream.res.end();
		} catch (err) {
			log.warn(`Live log stream close failed for ${stream.source}: ${err?.message ?? err}`);
		} finally {
			cleanup(stream);
		}
	};

	const fail = (stream, err, reconnect = false) => {
		if (stream.closed) {
			return;
		}
		log.warn(`Live log stream failed for ${stream.source}: ${err?.message ?? err}`);
		close(stream, "error", reconnect);
	};

	const writeState = (stream, state, reason) => {
		if (stream.shown === state && stream.reason === reason) {
			return;
		}
		stream.shown = state;
		stream.reason = reason;
		write(stream, sseEvent("state", reason === undefined ? { state } : { state, reason }));
	};

	const lineData = ({ raw, fields }, history) => {
		const data = fields === undefined ? { raw } : { raw, fields };
		return history ? { ...data, history: true } : data;
	};

	// each entry is transformed once; the filter sees what would be written
	const writeLines = (stream, entries) => {
		const matched = [];
		for (const entry of entries) {
			const line = stream.transform(entry.raw);
			if (stream.filter(line)) {
				matched.push({ line, id: entry.id });
			}
		}
		if (stream.blocked) {
			stream.skipped += matched.length;
			return;
		}
		const shown = matched.slice(0, cfg.tickCap);
		for (const { line, id } of shown) {
			write(stream, sseEvent("line", lineData(line, false), id));
		}
		if (matched.length > shown.length) {
			write(stream, sseEvent("skipped", { count: matched.length - shown.length }));
		}
	};

	const handle = (stream, event) => {
		if (event.type === "lines") {
			const entries = event.entries.filter((entry) => entry.seq > stream.floor);
			if (entries.length > 0) {
				writeLines(stream, entries);
			}
			return;
		}
		stream.poolState = event.state;
		if (stream.shown !== "off") {
			writeState(stream, event.state);
		}
	};

	/** Events wait here while the subscription or the history is pending; lines beyond the ring size are dropped and counted. */
	const queueEvent = (stream, event) => {
		if (event.type !== "lines") {
			stream.queue.push(event);
			return;
		}
		const room = Math.max(0, RING_SIZE - stream.queuedLines);
		const kept = event.entries.slice(0, room);
		stream.overflow += event.entries.length - kept.length;
		stream.queuedLines += kept.length;
		if (kept.length > 0) {
			stream.queue.push({ type: "lines", entries: kept });
		}
	};

	const onEvent = (stream, event) => {
		if (stream.closed) {
			return;
		}
		try {
			if (stream.pending) {
				queueEvent(stream, event);
			} else {
				handle(stream, event);
			}
		} catch (err) {
			fail(stream, err);
		}
	};

	const answerRecheck = (stream, answer) => {
		if (answer.ok === false) {
			close(stream, answer.reason, answer.reason === "session");
		} else if (answer.off === undefined) {
			if (stream.deferred) {
				const spec = stream.deferred;
				stream.deferred = null;
				stream.shown = null;
				start(stream, spec).catch((err) => fail(stream, err));
			} else if (stream.shown === "off") {
				stream.shown = null;
				writeState(stream, stream.poolState === "waiting" ? "waiting" : "live");
			}
		} else {
			writeState(stream, "off", answer.off);
		}
	};

	const startTimers = (stream, spec) => {
		const interval = (fn, ms) => {
			const h = timers.setInterval(fn, ms);
			h?.unref?.();
			stream.intervals.add(h);
		};
		const timeout = (fn, ms) => {
			const h = timers.setTimeout(fn, ms);
			h?.unref?.();
			stream.timeouts.add(h);
		};
		interval(() => write(stream, sseComment("hb")), cfg.heartbeatMs);
		interval(() => {
			if (stream.rechecking) {
				return;
			}
			stream.rechecking = true;
			Promise.resolve()
				.then(() => spec.recheck())
				.then(
					(answer) => {
						if (!stream.closed) {
							answerRecheck(stream, answer);
						}
					},
					(err) => fail(stream, err, true),
				)
				.finally(() => {
					stream.rechecking = false;
				});
		}, cfg.recheckMs);
		timeout(() => close(stream, "lifetime", true), cfg.lifetimeMs);
		if (spec.expiresAt !== undefined) {
			const left = Math.max(0, spec.expiresAt - now());
			if (left < cfg.lifetimeMs && left <= MAX_TIMEOUT) {
				timeout(() => close(stream, "session", true), left);
			}
		}
	};

	/** Everything after the headers: subscribe, history or resume, live, then the queued events. */
	const start = async (stream, spec) => {
		const unsubscribe = await pool.subscribe(spec.source, (event) => onEvent(stream, event));
		if (stream.closed) {
			unsubscribe();
			return;
		}
		stream.unsubscribe = unsubscribe;
		const ring = pool.ring(spec.source);
		const end = pool.currentOffset(spec.source);
		stream.floor = ring.last(1).at(-1)?.seq ?? 0;
		stream.poolState = pool.state(spec.source);
		if (stream.shown === null && stream.poolState !== "waiting" && spec.off !== undefined) {
			writeState(stream, "live");
		}
		if (spec.lastEventId === undefined || spec.lastEventId === null) {
			const lines = (await spec.history?.(end)) ?? [];
			if (stream.closed) {
				return;
			}
			for (const line of lines) {
				write(stream, sseEvent("line", lineData(line, true)));
			}
			write(stream, sseEvent("live", {}));
		} else {
			const resumed = ring.after(spec.lastEventId);
			if (resumed === null) {
				write(stream, sseEvent("gap", {}));
				write(stream, sseEvent("live", {}));
			} else {
				writeLines(
					stream,
					resumed.filter((entry) => entry.seq <= stream.floor),
				);
			}
		}
		if (stream.poolState === "waiting") {
			writeState(stream, "waiting");
		}
		stream.pending = false;
		const queued = stream.queue.splice(0);
		for (const event of queued) {
			if (stream.closed) {
				return;
			}
			handle(stream, event);
		}
		if (stream.overflow > 0) {
			stream.skipped += stream.overflow;
			stream.overflow = 0;
			if (!stream.blocked) {
				write(stream, sseEvent("skipped", { count: stream.skipped }));
				stream.skipped = 0;
			}
		}
	};

	return {
		open(spec) {
			const { res, userId } = spec;
			if (res.destroyed) {
				return;
			}
			const stream = {
				res,
				userId,
				source: spec.source,
				filter: spec.filter,
				transform: spec.transform,
				closed: false,
				pending: true,
				blocked: false,
				skipped: 0,
				floor: 0,
				queue: [],
				queuedLines: 0,
				overflow: 0,
				shown: null,
				reason: undefined,
				poolState: null,
				deferred: null,
				unsubscribe: null,
				slow: null,
				rechecking: false,
				intervals: new Set(),
				timeouts: new Set(),
			};
			let refusal = null;
			if ((perUser.get(userId) ?? 0) >= cfg.perUser) {
				refusal = "limit-user";
			} else if (streams.size >= cfg.total) {
				refusal = "limit-total";
			}
			if (refusal !== null) {
				closeAtOnce(res, refusal, false);
				return;
			}
			openResponse(res);
			streams.add(stream);
			perUser.set(userId, (perUser.get(userId) ?? 0) + 1);
			stream.onClose = () => cleanup(stream);
			stream.onDrain = () => {
				if (!stream.blocked || stream.closed) {
					return;
				}
				stream.blocked = false;
				timers.clearTimeout(stream.slow);
				stream.timeouts.delete(stream.slow);
				stream.slow = null;
				if (stream.skipped > 0) {
					const count = stream.skipped;
					stream.skipped = 0;
					write(stream, sseEvent("skipped", { count }));
				}
			};
			res.on("close", stream.onClose);
			res.on("drain", stream.onDrain);
			startTimers(stream, spec);
			if (spec.off === undefined) {
				start(stream, spec).catch((err) => fail(stream, err));
			} else {
				stream.deferred = spec;
				writeState(stream, "off", spec.off);
			}
		},
		count: () => streams.size,
		closeAll(reason, reconnect = reason === "shutdown") {
			for (const stream of [...streams]) {
				close(stream, reason, reconnect);
			}
		},
	};
};

export { closeAtOnce, DEFAULT_LIMITS };
