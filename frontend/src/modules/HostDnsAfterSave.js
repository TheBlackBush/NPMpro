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

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The background check after a save: waits (at most pollLimit reads, pollMs apart) until no record name is pending,
 * then checks the host once; never throws (a failed read stops the wait, a failed check is dropped)
 *
 * @param {Object} deps
 * @param {(type, id) => Promise<Object>} deps.getHost
 * @param {(hosts) => Promise<Array>} deps.checkHosts
 * @param {(answer) => void} deps.onChecked
 * @param {(type, id) => void} deps.onDone
 * @param {(ms) => Promise<void>} [deps.sleep]
 * @param {number} [deps.pollMs]  3000
 * @param {number} [deps.pollLimit]  10
 * @returns {(type: string, id: number, states?: Array) => Promise<void>}
 */
export function createCheckAfterSave({
	getHost,
	checkHosts,
	onChecked,
	onDone,
	sleep = pause,
	pollMs = 3000,
	pollLimit = 10,
}) {
	// each read follows the pause before it, so the reads are one after another by design
	const settle = async (type, id, states, reads) => {
		if (reads >= pollLimit || !waitsForRecords(states)) return;
		await sleep(pollMs);
		let next;
		try {
			next = (await getHost(type, id))?.npmproDnsRecords;
		} catch {
			return;
		}
		await settle(type, id, next, reads + 1);
	};
	return async (type, id, states) => {
		await settle(type, id, states, 0);
		try {
			onChecked(await checkHosts([{ type, id }]));
		} catch {
			// a failed check shows as today (not checked or could not check), never as an error of the save
		} finally {
			onDone(type, id);
		}
	};
}
