import { normalizeUsername } from "./Username.js";

/**
 * The username an email address suggests: the part before the @
 *
 * @param   {string}            email
 * @param   {Iterable<string>}  [taken]  usernames in use
 * @returns {string|null}  null when it is no valid username or is taken
 */
export const suggestUsername = (email, taken = []) => {
	const text = String(email ?? "");
	const at = text.lastIndexOf("@");
	const name = at > 0 ? normalizeUsername(text.slice(0, at)) : null;
	return name !== null && ![...taken].some((other) => other?.toLowerCase() === name) ? name : null;
};

/**
 * @param   {Object[]}  users  GET /users
 * @returns {Array<{ user: Object, suggestion: string }>}  the users without a username that can get one; a name that two
 *          of them would share is suggested to neither
 */
export const suggestUsernames = (users) => {
	const taken = users.map((user) => user.npmproUsername).filter(Boolean);
	const found = users
		.filter((user) => !user.npmproUsername)
		.map((user) => ({ user, suggestion: suggestUsername(user.email, taken) }))
		.filter(({ suggestion }) => suggestion !== null);
	return found.filter(({ suggestion }) => found.filter((other) => other.suggestion === suggestion).length === 1);
};
