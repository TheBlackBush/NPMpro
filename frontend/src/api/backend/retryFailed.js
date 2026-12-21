import * as api from "./base";

/**
 * Writes the config of every enabled host that failed again (the ones the caller may manage)
 *
 * @param {string[]} [types]  proxy_hosts, redirection_hosts, dead_hosts, streams; all the caller may manage when empty
 * @returns {Promise<{ fixed: Array<{ type: string, id: number }>, failed: Array<{ type: string, id: number, error: string }> }>}
 */
export async function retryFailedHosts(types) {
	return await api.post({ url: "/nginx/retry-failed", data: types?.length ? { types } : {} });
}
