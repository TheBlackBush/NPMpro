// The rules of the DNS domain fields (Add domains, the DNS credential window's Domains line). normalizeDnsDomain is
// the twin of backend/lib/dns-domain-name.js: both tests run backend/test/fixtures/dns-domain-cases.json. Pure.

import { decodePunycode, isValidAceLabel, toAscii } from "./Punycode.js";

// the most names one save adds to a credential, typed and ticked together (the API's limit); the names the credential
// already holds do not count
export const MAX_NAMES = 100;
const MAX_NAME = 253;
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/u;
const TRAILING_DOT = /\.$/u;
const NOT_IN_A_NAME = /[\s/\\?#@:%[\]]/u;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/u;
const INVALID = Object.freeze({ error: "error.dns-domain-invalid" });

/**
 * @param   {unknown} input
 * @returns {{ name: string } | { error: string }}  error: the i18n key (error.dns-domain-*)
 */
export function normalizeDnsDomain(input) {
	if (typeof input !== "string") return INVALID;
	const trimmed = input.trim().replace(TRAILING_DOT, "");
	if (trimmed.includes("*")) return { error: "error.dns-domain-wildcard" };
	if (trimmed === "" || NOT_IN_A_NAME.test(trimmed) || IPV4.test(trimmed)) return INVALID;
	const ascii = toAscii(trimmed);
	if (ascii === "" || IPV4.test(ascii)) return INVALID;
	const labels = ascii.split(".");
	if (labels.length === 1 && LABEL.test(ascii)) return { error: "error.dns-domain-one-label" };
	if (ascii.length > MAX_NAME || labels.length < 2 || !labels.every((label) => LABEL.test(label))) return INVALID;
	// an xn-- label that does not decode to a real IDN label (xn--a.com), as the backend refuses it
	if (labels.some((label) => label.startsWith("xn--") && !isValidAceLabel(label))) return INVALID;
	return { name: ascii };
}

/**
 * A stored (ASCII) name as people write it: each xn-- label that decodes to a real IDN label shown in Unicode, every
 * other label as it is. Display only: storage, search, sorting and the API keep the ASCII form.
 *
 * @param   {string} name
 * @returns {string}
 */
export function displayDomain(name) {
	if (typeof name !== "string") return "";
	return name
		.split(".")
		.map((label) => (label.startsWith("xn--") && isValidAceLabel(label) ? decodePunycode(label.slice(4)) : label))
		.join(".");
}

/**
 * The entries of the names field in their stored form, each name once (Example.com next to example.com is one)
 *
 * @param   {string[]} entries
 * @returns {string[]}
 */
export const storedForm = (entries) => [...new Set(entries.map((entry) => normalizeDnsDomain(entry).name ?? entry))];

/**
 * The entered names the owner already keeps on another credential (the backend refuses the save for them)
 *
 * @param   {string[]}    names
 * @param   {Object}      context
 * @param   {number|null} context.credentialId  the credential being edited, null for a new one
 * @param   {number}      context.ownerUserId   the owner of that credential
 * @param   {Object[]}    [context.domains]     useDnsDomains(["credential"]) rows
 * @returns {Map<string, string>}  entered name -> the name of the credential that holds it
 */
export function takenNames(names, { credentialId, ownerUserId, domains }) {
	const held = new Map();
	for (const domain of domains ?? []) {
		if (domain.dnsCredentialId !== credentialId && domain.credential?.ownerUserId === ownerUserId) {
			held.set(domain.name, domain.credential.name);
		}
	}
	const taken = new Map();
	for (const name of names ?? []) {
		const stored = normalizeDnsDomain(name).name;
		if (stored && held.has(stored)) taken.set(name, held.get(stored));
	}
	return taken;
}

/**
 * The rule of a DnsDomainNamesField: at most MAX_NAMES new entries (the names the credential already holds do not
 * count), every entry a DNS domain, none on another credential of the owner. A stored entry (the names the credential
 * already holds) is never refused, as the backend keeps it on a save.
 *
 * @param   {Object}   rules     createValidations(intl)
 * @param   {Map}      taken     takenNames(...)
 * @param   {string[]} [stored]  the names saved on the credential
 * @returns {Function}           (values) => message | undefined
 */
export const dnsDomainNamesRule =
	(rules, taken, stored = []) =>
	(values) => {
		const kept = new Set(stored);
		const added = (values ?? []).filter((entry) => !(kept.has(entry) || kept.has(normalizeDnsDomain(entry).name)));
		if (added.length > MAX_NAMES) return rules.message("dns-domains.added-limit", { count: MAX_NAMES });
		for (const entry of values ?? []) {
			const { error } = kept.has(entry) ? {} : normalizeDnsDomain(entry);
			if (error) return rules.message(error, { domain: entry });
		}
		const [first] = [...taken];
		if (!first) return;
		const more = taken.size - 1;
		const named = { domain: first[0], credential: first[1] };
		return more > 0
			? rules.message("dns-domains.taken-more", { ...named, count: more })
			: rules.message("dns-domains.taken", named);
	};
