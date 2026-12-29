/**
 * The username of a user, an extra beside the email address. The rule is the backend's (backend/lib/username.js); both
 * tests run backend/test/fixtures/username-cases.json.
 */

/**
 * 2 to 32 of a to z, 0 to 9, dot, dash and underscore, first and last a letter or digit. Upper case is accepted (stored
 * in lower case) and listed here, not matched with the i flag: with u and i, the Kelvin sign and the long s count as k
 * and s
 */
export const USERNAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,30}[A-Za-z0-9]$/u;

/**
 * @param   {unknown}  input
 * @returns {string|null}  the username as it is stored, null when it is not a valid one
 */
export const normalizeUsername = (input) => {
	if (typeof input !== "string") return null;
	const name = input.trim();
	return USERNAME_PATTERN.test(name) ? name.toLowerCase() : null;
};
