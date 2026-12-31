import * as api from "./base";

export async function cancelMigration(token) {
	return await api.del({ url: `/migration/${encodeURIComponent(token)}` });
}
