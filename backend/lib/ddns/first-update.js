// The first run of a record right after a save (item 46): in the background, one per record at a time, shown as
// updating until it ends. A pause (restore, database move), an unknown public address, a cooldown or a record
// disabled meanwhile leave the row as the save left it; a provider's answer is stored on the row by the engine itself.

const QUIET = new Set([
	"error.ddns-paused",
	"error.ddns-ip-failed",
	"error.ddns-ip-disagree",
	"error.ddns-ip-unconfirmed",
	"error.ddns-cooldown",
	"error.ddns-record-disabled",
]);
const running = new Map();

/**
 * @param   {number}  id
 * @returns {boolean}  whether the first update of a record runs now (the list shows Updating)
 */
const firstUpdateRunning = (id) => running.has(id);

/**
 * @param   {Object}    deps
 * @param   {Function}  deps.run   (id, options) => the engine's updateRecord
 * @param   {Object}    [deps.log] { warn() }
 * @returns {{ start: Function, settled: Function }}
 */
const createFirstUpdates = ({ run, log }) => ({
	/** Starts the run (not awaited by the caller); a record already running is not started twice */
	start: (id, options = {}) => {
		if (running.has(id)) return running.get(id);
		const job = (async () => {
			try {
				await run(id, options);
			} catch (error) {
				if (!QUIET.has(error?.message_i18n)) {
					log?.warn?.(`Dynamic DNS: the first update of record ${id} failed: ${error?.message ?? error}`);
				}
			} finally {
				running.delete(id);
			}
		})();
		running.set(id, job);
		return job;
	},
	/** Every running first update has ended (tests) */
	settled: () => Promise.all(running.values()),
});

export { createFirstUpdates, firstUpdateRunning };
