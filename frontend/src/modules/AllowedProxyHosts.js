import { filterOptions } from "./Combobox.js";
import { isAdmin } from "./Permissions.js";

// a long list is cut: several hundred rows are slow on a phone, and typing finds the rest
export const MAX_SHOWN_HOSTS = 100;

const hostOption = (host) => ({ value: host.id, label: (host.domainNames ?? []).join(", ") || `#${host.id}` });

/**
 * The proxy hosts of the picker that match the typed text, by name, at most MAX_SHOWN_HOSTS
 *
 * @param   {Object[]} hosts  useProxyHosts() rows
 * @param   {string}   query
 * @returns {{ options: Array<{ value: number, label: string }>, hidden: number }}
 */
export function allowedHostOptions(hosts, query) {
	const matching = filterOptions((hosts ?? []).map(hostOption), query, (option) => option.label).sort((a, b) =>
		a.label.localeCompare(b.label),
	);
	return { options: matching.slice(0, MAX_SHOWN_HOSTS), hidden: Math.max(0, matching.length - MAX_SHOWN_HOSTS) };
}

/**
 * The name of a chosen host on its chip; a host the list does not hold shows as "#id"
 *
 * @param   {Object[]} hosts
 * @param   {number}   id
 * @returns {string}
 */
export function allowedHostLabel(hosts, id) {
	const host = (hosts ?? []).find((item) => item.id === id);
	return host ? hostOption(host).label : `#${id}`;
}

/**
 * Whether the list of allowed proxy hosts applies to a user with these values: not an administrator, only created
 * items, and proxy hosts not hidden (the server empties the list otherwise)
 *
 * @param   {{ visibility: string, proxyHosts: string }} values
 * @param   {string[]} roles
 * @returns {boolean}
 */
export function takesAllowedHosts({ visibility, proxyHosts }, roles) {
	return !isAdmin(roles) && visibility === "user" && proxyHosts !== "hidden";
}

/**
 * The request of the permissions window. The list goes along only when its field is shown, so another save never
 * changes a stored list by accident.
 *
 * @param   {Object}   values  visibility, the six sections and allowedProxyHosts
 * @param   {string[]} roles
 * @returns {Object}
 */
export function permissionsPayload({ allowedProxyHosts, ...values }, roles) {
	return takesAllowedHosts(values, roles) ? { ...values, meta: { proxyHostIds: allowedProxyHosts } } : values;
}
