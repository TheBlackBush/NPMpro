// The first run of a record right after a save (item 46): in the background, one per record at a time, shown as
// updating until it ends. A pause (restore, database move), an unknown public address, a cooldown or a record
// disabled meanwhile leave the row as the save left it; a provider's answer is stored on the row by the engine itself.

import errs from "../error.js";

const QUIET = new Set([
	"error.ddns-paused",
	"error.ddns-ip-failed",
	"error.ddns-ip-disagree",
	"error.ddns-ip-unconfirmed",
	"error.ddns-cooldown",
	"error.ddns-record-disabled",
]);
const running = new Map();
const queued = new Map();

/**
 * @param   {number}  id
 * @returns {boolean}  whether the first update of a record runs now (the list shows Updating)
 */
const firstUpdateRunning = (id) => running.has(id);

/** The stronger of two option sets: no cooldown beats a waiting outcome, which beats the strict cooldown */
const stronger = (first = {}, second = {}) => {
	const merged = {};
	if (first.ignoreCooldown || second.ignoreCooldown) merged.ignoreCooldown = true;
	if (first.strictCooldown === false || second.strictCooldown === false) merged.strictCooldown = false;
	return merged;
};

const isQuiet = (error) => QUIET.has(error?.message_i18n) || error instanceof errs.ItemNotFoundError;

/**
 * @param   {Object}    deps
 * @param   {Function}  deps.run   (id, options) => the engine's updateRecord
 * @param   {Object}    [deps.log] { warn() }
 * @returns {{ start: Function, settled: Function }}
 */
const createFirstUpdates = ({ run, log }) => {
	const launch = (id, options) => {
		// Promise.resolve().then: a throw of run itself (not only a rejection) ends in the catch, after the entry is set
		const job = Promise.resolve()
			.then(() => run(id, options))
			.catch((error) => {
				if (!isQuiet(error)) {
					log?.warn?.(`Dynamic DNS: the first update of record ${id} failed: ${error?.message ?? error}`);
				}
			})
			.finally(() => {
				running.delete(id);
				const next = queued.get(id);
				if (next !== undefined) {
					queued.delete(id);
					void launch(id, next);
				}
			});
		running.set(id, job);
		return job;
	};
	return {
		/**
		 * Starts the run (not awaited by the caller). A save made while the record runs is not dropped: one follow-up
		 * is kept per record, with the stronger options of the saves, and runs when the current run ends.
		 */
		start: (id, options = {}) => {
			if (running.has(id)) {
				queued.set(id, stronger(queued.get(id), options));
				return running.get(id);
			}
			return launch(id, options);
		},
		/** Every running first update and its follow-up has ended (tests) */
		settled: async () => {
			while (running.size > 0) await Promise.all(running.values());
		},
	};
};

export { createFirstUpdates, firstUpdateRunning };
