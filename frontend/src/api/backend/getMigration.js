import * as api from "./base";

/** @returns {Promise<{ available: boolean, reasons: string[], folder: boolean, maxUpload: number }>} */
export async function getMigration() {
	return await api.get({ url: "/migration" });
}
