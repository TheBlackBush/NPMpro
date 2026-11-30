// What the delete question of a Dynamic DNS record offers (src/modals/DdnsDeleteModal.jsx): whether the box "Also
// delete it at the provider" is offered, whether it starts ticked and the text under it. Pure.

const TYPES = { ipv4: "a", ipv6: "aaaa", both: "both" };

/**
 * What the delete question offers for a record: whether the box is offered, whether it starts ticked, and the text
 *
 * @param   {Object}  record    the record (camelCase): kind, ipVersion, origin, originOn
 * @param   {Object}  provider  its entry of GET /nginx/ddns/providers (removes, label)
 * @returns {{ offered: boolean, ticked: boolean, textId: string, values: Object }}
 */
export function deleteChoice(record, provider) {
	if (record?.kind === "alias") return { offered: false, ticked: false, textId: "ddns.delete.alias", values: {} };
	const label = provider?.label ?? record?.provider ?? "";
	if (provider?.removes !== true) {
		return { offered: false, ticked: false, textId: "ddns.delete.no-delete-call", values: { provider: label } };
	}
	if (record?.origin === "created") {
		return {
			offered: true,
			ticked: true,
			textId: "ddns.delete.created",
			values: { types: TYPES[record.ipVersion ?? "ipv4"] ?? "a", provider: label, date: record.originOn ?? null },
		};
	}
	return { offered: true, ticked: false, textId: "ddns.delete.not-created", values: { provider: label } };
}

const FAILURES = { "error.ddns-delete-changed": "changed", "error.ddns-delete-failed": "failed" };

/**
 * The outcome of a failed delete answer
 *
 * @param   {unknown}  error  what the request threw
 * @returns {{ kind: "changed"|"failed", message: string|undefined, provider: string|undefined }|null} null for another error
 */
export function deleteFailure(error) {
	const apiError = error?.payload?.error;
	const kind = FAILURES[apiError?.message_i18n];
	if (kind === undefined) return null;
	return { kind, message: apiError.message_values?.message, provider: apiError.message_values?.provider };
}
