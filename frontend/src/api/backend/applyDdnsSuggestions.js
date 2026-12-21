import * as api from "./base";

export async function applyDdnsSuggestions(data) {
	return await api.post({ url: "/nginx/ddns/suggestions/apply", data });
}
