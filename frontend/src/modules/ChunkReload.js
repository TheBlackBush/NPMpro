/**
 * Whether a failed chunk load may reload the page now: once, never again within the window of the last reload, so a
 * server that is down (not an update that replaced the hashed files) ends in the Reload button, not a loop.
 *
 * @param {number} now          Date.now()
 * @param {number|null} last    time of the last automatic reload, null when there was none
 * @param {number} [windowMs]   default 10000
 * @returns {boolean}
 */
function shouldReload(now, last, windowMs = 10000) {
	return last === null || now - last >= windowMs;
}

// the messages of a failed dynamic import: Chrome, Firefox and Safari, and the name webpack-style loaders give
const LOAD_FAILURE = /dynamically imported module|Importing a module script failed|Unable to preload CSS/iu;

/** Whether an error is a chunk that could not be loaded (and not a bug of a page, which keeps its own error path) */
function isChunkLoadError(error) {
	return error?.name === "ChunkLoadError" || LOAD_FAILURE.test(String(error?.message ?? ""));
}

const CHUNK_RELOAD_KEY = "npmpro-chunk-reload";

// how many optional parts are loading now
let optionalLoads = 0;

/**
 * Loads a part the page works without (the results of the header search). Its failure does not reload the page, which
 * could hold unsaved changes: the caller gets the error and says so.
 *
 * @param   {() => Promise<Object>} load  () => import("...")
 * @returns {Promise<Object>}
 */
async function importOptional(load) {
	optionalLoads += 1;
	try {
		return await load();
	} finally {
		optionalLoads -= 1;
	}
}

/**
 * The handler of Vite's `vite:preloadError` event (a dynamic import failed, in practice after an update): the first
 * failure reloads the page for the new files, a second one within the window is left to the error boundary. It takes
 * no event so it cannot prevent it: Vite then rethrows the real load error and a boundary shows Reload until (or
 * unless) the page reloads; a prevented event resolves the import with undefined, which React's lazy turns into an
 * unknown TypeError. A failure while an optional part loads (importOptional) never reloads.
 */
function handlePreloadError(storage = sessionStorage, reload = () => location.reload(), now = Date.now()) {
	if (optionalLoads > 0) return false;
	const last = Number(storage.getItem(CHUNK_RELOAD_KEY)) || null;
	if (!shouldReload(now, last)) return false;
	storage.setItem(CHUNK_RELOAD_KEY, String(now));
	reload();
	return true;
}

export { CHUNK_RELOAD_KEY, handlePreloadError, importOptional, isChunkLoadError, shouldReload };
