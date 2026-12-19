const HTTP_FALLBACK = /^HTTP (?<status>\d+)$/u;
// what fetch throws when no answer came (Chrome, Firefox, Safari); any other TypeError is a bug and keeps its text
const FETCH_NETWORK_FAILURE = /^(?:Failed to fetch|NetworkError when attempting to fetch resource\.|Load failed)$/u;

/** The error of a request that got no answer (the upload path has no fetch TypeError to recognise) */
export function networkError() {
	const error = new Error("error.network");
	error.payload = { error: { message_i18n: "error.network", message: error.message } };
	return error;
}

/**
 * Message and command output for an error thrown by src/api/backend/base.js
 *
 * @param {unknown} err
 * @param {(id: string) => boolean} hasMessage   true when a translation id exists
 * @param {(id: string, values?: Record<string, unknown>) => string} formatMessage
 * @returns {{ message: string, output: string|null }}
 */
export function formatApiError(err, hasMessage, formatMessage) {
	if (err instanceof TypeError && FETCH_NETWORK_FAILURE.test(err.message) && hasMessage("error.network")) {
		return { message: formatMessage("error.network"), output: null };
	}
	const apiError = err?.payload?.error;
	const output = typeof apiError?.output === "string" && apiError.output !== "" ? apiError.output : null;
	if (apiError?.message_i18n && hasMessage(apiError.message_i18n)) {
		return { message: formatMessage(apiError.message_i18n, apiError.message_values), output };
	}
	if (apiError?.message) {
		return { message: apiError.message, output };
	}
	// errors raised by the client itself (no payload) carry a translation id as message
	const own = err?.message ?? "";
	// non-JSON responses (proxy errors, timeouts) are reported by base.js as "HTTP <status>"
	const httpStatus = HTTP_FALLBACK.exec(own);
	if (httpStatus) {
		return { message: formatMessage("error.request-failed", { status: httpStatus.groups.status }), output };
	}
	return { message: own && hasMessage(own) ? formatMessage(own) : own, output };
}

/**
 * The row a request saved although it answered an error (nginx could not reload after the save): its id and, for a
 * host, its certificate id, so a window can switch to edit mode. null for every other error.
 *
 * @param   {unknown} err
 * @returns {{ id: number, certificateId: number|undefined }|null}
 */
export function savedOf(err) {
	const apiError = err?.payload?.error;
	if (!Number.isInteger(apiError?.saved_id)) return null;
	const certificateId = Number.isInteger(apiError.saved_certificate_id) ? apiError.saved_certificate_id : undefined;
	return { id: apiError.saved_id, certificateId };
}

// the answers of a request whose save, disable, enable or delete is stored although nginx could not reload
const RELOAD_FAILED = new Set(["error.nginx-reload-after-save", "error.nginx-reload-after-change"]);

/**
 * True when the request's change is stored and only the nginx reload failed: a list must be refreshed, and a delete
 * or disable must not be offered again
 *
 * @param   {unknown} err
 * @returns {boolean}
 */
export function reloadFailedAfterChange(err) {
	return RELOAD_FAILED.has(err?.payload?.error?.message_i18n);
}
