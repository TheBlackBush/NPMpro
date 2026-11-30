import * as api from "./base";

/**
 * Deletes a Dynamic DNS record; with atProvider the record at the provider goes first (the row stays, disabled, when
 * the provider fails)
 */
export async function deleteDdnsRecord(id, { atProvider = false } = {}) {
	return await api.del({
		url: `/nginx/ddns-records/${id}`,
		params: atProvider ? { at_provider: "true" } : undefined,
	});
}
