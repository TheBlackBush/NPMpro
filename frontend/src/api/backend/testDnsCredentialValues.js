import * as api from "./base";

/**
 * Reads once with the values of the credential window; nothing is stored
 *
 * @param {Object} body  { provider, fields | ini, id?, domains? }
 */
export async function testDnsCredentialValues(body) {
	return await api.post({ url: "/nginx/dns-credentials/test", data: body });
}
