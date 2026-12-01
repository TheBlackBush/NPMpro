import { scrubSecrets } from "./errors.js";

// Deletes the A and AAAA a row last wrote, at its provider (item 16 D28): only a record whose value equals the one
// NPMpro wrote, "already gone" is done; one family at a time, stopping at the first failure. Each family found gone
// is cleared on the row at once (clear), so a later try deletes only what is left.

/** What a row says when a provider holds another value than the one NPMpro wrote (it is left there) */
const CHANGED_AT_PROVIDER = "The record at the provider holds another value now; NPMpro left it there";

const FAMILIES = [
	["A", "last_ipv4"],
	["AAAA", "last_ipv6"],
];

/** A provider whose records NPMpro may delete: read, write and remove, and zones */
const canDelete = (provider) =>
	provider !== null &&
	typeof provider?.read === "function" &&
	typeof provider?.write === "function" &&
	typeof provider?.remove === "function" &&
	provider.zoneless !== true;

/**
 * Deletes, at the provider, each address a row wrote, every family with its own value (a provider's record id of one
 * family is never handed to the other: none is passed). An address the provider holds another value for is kept
 * there (and on the row).
 *
 * @param   {Object}    options
 * @param   {Object}    options.row       { zone, name, last_ipv4, last_ipv6, meta }
 * @param   {Object}    options.provider  an updater with remove
 * @param   {Object}    options.fields    the credential's fields
 * @param   {String[]}  options.secrets   scrubbed from the message
 * @param   {Function}  options.fetch     the guarded provider fetch
 * @param   {Function}  options.clear     async (key) after a family is gone (last_ipv4 or last_ipv6)
 * @returns {Promise<{ results: Array<{ type, value, outcome }>, error: String|null }>}  outcome gone, changed or
 *          failed; error the scrubbed message of the first failure (the other families are not tried after it)
 */
const deleteAtProvider = async ({ row, provider, fields, secrets, fetch, clear }) => {
	const done = [];
	const { record_id: _recordId, ...meta } = row.meta ?? {};
	for (const [type, key] of FAMILIES) {
		const value = row[key];
		if (typeof value !== "string" || value === "") continue;
		let removed;
		try {
			removed = await provider.remove({ zone: row.zone, name: row.name, type, value, fields, fetch, meta });
		} catch (error) {
			done.push({ type, value, outcome: "failed" });
			return { results: done, error: scrubSecrets(error?.message ?? "The delete failed", secrets) };
		}
		const outcome = removed?.changed === true ? "changed" : "gone";
		done.push({ type, value, outcome });
		if (outcome === "gone") await clear(key);
	}
	return { results: done, error: null };
};

export { CHANGED_AT_PROVIDER, canDelete, deleteAtProvider, FAMILIES };
