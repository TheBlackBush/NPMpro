import internalNginx from "./nginx.js";
import { runtimeExclusive } from "./runtime-queue.js";

/**
 * Writes the saved configs of hosts again and reloads nginx once. The rows are loaded inside the runtime settings
 * queue, where every save, disable and delete renders: a change whose render already ran is seen, so a deleted or
 * disabled host never comes back. The previous configs stay in use when a write fails, a host nginx still rejects
 * ends up as .err with its nginx message (the answer is read from its row). A reload that fails raises a ReloadError.
 * Imports nothing that reaches internal/regenerate.js (import cycle).
 *
 * @param   {() => Promise<Array<{model: Object, hostType: String, host: Object}>>}  load
 *          loads the enabled hosts with their relations (none: no nginx -t, no reload)
 * @returns {Promise<Array>}  the entries
 */
const retryConfigs = (load) =>
	runtimeExclusive(async () => {
		const entries = await load();
		if (entries.length === 0) return entries;
		await internalNginx.configureManyNow(entries, { keepPrevious: true });
		await internalNginx.reloadOrRaise(entries.length === 1 ? entries[0].host : undefined, { change: true });
		return entries;
	});

export { retryConfigs };
