import { stat as fsStat } from "node:fs/promises";
import { createLogReader } from "../traffic/log-reader.js";
import { cleanLine } from "./clean.js";
import { createRing } from "./ring.js";

const POLL_MS = 500;
const LINGER_MS = 30000;
const MAX_CHUNK = 8388608;

const isMissing = (err) => err.code === "ENOENT" || err.code === "ENOTDIR";

/**
 * One shared reader per log source. The first subscriber starts a polling timer, every later one shares it, and the
 * reader stops LINGER_MS after the last subscriber left (the ring is dropped with it, so the next start has a new
 * epoch). The reader starts at the end of the file, keeps no state on disk and never touches the traffic state.
 *
 * A listener is a function called with one of:
 * - `{ type: "lines", entries: Array<{ id, seq, raw }> }`: once per tick that read new lines; the entries are already
 *   in the ring (cleaned, a line without its newline waits for the next tick).
 * - `{ type: "state", state: "live" | "waiting" | "rotated" }`: on a change, before the lines of the same tick.
 *   `waiting`: the file does not exist (it is read from its start when it appears). `rotated`: truncated in place or
 *   replaced by another file; the next tick without a rotation reports `live` again.
 * A listener that throws is logged and does not affect the others.
 *
 * @param   {object}   options
 * @param   {Record<string, string>} options.files  source name to file path
 * @param   {number}   [options.pollMs]
 * @param   {number}   [options.lingerMs]
 * @param   {number}   [options.maxChunk]  bytes read per tick and source
 * @param   {object}   [options.timers]  setInterval, clearInterval, setTimeout, clearTimeout (injectable for tests)
 * @param   {Function} [options.createReader]  same contract as createLogReader
 * @param   {Function} [options.stat]  fs.promises.stat
 * @param   {{warn: Function}} [options.log]
 * @returns {{subscribe: Function, ring: Function, state: Function, currentOffset: Function, stopAll: Function}}
 */
export const createTailerPool = ({
	files,
	pollMs = POLL_MS,
	lingerMs = LINGER_MS,
	maxChunk = MAX_CHUNK,
	timers = globalThis,
	createReader = createLogReader,
	stat = fsStat,
	log = { warn: () => {} },
}) => {
	const entries = new Map();

	const pathOf = (source) => {
		if (!Object.hasOwn(files, source)) {
			throw new Error(`Unknown log source: ${source}`);
		}
		return files[source];
	};

	const emit = (entry, event) => {
		for (const listener of [...entry.listeners]) {
			try {
				listener(event);
			} catch (err) {
				log.warn(`Log listener failed: ${err.message}`);
			}
		}
	};

	const setState = (entry, state) => {
		if (entry.state !== state) {
			entry.state = state;
			emit(entry, { type: "state", state });
		}
	};

	/** One poll: stat, work out the state, read what is new. Never throws. */
	const poll = async (entry, path) => {
		let st;
		try {
			st = await stat(path);
		} catch (err) {
			if (!isMissing(err)) {
				throw err;
			}
			entry.reader = null;
			entry.position = null;
			entry.started = true;
			setState(entry, "waiting");
			return;
		}
		const inode = Number(st.ino);
		if (!entry.started) {
			// First look at an existing file: start at its end, read nothing.
			entry.started = true;
			entry.position = { inode, offset: st.size };
			entry.reader = createReader({ path, state: entry.position, maxChunk });
			setState(entry, "live");
			return;
		}
		if (entry.reader === null) {
			// The file was missing and is back: read it from its start.
			entry.reader = createReader({ path, state: null, maxChunk });
		}
		// the stat before the read catches a truncation the reader cannot see any more (refilled past the old offset);
		// the reader's reset catches one that happened between this stat and its own
		const statRotated =
			entry.position !== null && (entry.position.inode !== inode || st.size < entry.position.offset);
		const result = await entry.reader.read();
		if (result.missing) {
			entry.reader = null;
			entry.position = null;
			setState(entry, "waiting");
			return;
		}
		entry.position = result.state;
		setState(entry, statRotated || result.reset === true ? "rotated" : "live");
		if (result.lines.length > 0) {
			emit(entry, { type: "lines", entries: result.lines.map((raw) => entry.ring.push(cleanLine(raw))) });
		}
	};

	const tick = async (entry, path) => {
		if (entry.busy) {
			return;
		}
		entry.busy = true;
		try {
			await poll(entry, path);
			if (entry.failing) {
				entry.failing = false;
				log.warn(`Log read works again for ${path}`);
			}
		} catch (err) {
			if (!entry.failing) {
				entry.failing = true;
				log.warn(`Log read failed for ${path}: ${err.message}`);
			}
		} finally {
			entry.busy = false;
		}
	};

	const entryFor = (source) => {
		const path = pathOf(source);
		let entry = entries.get(source);
		if (!entry) {
			entry = {
				path,
				ring: createRing(),
				listeners: new Set(),
				timer: null,
				linger: null,
				reader: null,
				position: null,
				state: null,
				started: false,
				busy: false,
				failing: false,
				ready: null,
			};
			entries.set(source, entry);
		}
		return entry;
	};

	const stop = (source, entry) => {
		if (entry.timer !== null) {
			timers.clearInterval(entry.timer);
		}
		if (entry.linger !== null) {
			timers.clearTimeout(entry.linger);
		}
		entry.timer = null;
		entry.linger = null;
		entry.reader = null;
		entries.delete(source);
	};

	return {
		/**
		 * Resolves once the reader is positioned (the first poll is done: at the current end of an existing file, or
		 * `waiting` for a missing one), so a line written after it resolves reaches the listener. Read history before
		 * or after it as needed: lines are only delivered from the position taken here.
		 *
		 * @returns {Promise<() => void>} the unsubscribe function; the last one starts the linger
		 */
		async subscribe(source, listener) {
			const entry = entryFor(source);
			entry.listeners.add(listener);
			if (entry.linger !== null) {
				timers.clearTimeout(entry.linger);
				entry.linger = null;
			}
			if (entry.timer === null) {
				entry.timer = timers.setInterval(() => tick(entry, entry.path), pollMs);
				entry.timer?.unref?.();
				entry.ready = tick(entry, entry.path);
			}
			await entry.ready;
			return () => {
				entry.listeners.delete(listener);
				if (entry.listeners.size === 0 && entry.linger === null && entries.get(source) === entry) {
					entry.linger = timers.setTimeout(() => stop(source, entry), lingerMs);
					entry.linger?.unref?.();
				}
			};
		},
		ring: (source) => entryFor(source).ring,
		state: (source) => entries.get(source)?.state ?? null,
		/** `{ inode, offset }` the current reader has read up to after its last completed poll, or null. */
		currentOffset: (source) => {
			const position = entries.get(source)?.position;
			return position ? { inode: position.inode, offset: position.offset } : null;
		},
		stopAll() {
			for (const [source, entry] of [...entries]) {
				stop(source, entry);
			}
		},
	};
};

export { LINGER_MS, MAX_CHUNK, POLL_MS };
