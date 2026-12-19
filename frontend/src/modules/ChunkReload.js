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

const CHUNK_RELOAD_KEY = "npmpro-chunk-reload";

/**
 * The handler of Vite's `vite:preloadError` event (a dynamic import failed, in practice after an update): the first
 * failure reloads the page for the new files, a second one within the window is left to the error boundary.
 */
function handlePreloadError(event, storage = sessionStorage, reload = () => location.reload(), now = Date.now()) {
	const last = Number(storage.getItem(CHUNK_RELOAD_KEY)) || null;
	if (!shouldReload(now, last)) return false;
	storage.setItem(CHUNK_RELOAD_KEY, String(now));
	event.preventDefault();
	reload();
	return true;
}

export { CHUNK_RELOAD_KEY, handlePreloadError, shouldReload };
