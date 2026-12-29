import { normalizeUsername } from "../username.js";

/**
 * Hands out the usernames of the users a restore or merge writes. A username that another user has, that came before in
 * the same backup or that is not valid is dropped: the user is written without one.
 *
 * @param   {string[]}  taken  the usernames of the instance's users that stay as they are
 * @returns {{ claim: Function, dropped: Array<{ id: number, email: string, name: string }> }}
 *          claim(row) returns the user row to write; dropped lists the backup's users that lost their username
 */
const createUsernameClaims = (taken) => {
	const used = new Set(taken.filter(Boolean));
	const dropped = [];
	const claim = (row) => {
		// a backup made before usernames has no such column: the row is written without it
		if (row.npmpro_username === undefined) return row;
		if (row.npmpro_username === null || row.npmpro_username === "") return { ...row, npmpro_username: null };
		const username = normalizeUsername(row.npmpro_username);
		if (username && !used.has(username)) {
			used.add(username);
			return { ...row, npmpro_username: username };
		}
		dropped.push({ id: row.id, email: row.email, name: row.name });
		return { ...row, npmpro_username: null };
	};
	return { claim, dropped };
};

export { createUsernameClaims };
