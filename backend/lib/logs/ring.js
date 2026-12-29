import { randomUUID } from "node:crypto";

const RING_SIZE = 2000;
const RING_MAX_BYTES = 8388608;

const ID_PATTERN = /^(?<epoch>[^-]+)-(?<seq>\d+)$/u;

/**
 * The last lines of one log source, each with an id `<epoch>-<seq>`. The epoch is new for every ring, so an id
 * from before a restart is never taken for one of this ring.
 *
 * @param   {number}  [size]
 * @param   {number}  [maxBytes]  cap of the summed string length of the kept lines; the oldest drop first
 * @returns {{epoch: string, size: number, push: Function, after: Function, last: Function}}
 */
export const createRing = (size = RING_SIZE, maxBytes = RING_MAX_BYTES) => {
	const epoch = randomUUID().slice(0, 8);
	const slots = new Array(size);
	let lastSeq = 0;
	let oldestSeq = 1;
	let bytes = 0;

	const kept = () => lastSeq - oldestSeq + 1;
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
		/** `lineBytes`: the byte length of the line as the log holds it, before cleaning; kept with the line, not sent. */
		push(raw, lineBytes) {
			const drop = () => {
				bytes -= entryAt(oldestSeq).raw.length;
				oldestSeq += 1;
			};
			while (kept() >= size) {
				drop();
			}
			lastSeq += 1;
			const entry = {
				id: `${epoch}-${lastSeq}`,
				seq: lastSeq,
				raw,
				...(lineBytes === undefined ? {} : { bytes: lineBytes }),
			};
			slots[(lastSeq - 1) % size] = entry;
			bytes += raw.length;
			while (oldestSeq < lastSeq && bytes > maxBytes) {
				drop();
			}
			return entry;
		},
		/**
		 * The lines after an id, or null when the id cannot be resumed from (another epoch, malformed, from the
		 * future, or its next line is no longer kept): the caller then reports a gap.
		 */
		after(id) {
			const match = typeof id === "string" ? ID_PATTERN.exec(id) : null;
			if (match === null || match.groups.epoch !== epoch) {
				return null;
			}
			const seq = Number(match.groups.seq);
			const oldest = oldestSeq;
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

export { RING_MAX_BYTES, RING_SIZE };
