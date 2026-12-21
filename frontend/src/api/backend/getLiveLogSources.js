import * as api from "./base";

export async function getLiveLogSources() {
	return await api.get({
		url: "/monitoring/logs/sources",
	});
}
