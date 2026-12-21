import { filterOptions } from "./Combobox.js";
import { displayDomain } from "./DnsDomainForms.js";

// The rules of the DNS credential window (modals/DnsCredentialModal.jsx): the bodies it sends, which Test result
// belongs to which values and the options of its domain pick list. Pure.

// the pick list shows at most this many zones; the rest is found by typing
export const MAX_SHOWN_ZONES = 100;

/**
 * The field group the window starts in: the one of the saved credential's set field, else the provider's first
 *
 * @param   {Object|undefined} provider    the provider with its fields and oneOf groups
 * @param   {Object|null}      credential  the saved credential, when it is of this provider
 * @returns {string}
 */
export function defaultGroup(provider, credential) {
	if (!provider?.oneOf?.length) {
		return "";
	}
	const saved = (credential?.fields ?? []).find((f) => f.isSet || f.value);
	const group = provider.fields?.find((f) => f.key === saved?.key)?.group;
	return group || provider.oneOf[0];
}

// fields of the active group, or the INI text when the credential is one (or the provider has no fields)
function valueFields(values, provider) {
	if (!provider?.fields || values.useIni) return { ini: values.ini };
	const activeGroup = provider.oneOf ? values.oneOfGroup : null;
	return {
		fields: provider.fields
			.filter((field) => !field.group || field.group === activeGroup)
			.map((field) => ({ key: field.key, value: values.fieldValues[field.key] ?? "" })),
	};
}

/**
 * The save body: { id?, name, provider, domains, fetchedDomains?, fields | ini }
 *
 * @param   {Object} values    the form values
 * @param   {string|number} id  "new" or the credential id
 * @param   {Object} provider  the chosen provider
 * @param   {Set<string>} [fetched]  the names picked from the provider's list
 * @returns {Object}
 */
export function toPayload(values, id, provider, fetched = new Set()) {
	const fetchedDomains = (values.domains ?? []).filter((name) => fetched.has(name));
	return {
		id: id === "new" ? undefined : id,
		name: values.name,
		provider: values.provider,
		domains: values.domains,
		...(fetchedDomains.length > 0 ? { fetchedDomains } : {}),
		...valueFields(values, provider),
	};
}

// the most domains a Test sends (the route's limit): it reads a record at the first of them its zone page lists
export const MAX_TEST_DOMAINS = 100;

/**
 * The body of Test and Load domains: provider and fields | ini, the id of a saved credential (a blank secret means
 * the stored one), the first MAX_TEST_DOMAINS domains for Test
 *
 * @param   {Object} values
 * @param   {string|number} id
 * @param   {Object} provider
 * @param   {{ domains?: boolean }} [options]
 * @returns {Object}
 */
export function valuesBody(values, id, provider, { domains = false } = {}) {
	return {
		...(id === "new" ? {} : { id }),
		provider: values.provider,
		...valueFields(values, provider),
		...(domains ? { domains: (values.domains ?? []).slice(0, MAX_TEST_DOMAINS) } : {}),
	};
}

/**
 * A text that changes when provider, group, fields or INI change: a Test result and a loaded list belong to one
 * signature
 *
 * @param   {Object} values
 * @returns {string}
 */
export function valuesSignature(values) {
	return JSON.stringify([values.provider, values.useIni, values.oneOfGroup, values.ini, values.fieldValues]);
}

/**
 * The pick list's options: at most MAX_SHOWN_ZONES of the zones matching the query, sorted by label
 *
 * @param   {{ zones?: Array<{ name: string, state: string, credentialName?: string|null }> }} answer
 * @param   {string} query
 * @returns {{ options: Object[], hidden: number }}  hidden: the matching zones left out
 */
export function pickOptions(answer, query) {
	const all = (answer?.zones ?? []).map((zone) => ({
		value: zone.name,
		label: displayDomain(zone.name),
		disabled: zone.state === "other",
		state: zone.state,
		credentialName: zone.credentialName ?? null,
	}));
	const matching = filterOptions(all, query, (option) => option.label).sort((a, b) => a.label.localeCompare(b.label));
	return { options: matching.slice(0, MAX_SHOWN_ZONES), hidden: Math.max(0, matching.length - MAX_SHOWN_ZONES) };
}

/**
 * The fetched set after the chips changed: only names still in the field stay fetched
 *
 * @param   {Set<string>} fetched
 * @param   {string[]} domains
 * @returns {Set<string>}
 */
export function keepFetched(fetched, domains) {
	const present = new Set(domains ?? []);
	return new Set([...fetched].filter((name) => present.has(name)));
}
