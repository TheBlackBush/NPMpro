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

export { filterSuggestions, recordPrefill, SEARCH_FROM, suggestionsFor };
