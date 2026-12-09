import * as api from "./base";

/**
 * Moves everything of a DNS credential to another one and deletes it
 *
 * @param {number} id    the credential to merge away (the source)
 * @param {number} into  the credential that receives everything (the target)
 */
export async function mergeDnsCredential(id, into) {
	return await api.post({ url: `/nginx/dns-credentials/${id}/merge`, data: { into } });
}
