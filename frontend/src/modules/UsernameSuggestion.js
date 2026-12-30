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
 * @param   {Object[]}  users     GET /users
 * @param   {number}    [ownId]   the user being edited, whose stored username is free for them
 * @returns {string[]}  the usernames in use
 */
export const takenUsernames = (users, ownId) =>
	users
		.filter((user) => user.id !== ownId)
		.map((user) => user.npmproUsername)
		.filter(Boolean);

/**
 * @param   {Object[]}  users  GET /users
 * @returns {Array<{ user: Object, suggestion: string }>}  the users without a username that can get one; a name that two
 *          of them would share is suggested to neither
 */
export const suggestUsernames = (users) => {
	const taken = takenUsernames(users);
	const found = users
		.filter((user) => !user.npmproUsername)
		.map((user) => ({ user, suggestion: suggestUsername(user.email, taken) }))
		.filter(({ suggestion }) => suggestion !== null);
	return found.filter(({ suggestion }) => found.filter((other) => other.suggestion === suggestion).length === 1);
};

/**
 * The rows of a list that saves usernames. A row whose save was started stays, with the name it saves and its error,
 * until its user has a username: after another save the list is read again, and a refused name then counts as taken
 *
 * @param   {Object[]}  users  GET /users
 * @param   {Map<number, { suggestion: string, error?: Error }>}  kept  by user id
 * @returns {Array<{ user: Object, suggestion: string, error?: Error }>}  in the order of the users
 */
export const usernameRows = (users, kept) => {
	const suggested = new Map(suggestUsernames(users).map((row) => [row.user.id, row]));
	return users
		.filter((user) => !user.npmproUsername)
		.map((user) => (kept.has(user.id) ? { user, ...kept.get(user.id) } : suggested.get(user.id)))
		.filter(Boolean);
};
