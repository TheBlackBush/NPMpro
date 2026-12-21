import * as api from "./base";

/**
 * Lists the zones the provider shows for the values of the credential window; nothing is stored
 *
 * @param {Object} body  { provider, fields | ini, id? }
 */
export async function getProviderDomainsForValues(body) {
	return await api.post({ url: "/nginx/dns-credentials/provider-domains", data: body });
}
