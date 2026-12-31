import * as api from "./base";

/**
 * @param {File} file
 * @param {(fraction: number) => void} [onProgress]
 * @param {AbortController} [abortController]
 * @returns {Promise<{ token: string, preview: Object }>}
 */
export async function uploadMigration(file, onProgress, abortController) {
	return await api.upload(
		{ url: "/migration/upload", file, onProgress, tooLargeId: "migration.error.too-large" },
		abortController,
	);
}
