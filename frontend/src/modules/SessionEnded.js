const SESSION_ENDED_KEY = "npmpro-session-ended";

// a deliberate sign-out in progress: a request in flight may still answer 401 before the stored session is cleared
let signOutsRunning = 0;

/**
 * Runs a sign-out (the request and clearing the stored session), during which a 401 does not count as an ended session
 *
 * @param {() => Promise<*>} signOut
 * @returns {Promise<*>} what signOut returns
 */
async function signingOut(signOut) {
	signOutsRunning++;
	try {
		return await signOut();
	} finally {
		signOutsRunning--;
	}
}

/**
 * Remembers across the reload that a signed-in session was ended by a 401. Only a reload of a page that had a stored
 * session counts: a 401 on the login page itself (a wrong password) has none and must not show the line, and a 401 during a
 * sign-out (signingOut) is not an ended session either.
 *
 * @param {boolean} hadSession  whether a session was stored when the 401 came
 * @param {boolean} reload      whether the page reloads after it
 * @returns {boolean} whether the flag was set
 */
function markSessionEnded(hadSession, reload, storage = sessionStorage) {
	if (!(hadSession && reload) || signOutsRunning > 0) return false;
	storage.setItem(SESSION_ENDED_KEY, "1");
	return true;
}

/** Reads the flag and clears it, so a reload of the login page does not show the line again */
function takeSessionEnded(storage = sessionStorage) {
	const ended = storage.getItem(SESSION_ENDED_KEY) === "1";
	storage.removeItem(SESSION_ENDED_KEY);
	return ended;
}

export { markSessionEnded, SESSION_ENDED_KEY, signingOut, takeSessionEnded };
