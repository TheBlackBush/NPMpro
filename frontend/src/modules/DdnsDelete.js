// What the delete question of a Dynamic DNS record offers (src/modals/DdnsDeleteModal.jsx): whether the box "Also
// delete it at the provider" is offered, whether it starts ticked and the text under it. Pure.

const TYPES = { ipv4: "a", ipv6: "aaaa", both: "both" };

/**
 * What the delete question offers for a record: whether the box is offered, whether it starts ticked, and the text
 *
 * @param   {Object}  record    the record (camelCase): kind, ipVersion, origin, originOn
 * @param   {Object}  provider  its entry of GET /nginx/ddns/providers (removes, label)
 * @param   {boolean} [loading] the providers are not loaded yet: nothing is offered and the text says so
 * @param   {boolean} [loadFailed] the providers could not be read: nothing is offered and the text says so
 * @returns {{ offered: boolean, ticked: boolean, textId: string, values: Object }}
 */
export function deleteChoice(record, provider, loading = false, loadFailed = false) {
	if (record?.kind === "alias") return { offered: false, ticked: false, textId: "ddns.delete.alias", values: {} };
	if (loading) return { offered: false, ticked: false, textId: "ddns.delete.loading", values: {} };
	if (loadFailed) return { offered: false, ticked: false, textId: "ddns.delete.providers-failed", values: {} };
	const label = provider?.label ?? record?.provider ?? "";
	if (provider?.removes !== true) {
		return { offered: false, ticked: false, textId: "ddns.delete.no-delete-call", values: { provider: label } };
	}
	if (record?.origin === "created") {
		const types = TYPES[record.ipVersion ?? "ipv4"] ?? "a";
		// an older row has no date: the text goes without it
		if (!record.originOn) {
			return {
				offered: true,
				ticked: true,
				textId: "ddns.delete.created-undated",
				values: { types, provider: label },
			};
		}
		return {
			offered: true,
			ticked: true,
			textId: "ddns.delete.created",
			values: { types, provider: label, date: record.originOn },
		};
	}
	return { offered: true, ticked: false, textId: "ddns.delete.not-created", values: { provider: label } };
}

const FAILURES = { "error.ddns-delete-changed": "changed", "error.ddns-delete-failed": "failed" };
// failures NPMpro names itself (the credential, a delete that stopped): failed, shown with their own text
const OWN_FAILURES = new Set(["error.ddns-delete-credential", "error.ddns-delete-not-finished"]);

/**
 * The outcome of a failed delete answer
 *
 * @param   {unknown}  error  what the request threw
 * @returns {{ kind: "changed"|"failed", message: string|undefined, provider: string|undefined, messageId?: string }|null}
 *          null for another error; messageId: the text of a failure NPMpro names itself
 */
export function deleteFailure(error) {
	const apiError = error?.payload?.error;
	const key = apiError?.message_i18n;
	const own = OWN_FAILURES.has(key);
	const kind = own ? "failed" : FAILURES[key];
	if (kind === undefined) return null;
	const found = { kind, message: apiError.message_values?.message, provider: apiError.message_values?.provider };
	return own ? { ...found, messageId: key } : found;
}

/**
 * The buttons of the delete question after a failure, besides Cancel: Remove only NPMpro's row always, Try again only
 * when the provider failed (a value changed at the provider stays changed on every try)
 *
 * @param   {{ kind: "changed"|"failed" }|null}  failure
 * @returns {Array<"forget"|"retry">}
 */
export function failureActions(failure) {
	if (!failure) return [];
	return failure.kind === "failed" ? ["forget", "retry"] : ["forget"];
}

/**
 * The text of a failed delete
 *
 * @param   {{ kind: "changed"|"failed", message?: string, provider?: string, messageId?: string }}  failure
 * @returns {{ id: string, values: Object }}
 */
export function failureText(failure) {
	if (failure.kind === "changed") return { id: "ddns.delete.changed", values: {} };
	if (failure.messageId) return { id: failure.messageId, values: {} };
	return { id: "ddns.delete.failed", values: { provider: failure.provider, message: failure.message ?? "" } };
}

/**
 * Which toast a finished delete shows: "at-provider" only when something was deleted there (a record that never wrote
 * anything goes without a provider call), else the plain one
 *
 * @param   {boolean}  atProvider  the delete was asked with at_provider
 * @param   {Object}   answer      the answer (camelCase)
 * @returns {"at-provider"|"plain"}
 */
export function deleteDoneToast(atProvider, answer) {
	return atProvider && (answer?.atProvider?.results?.length ?? 0) > 0 ? "at-provider" : "plain";
}
