import { providerFieldsOf } from "./DdnsProviderRules.js";

// Host names the server suggests keeping updated ({ name, zone, dnsCredentialId, credentialName }): the picking rules

/** The suggestions of the names a host has (compared without case), in the order of the host's names */
const suggestionsFor = (domainNames, suggestions) => {
	const wanted = (Array.isArray(domainNames) ? domainNames : []).map((name) => String(name).toLowerCase());
	const byName = new Map((suggestions ?? []).map((entry) => [entry.name.toLowerCase(), entry]));
	const found = [];
	for (const name of wanted) {
		const entry = byName.get(name);
		if (entry !== undefined && !found.includes(entry)) found.push(entry);
	}
	return found;
};

// the list shows a search field above this many suggestions
const SEARCH_FROM = 9;

/** The suggestions whose host name or credential name contains the text (without case); all of them for no text */
const filterSuggestions = (suggestions, query) => {
	const list = suggestions ?? [];
	const wanted = String(query ?? "")
		.trim()
		.toLowerCase();
	if (wanted === "") return list;
	return list.filter(
		(entry) =>
			entry.name.toLowerCase().includes(wanted) ||
			String(entry.credentialName ?? "")
				.toLowerCase()
				.includes(wanted),
	);
};

/** The values the record window starts with */
const recordPrefill = (suggestion) => ({ name: suggestion.name, credentialId: suggestion.dnsCredentialId });

const IP_VERSION_ORDER = ["ipv4", "ipv6", "both"];

/**
 * The credentials the rows use, with how many rows each has, by credential name
 *
 * @param   {Array<{ dnsCredentialId: number, credentialName: string }> | undefined}  rows
 * @returns {Array<{ credentialId: number, name: string, count: number }>}
 */
const keepAllCredentials = (rows) => {
	const found = new Map();
	for (const row of rows ?? []) {
		const entry = found.get(row.dnsCredentialId) ?? {
			credentialId: row.dnsCredentialId,
			name: row.credentialName,
			count: 0,
		};
		entry.count += 1;
		found.set(row.dnsCredentialId, entry);
	}
	return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
};

/**
 * The IP versions every record can take: those the provider of each used credential takes (the record window's own
 * rule); IPv4 alone while the credentials or providers are not known
 *
 * @param   {Array<{ dnsCredentialId: number }> | undefined}  rows
 * @param   {Array<{ id: number, provider: string }> | undefined}  credentials  the DNS credentials
 * @param   {Array<Object> | undefined}  providers  GET /nginx/ddns/providers
 * @returns {string[]}
 */
const keepAllIpVersions = (rows, credentials, providers) => {
	if (!(credentials && providers)) return ["ipv4"];
	let versions = IP_VERSION_ORDER;
	for (const { credentialId } of keepAllCredentials(rows)) {
		const credential = credentials.find((item) => item.id === credentialId);
		const provider = providers.find((item) => item.credentialProvider === credential?.provider);
		if (!provider) return ["ipv4"];
		const taken = providerFieldsOf(provider).ipVersions;
		versions = versions.filter((version) => taken.includes(version));
	}
	return versions;
};

/** The request of Keep all updated: the names of the rows and the chosen IP version */
const keepAllPayload = (rows, ipVersion) => ({ names: rows.map((row) => row.name), ipVersion });

/**
 * What the answer of Keep all updated says: the records added, the names that failed with their messages and how
 * many names were no longer suggestions
 *
 * @param   {{ created?: Array<Object>, failed?: Array<{ name: string, message: string }>, skipped?: string[] } | undefined}  answer
 * @returns {{ added: number, failed: Array<{ name: string, message: string }>, skipped: number }}
 */
const keepAllOutcome = (answer) => ({
	added: answer?.created?.length ?? 0,
	failed: answer?.failed ?? [],
	skipped: answer?.skipped?.length ?? 0,
});

export {
	filterSuggestions,
	keepAllCredentials,
	keepAllIpVersions,
	keepAllOutcome,
	keepAllPayload,
	recordPrefill,
	SEARCH_FROM,
	suggestionsFor,
};
