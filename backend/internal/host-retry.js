import internalNginx from "./nginx.js";
import { runtimeExclusive } from "./runtime-queue.js";

/**
 * Writes the saved configs of hosts again and reloads nginx once. The previous configs stay in use when a write
 * fails, a host nginx still rejects ends up as .err with its nginx message (the answer is read from its row). A
 * reload that fails raises a ReloadError. Imports nothing that reaches internal/regenerate.js (import cycle).
 *
 * @param   {Array<{model: Object, hostType: String, host: Object}>}  entries  enabled hosts with their relations
 * @returns {Promise<void>}
 */
const retryConfigs = (entries) =>
	runtimeExclusive(async () => {
		await internalNginx.configureManyNow(entries, { keepPrevious: true });
		await internalNginx.reloadOrRaise(entries.length === 1 ? entries[0].host : undefined, { change: true });
	});

export { retryConfigs };
