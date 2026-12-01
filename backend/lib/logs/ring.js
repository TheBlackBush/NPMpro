import { randomUUID } from "node:crypto";

const ID_PATTERN = /^([^-]+)-(\d+)$/u;

/**
 * The last lines of one log source, each with an id `<epoch>-<seq>`. The epoch is new for every ring, so an id
 * from before a restart is never taken for one of this ring.
 *
 * @param   {number}  [size]
 * @returns {{epoch: string, size: number, push: Function, after: Function, last: Function}}
 */
export const createRing = (size = 2000) => {
	const epoch = randomUUID().slice(0, 8);
	const slots = new Array(size);
	let lastSeq = 0;

	const kept = () => Math.min(lastSeq, size);
	const entryAt = (seq) => slots[(seq - 1) % size];
	const range = (from) => {
		const lines = [];
		for (let seq = from; seq <= lastSeq; seq++) {
			lines.push(entryAt(seq));
		}
		return lines;
	};

	return {
		epoch,
		size,
		push(raw) {
			lastSeq += 1;
			const entry = { id: `${epoch}-${lastSeq}`, seq: lastSeq, raw };
			slots[(lastSeq - 1) % size] = entry;
			return entry;
		},
		/**
		 * The lines after an id, or null when the id cannot be resumed from (another epoch, malformed, from the
		 * future, or its next line is no longer kept): the caller then reports a gap.
		 */
		after(id) {
			const match = typeof id === "string" ? ID_PATTERN.exec(id) : null;
			if (match === null || match[1] !== epoch) {
				return null;
			}
			const seq = Number(match[2]);
			const oldest = lastSeq - kept() + 1;
			if (!Number.isSafeInteger(seq) || seq > lastSeq || seq < oldest - 1) {
				return null;
			}
			return range(seq + 1);
		},
		last(n) {
			if (!(n > 0)) {
				return [];
			}
			return range(lastSeq - Math.min(n, kept()) + 1);
		},
	};
};
