import { CERTIFICATE_LIST_EXPAND } from "./CertificateTabs.js";
import { forwardSummary, redirectionSummary, streamTarget } from "./Forward.js";
import { labelSearchText } from "./HostSearch.js";
import { HOST_TYPES } from "./HostTypes.js";
import { hostStatus, matchesSearch } from "./ListFilters.js";
import { ACCESS_LISTS, CERTIFICATES, hasPermission, VIEW } from "./Permissions.js";
import { serversSearchText } from "./UpstreamServers.js";

// What the search box of each list page compares, and what the header search (shell/PaletteResults.jsx) finds with the
// same texts. Pure, so node --test checks it.

const groupOf = (item) => item.npmproDirectory ?? "";

/** The text of a row its list search compares, per type: the list pages and the header search share these */
export const SEARCH_TEXT = Object.freeze({
	proxy: (item) =>
		`${item.domainNames.join(" ")} ${forwardSummary(item)} ${groupOf(item)} ${labelSearchText(item)} ${serversSearchText(item)}`,
	redirection: (item) =>
		`${item.domainNames.join(" ")} ${item.forwardDomainName} ${groupOf(item)} ${labelSearchText(item)}`,
	dead: (item) => `${item.domainNames.join(" ")} ${groupOf(item)} ${labelSearchText(item)}`,
	stream: (item) =>
		`${item.incomingPort} ${item.forwardingHost}:${item.forwardingPort} ${serversSearchText(item)} ${labelSearchText(item)} ${groupOf(item)}`,
	certificate: (item) => `${item.domainNames.join(" ")} ${item.niceName}`,
	accessList: (item) => item.name,
});

/** The expand list of the Access Lists page: part of its query key, so the header search shares its cache */
export const ACCESS_LIST_EXPAND = Object.freeze(["owner", "items", "clients", "npmpro_countries"]);

/** How many rows of one type the header search shows before "Show all" */
export const RESULTS_PER_TYPE = 5;

const domainNames = (item) => item.domainNames;
const nothing = () => "";

const hostType = (type, to, { names = domainNames, detail = nothing } = {}) => ({
	id: type,
	labelKey: HOST_TYPES[type].objects,
	section: HOST_TYPES[type].section,
	listKey: HOST_TYPES[type].listKey,
	expand: HOST_TYPES[type].expand,
	to,
	searchText: SEARCH_TEXT[type],
	names,
	detail,
	isDisabled: (item) => hostStatus(item) === "disabled",
});

/**
 * The types the header search finds, in menu order. names: what a row is called (the first one, or the one that
 * matches); detail: the grey text next to it; listKey and expand are the query key of the type's list page.
 */
export const SEARCH_TYPES = Object.freeze([
	hostType("proxy", "/nginx/proxy", { detail: forwardSummary }),
	hostType("redirection", "/nginx/redirection", { detail: redirectionSummary }),
	hostType("dead", "/nginx/404"),
	hostType("stream", "/nginx/stream", { names: (item) => [String(item.incomingPort)], detail: streamTarget }),
	{
		id: "certificate",
		labelKey: "certificates",
		section: CERTIFICATES,
		listKey: "certificates",
		expand: CERTIFICATE_LIST_EXPAND,
		to: "/certificates",
		searchText: SEARCH_TEXT.certificate,
		names: (item) => [item.niceName || item.domainNames?.[0] || `#${item.id}`],
		detail: nothing,
		isDisabled: () => false,
	},
	{
		id: "access-list",
		labelKey: "access-lists",
		section: ACCESS_LISTS,
		listKey: "access-lists",
		expand: ACCESS_LIST_EXPAND,
		to: "/access",
		searchText: SEARCH_TEXT.accessList,
		names: (item) => [item.name],
		detail: nothing,
		isDisabled: () => false,
	},
]);

/** The types whose list page the user may open */
export const searchTypesOf = (user) =>
	SEARCH_TYPES.filter(({ section }) => hasPermission(section, VIEW, user?.permissions, user?.roles));

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

// rank 0: a name starts with the text, 1: a name contains it, 2: another field does. The name that matches best is
// the one the row shows.
function resultOf(type, item, needle) {
	const names = type.names(item);
	const lower = names.map((name) => name.toLowerCase());
	const starts = lower.findIndex((name) => name.startsWith(needle));
	const contains = lower.findIndex((name) => name.includes(needle));
	const best = starts === -1 ? contains : starts;
	return {
		id: item.id,
		name: names[Math.max(best, 0)] ?? "",
		more: Math.max(names.length - 1, 0),
		detail: type.detail(item),
		disabled: type.isDisabled(item),
		rank: starts === -1 ? (contains === -1 ? 2 : 1) : 0,
	};
}

/**
 * The rows of a type that match, the same ones its list page finds: total counts all of them, items holds the first
 * ones (a name that starts with the text, a name that contains it, another field; equal ones by name)
 *
 * @param   {Object}   type     an entry of SEARCH_TYPES
 * @param   {Object[]} rows
 * @param   {string}   query
 * @param   {number}   [limit]
 * @returns {{ total: number, items: Array<{ id: number, name: string, more: number, detail: string, disabled: boolean }> }}
 */
export function findObjects(type, rows, query, limit = RESULTS_PER_TYPE) {
	const needle = query.trim().toLowerCase();
	if (needle === "") return { total: 0, items: [] };
	const found = rows
		.filter((item) => matchesSearch(item, needle, type.searchText))
		.map((item) => resultOf(type, item, needle))
		.sort((a, b) => a.rank - b.rank || collator.compare(a.name, b.name) || a.id - b.id);
	return { total: found.length, items: found.slice(0, limit) };
}

/** The list page of a type, filtered to a text */
export const listLink = (type, text) => `${type.to}?${new URLSearchParams({ q: text.trim() })}`;

/**
 * How many of the lists, in menu order, the palette shows: it stops before the first one still waiting for its first
 * answer, so no row is put above another one later (cmdk keeps the row it selected first, which Enter opens). A list
 * that failed at least once and retries does not hold back the ones below.
 *
 * @param   {Array<{ data: unknown, isError: boolean, failureCount: number }>} lists  query results
 * @returns {number}
 */
export function shownListCount(lists) {
	const first = lists.findIndex(({ data, isError, failureCount }) => !(data || isError) && failureCount === 0);
	return first === -1 ? lists.length : first;
}
