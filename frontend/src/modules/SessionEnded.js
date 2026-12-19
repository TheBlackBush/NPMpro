const SESSION_ENDED_KEY = "npmpro-session-ended";

/**
 * Remembers across the reload that a signed-in session was ended by a 401. Only a reload of a page that had a stored
 * session counts: a 401 on the login page itself (a wrong password) has none and must not show the line.
 *
 * @param {boolean} hadSession  whether a session was stored when the 401 came
 * @param {boolean} reload      whether the page reloads after it
 * @returns {boolean} whether the flag was set
 */
function markSessionEnded(hadSession, reload, storage = sessionStorage) {
	if (!(hadSession && reload)) return false;
	storage.setItem(SESSION_ENDED_KEY, "1");
	return true;
}

/** Reads the flag and clears it, so a reload of the login page does not show the line again */
function takeSessionEnded(storage = sessionStorage) {
	const ended = storage.getItem(SESSION_ENDED_KEY) === "1";
	storage.removeItem(SESSION_ENDED_KEY);
	return ended;
}

export { markSessionEnded, SESSION_ENDED_KEY, takeSessionEnded };
