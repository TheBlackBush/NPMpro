import { format } from "node:util";
import { cleanLine, cutParts, MARK, stripAnsi } from "./clean.js";
import { createRing } from "./ring.js";
import { scrub } from "./scrub.js";

const BACKEND_RING_SIZE = 2000;
const FLUSH_MS = 500;
const MINUTE_MS = 60_000;

const two = (n) => String(n).padStart(2, "0");

/** The time in the container's zone (TZ) with its offset, like the nginx logs: 2026-12-02T12:00:00.000+02:00, or Z. */
const localStamp = (date) => {
	const offset = -date.getTimezoneOffset();
	if (offset === 0) {
		return date.toISOString();
	}
	const wallClock = new Date(date.getTime() + offset * MINUTE_MS).toISOString().slice(0, -1);
	const minutes = Math.abs(offset);
	return `${wallClock}${offset < 0 ? "-" : "+"}${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
};

/**
 * The last lines the backend logger wrote, kept in memory. A line is formatted like `console.log` does (an error
 * keeps its stack), cut, scrubbed of secrets while it still has its line breaks (a credentials line is hidden to its
 * end), cleaned of control characters and only then stored, so nothing readable from the ring holds a secret.
 *
 * A listener gets what the nginx tailer's listeners get, `{ type: "lines", entries }`, once per FLUSH_MS tick with new
 * lines. The timer never keeps the process alive; a listener that throws affects neither the others nor the logging.
 *
 * @param   {object}   [options]
 * @param   {number}   [options.size]
 * @param   {number}   [options.flushMs]
 * @param   {object}   [options.timers]  setTimeout and clearTimeout (injectable for tests)
 * @returns {{push: Function, ring: Function, subscribe: Function}}
 */
export const createBackendRing = ({ size = BACKEND_RING_SIZE, flushMs = FLUSH_MS, timers = globalThis } = {}) => {
	const ring = createRing(size);
	const listeners = new Set();
	let pending = [];
	let timer = null;

	const flush = () => {
		timer = null;
		const entries = pending;
		pending = [];
		if (entries.length === 0) {
			return;
		}
		for (const listener of [...listeners]) {
			try {
				listener({ type: "lines", entries });
			} catch {
				// a broken listener must not stop the others
			}
		}
	};

	return {
		push({ time, scope, type, args }) {
			const { body, cut } = cutParts(stripAnsi(format(...args)));
			const message = cleanLine(`${scrub(body)}${cut ? MARK : ""}`);
			const entry = ring.push(`${localStamp(new Date(time))} [${scope}] ${type} ${message}`);
			if (listeners.size > 0) {
				pending.push(entry);
				if (timer === null) {
					timer = timers.setTimeout(flush, flushMs);
					timer.unref?.();
				}
			}
			return entry;
		},
		ring: () => ring,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
				if (listeners.size === 0) {
					pending = [];
					if (timer !== null) {
						timers.clearTimeout(timer);
						timer = null;
					}
				}
			};
		},
	};
};

export const backendRing = createBackendRing();
