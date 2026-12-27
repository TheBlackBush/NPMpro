// The username of a user, an extra beside the email address: 2 to 32 of a to z, 0 to 9, dot, dash and underscore, first
// and last a letter or digit, stored in lower case. It never holds an @, so a sign-in name with an @ is always an email
// address. frontend/src/modules/Username.js is its twin: both tests run test/fixtures/username-cases.json.

// upper case is listed, not matched with the i flag: with u and i, the Kelvin sign and the long s count as k and s
const USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,30}[A-Za-z0-9]$/u;

/**
 * @param   {unknown}  input
 * @returns {string|null}  the username as it is stored, null when it is not a valid one
 */
const normalizeUsername = (input) => {
	if (typeof input !== "string") return null;
	const name = input.trim();
	return USERNAME.test(name) ? name.toLowerCase() : null;
};

export { normalizeUsername };
