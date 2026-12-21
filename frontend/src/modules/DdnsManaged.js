// The rows the host record option makes in the Dynamic DNS list (backend/internal/host-dns-record.js): a record that
// belongs to a host is read-only here, and one whose delete at the provider failed (an orphan) can be deleted there
// again or forgotten. Pure; the list and the record window only draw it.

// the host_type of a record answer and the host window that edits it
import { dnsRecordInvalidations } from "./HostTypes.js";

const HOST_KINDS = { proxy_host: "proxy", redirection_host: "redirection", dead_host: "dead" };

/** Whether the record belongs to a host (made by the host record option) */
export const isManagedRecord = (record) => typeof record?.hostType === "string" && record.hostType !== "";

/** Whether the record is a host's record whose delete at the provider failed */
export const isOrphanRecord = (record) => isManagedRecord(record) && record.orphan === true;

/**
 * The host of a managed record, when the user may see it: its window type, id and label (the host's first name). A
 * record without a host_label (a host the user may not see) has none, so no link is offered.
 *
 * @param   {Object|null|undefined} record  a record of GET /nginx/ddns-records (camelCase)
 * @returns {{ type: "proxy"|"redirection"|"dead", id: number, label: string }|null}
 */
export function hostOfRecord(record) {
	if (!isManagedRecord(record)) return null;
	const type = HOST_KINDS[record.hostType];
	if (!type || !Number.isInteger(record.hostId) || typeof record.hostLabel !== "string" || record.hostLabel === "") {
		return null;
	}
	return { type, id: record.hostId, label: record.hostLabel };
}

/**
 * The menu items of a row, in order. A manual row keeps the whole menu; a managed row's Edit opens the window
 * view-only and it has no Disable or Delete; an orphan adds the two ways out, and so does a manual row kept by a
 * failed delete.
 *
 * @param   {Object} record  a record of the list (camelCase)
 * @param   {{ canManage: boolean }} rights  canManage: the user may edit this kind of record (Certificates manage; a
 *          custom record only for administrators)
 * @returns {string[]}  keys: edit, open-host, update-now, history, toggle, remove-at-provider, forget, delete,
 *          delete-retry, delete-row-only
 */
export function rowActionKeys(record, { canManage }) {
	if (!isManagedRecord(record)) {
		const keys = ["edit"];
		if (canManage && record.enabled) keys.push("update-now");
		keys.push("history");
		if (!canManage) return keys;
		keys.push("toggle");
		// a row kept by a failed delete at the provider: delete there again (not when the record was changed there),
		// or only here
		if (!record.enabled && record.deleteFailed) {
			if (record.deleteFailed !== "changed") keys.push("delete-retry");
			keys.push("delete-row-only");
		} else {
			keys.push("delete");
		}
		return keys;
	}
	const keys = ["edit"];
	if (hostOfRecord(record)) keys.push("open-host");
	if (canManage && record.enabled && !isOrphanRecord(record)) keys.push("update-now");
	keys.push("history");
	if (canManage && isOrphanRecord(record)) keys.push("remove-at-provider", "forget");
	return keys;
}

/** The window type of a managed record's host (proxy, redirection, dead), also when the user may not see the host */
export const hostKindOf = (record) => (isManagedRecord(record) ? (HOST_KINDS[record.hostType] ?? null) : null);

/**
 * The queries a change of a managed record's row (Delete at the provider again, Forget) makes stale: the host's item,
 * list, badge and checks, the Dynamic DNS list and the audit log. Empty for a manual record.
 *
 * @param   {Object|null|undefined} record  a record of the list (camelCase)
 * @returns {Array<Array<string|number>>}
 */
export function hostRecordInvalidations(record) {
	const type = hostKindOf(record);
	return type && Number.isInteger(record.hostId) ? dnsRecordInvalidations(type, record.hostId) : [];
}

/**
 * What Open host does: the function that opens the record's host window, none without a visible host
 *
 * @param   {Object|null|undefined} record
 * @param   {{ proxy: Function, redirection: Function, dead: Function }} windows  the host windows' show functions
 * @returns {(() => void)|null}
 */
export function hostOpener(record, windows) {
	const host = hostOfRecord(record);
	return host ? () => windows[host.type](host.id) : null;
}
