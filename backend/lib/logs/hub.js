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

/**
 * The subscribers of the live log streams: framing, history or resume, the per-tick cap, backpressure, the
 * heartbeat, the session re-check and the limits. Each stream is one `res`; a closed request frees its slot, drops
 * its timers and its pool subscription, and nothing is written after it.
 *
 * `spec` of `open`:
 * - `res`, `userId`, `source` (the pool's source name)
 * - `filter(entry)`: does a ring entry `{ id, seq, raw }` belong to this stream
 * - `transform(raw)`: `{ raw, fields? }` (redaction and parsing)
 * - `history`: `null`, or a function called with the reader's `{ inode, offset }` (or null) once the pool subscription resolved; it returns the already
 *   transformed raw lines, oldest first (not called with a `lastEventId`)
 * - `lastEventId`: the browser's resume id; unknown, too old, malformed or from another epoch gives `gap`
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
		if (stream.res.write(chunk) === false && !stream.blocked) {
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
		} finally {
			cleanup(stream);
		}
	};

	const fail = (stream, err) => {
		if (stream.closed) {
			return;
		}
		log.warn(`Live log stream failed for ${stream.source}: ${err?.message ?? err}`);
		close(stream, "error", false);
	};

	const writeState = (stream, state, reason) => {
		if (stream.shown === state && stream.reason === reason) {
			return;
		}
		stream.shown = state;
		stream.reason = reason;
		write(stream, sseEvent("state", reason === undefined ? { state } : { state, reason }));
	};

	const writeLines = (stream, entries, history) => {
		const matched = [];
		for (const entry of entries) {
			if (stream.filter(entry)) {
				matched.push(entry);
			}
		}
		if (stream.blocked && !history) {
			stream.skipped += matched.length;
			return;
		}
		const shown = history ? matched.slice(-cfg.tickCap) : matched.slice(0, cfg.tickCap);
		for (const entry of shown) {
			const { raw, fields } = stream.transform(entry.raw);
			const data = fields === undefined ? { raw } : { raw, fields };
			if (history) {
				write(stream, sseEvent("line", { ...data, history: true }));
			} else {
				write(stream, sseEvent("line", data, entry.id));
			}
		}
		if (!history && matched.length > shown.length) {
			write(stream, sseEvent("skipped", { count: matched.length - shown.length }));
		}
	};

	const handle = (stream, event) => {
		if (event.type === "lines") {
			const entries = event.entries.filter((entry) => entry.seq > stream.floor);
			if (entries.length > 0) {
				writeLines(stream, entries, false);
			}
			return;
		}
		stream.poolState = event.state;
		if (stream.shown !== "off") {
			writeState(stream, event.state);
		}
	};

	const onEvent = (stream, event) => {
		if (stream.closed) {
			return;
		}
		try {
			if (stream.pending) {
				stream.queue.push(event);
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
			if (stream.shown === "off") {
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
					(err) => fail(stream, err),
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
		if (spec.lastEventId === undefined || spec.lastEventId === null) {
			const lines = (await spec.history?.(end)) ?? [];
			if (stream.closed) {
				return;
			}
			for (const raw of lines) {
				write(stream, sseEvent("line", { raw, history: true }));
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
					false,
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
				shown: null,
				reason: undefined,
				poolState: null,
				unsubscribe: null,
				slow: null,
				rechecking: false,
				intervals: new Set(),
				timeouts: new Set(),
			};
			res.writeHead(200, HEADERS);
			res.write(sseRetry(3000));
			res.write(sseComment("open"));
			let refusal = null;
			if ((perUser.get(userId) ?? 0) >= cfg.perUser) {
				refusal = "limit-user";
			} else if (streams.size >= cfg.total) {
				refusal = "limit-total";
			}
			if (refusal !== null) {
				res.write(sseEvent("closed", { reason: refusal, reconnect: false }));
				res.end();
				return;
			}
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
			start(stream, spec).catch((err) => fail(stream, err));
		},
		count: () => streams.size,
		closeAll(reason, reconnect = false) {
			for (const stream of [...streams]) {
				close(stream, reason, reconnect);
			}
		},
	};
};

export { DEFAULT_LIMITS };
