import * as api from "./base";

/**
 * @param {string} token
 * @param {{ users: boolean, customNginx: boolean }} choices
 */
export async function applyMigration(token, { users, customNginx }) {
	return await api.post({
		url: `/migration/${encodeURIComponent(token)}/apply`,
		data: { users, customNginx, confirm: true },
	});
}
