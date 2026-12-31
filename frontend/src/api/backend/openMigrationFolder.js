import * as api from "./base";

/** @returns {Promise<{ token: string, preview: Object }>} */
export async function openMigrationFolder() {
	return await api.post({ url: "/migration/folder" });
}
