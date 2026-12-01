// The host check after a save (spec Part 4, D11): which saves check, and the runner that waits for the record job of
// ticked names and then checks once, in the background. Pure apart from the functions it is given.

const lower = (name) => String(name ?? "").toLowerCase();
const nameKey = (names) => [...new Set((names ?? []).map(lower))].sort((a, b) => a.localeCompare(b)).join("\n");

/** Whether a save checks the host's names: a new host with names, or saved names that differ (case and order aside) */
export function checkWanted({ isNew, before, after }) {
	if (!Array.isArray(after) || after.length === 0) return false;
	return isNew === true || nameKey(before) !== nameKey(after);
}

/** Whether the save's answer still has record work running (a name pending): the check waits for it */
export const waitsForRecords = (states) => (states ?? []).some((state) => state?.state === "pending");

/**
 * The record states to wait on after a save the server stored but answered with an error (only the nginx reload
 * failed): the answer carries no states, so freshly ticked names count as pending and the runner reads the host first
 *
 * @param {Array|undefined} ticked the npmproDnsRecords the save requested
 * @returns {Array|undefined}
 */
export const statesAfterStoredError = (ticked) => (ticked?.length ? [{ state: "pending" }] : undefined);

/**
 * The background check after a save: waits (at most pollLimit reads, pollMs apart) until no record name is pending,
 * then checks the host once; never throws (a failed read stops the wait, a failed check is dropped)
 *
 * @param {Object} deps
 * @param {(type, id) => Promise<Object>} deps.getHost
 * @param {(hosts) => Promise<Array>} deps.checkHosts
 * @param {(answer) => void} deps.onChecked
 * @param {(type, id) => void} deps.onDone
 * @param {(ms) => Promise<void>} [deps.sleep]  a pause; the default one is cleared when a newer save of the host replaces the run
 * @param {number} [deps.pollMs]  3000
 * @param {number} [deps.pollLimit]  10
 * @returns {(type: string, id: number, states?: Array) => Promise<void>}
 */
export function createCheckAfterSave({ getHost, checkHosts, onChecked, onDone, sleep, pollMs = 3000, pollLimit = 10 }) {
	// one run per host: a newer save of the same host replaces the waiting one (its timer is cleared, it never checks)
	const running = new Map();
	const pause = (ms, run) =>
		new Promise((resolve) => {
			run.timer = setTimeout(resolve, ms);
			run.wake = resolve;
		});
	const wait = (run) => (sleep ? sleep(pollMs) : pause(pollMs, run));
	// each read follows the pause before it, so the reads are one after another by design
	const settle = async (run, states, reads) => {
		const { type, id } = run;
		if (run.stale || reads >= pollLimit || !waitsForRecords(states)) return;
		await wait(run);
		if (run.stale) return;
		let next;
		try {
			next = (await getHost(type, id))?.npmproDnsRecords;
		} catch {
			return;
		}
		await settle(run, next, reads + 1);
	};
	return async (type, id, states) => {
		const key = `${type}:${id}`;
		const previous = running.get(key);
		if (previous) {
			previous.stale = true;
			clearTimeout(previous.timer);
			previous.wake?.();
		}
		const run = { stale: false, type, id };
		running.set(key, run);
		await settle(run, states, 0);
		if (run.stale) return;
		try {
			onChecked(await checkHosts([{ type, id }]));
		} catch {
			// a failed check shows as today (not checked or could not check), never as an error of the save
		} finally {
			if (running.get(key) === run) running.delete(key);
			onDone(type, id);
		}
	};
}
