import dnsPlugins from "../../certbot/dns-plugins.json" with { type: "json" };
import { formerAuthenticators } from "../removed-dns-providers.js";

// The DNS providers of the older installations and the ones of this version. A provider is matched by the keys of its
// credential, not by its id alone: one id has stood for different plugins over the years.

const LINE_BREAK = /\r?\n/u;
// a key = value line, also one that is commented out (in the example of a plugin: another way to sign in)
const KEY_LINE = /^\s*(?<comment>[#;]\s*)?(?<key>[A-Za-z][\w.-]*)\s*=(?<rest>.*)$/u;

const RENAMED = { "ip-projects": "ipp" };
// [the provider's id, the id here, { old key: new key }]: taken when every key of the credential is in the list
const KEY_CHANGES = [
	[
		"beget",
		"beget-dns",
		{
			dns_beget_plugin_username: "dns_beget_plugin_username",
			dns_beget_plugin_password: "dns_beget_plugin_password",
		},
	],
	[
		"directadmin",
		"directadmin",
		{
			directadmin_url: "dns_directadmin_url",
			directadmin_username: "dns_directadmin_username",
			directadmin_password: "dns_directadmin_password",
		},
	],
	[
		"edgedns",
		"edgedns",
		{
			edgedns_client_token: "client_token",
			edgedns_client_secret: "client_secret",
			edgedns_access_token: "access_token",
			edgedns_host: "host",
			edgedns_account_key: "account_key",
		},
	],
];
// the same keys, but the new plugin wants another address in one of them
const TO_CHECK = new Set(["ispconfig"]);

const linesOf = (ini) =>
	String(ini ?? "")
		.split(LINE_BREAK)
		.map((text) => ({ text, match: KEY_LINE.exec(text) }));
const keysOf = (ini, { comments = false } = {}) =>
	linesOf(ini)
		.filter(({ match }) => match && (comments || !match.groups.comment))
		.map(({ match }) => match.groups.key);

const renameKeys = (ini, names) =>
	linesOf(ini)
		.map(({ text, match }) =>
			match && !match.groups.comment ? `${names[match.groups.key]} =${match.groups.rest}` : text,
		)
		.join("\n");

/**
 * @param   {string}  provider  the id in the older installation
 * @param   {string}  ini       the credential's text
 * @returns {{ provider: string, ini: string, state: "same" | "changed" | "check" | "other" | "missing" }}  other: the
 *          plugin here wants other values; missing: there is no such provider here
 */
const adaptCredential = (provider, ini) => {
	const keys = keysOf(ini);
	for (const [from, to, names] of KEY_CHANGES) {
		if (provider === from && keys.length > 0 && keys.every((key) => Object.hasOwn(names, key))) {
			return { provider: to, ini: renameKeys(ini, names), state: "changed" };
		}
	}
	const id = Object.hasOwn(RENAMED, provider) ? RENAMED[provider] : provider;
	if (!Object.hasOwn(dnsPlugins, id)) return { provider, ini, state: "missing" };
	const known = keysOf(dnsPlugins[id].credentials, { comments: true });
	// a credential without keys (a JSON key file) says nothing about the plugin
	const foreign = known.length > 0 ? keys.filter((key) => !known.includes(key)).length : 0;
	if (foreign > 0 && foreign === keys.length) return { provider: id, ini, state: "other" };
	// some keys fit: the renewal is kept, but it may not work as it did
	if (foreign > 0 || TO_CHECK.has(id)) return { provider: id, ini, state: "check" };
	return { provider: id, ini, state: id === provider ? "same" : "changed" };
};

/**
 * The authenticator the rebuilt renewal conf of a certificate names, null when it cannot renew here
 *
 * @param   {string}   authenticator  of the old conf
 * @param   {?Object}  credential     adaptCredential() of the certificate's DNS credential, null for an HTTP one
 */
const authenticatorFor = (authenticator, credential) => {
	if (!credential) return authenticator === "webroot" ? authenticator : null;
	if (credential.state === "missing" || credential.state === "other") return null;
	// a replaced plugin: the renewal itself switches it (lib/removed-dns-providers.js)
	if (formerAuthenticators().includes(authenticator)) return authenticator;
	return dnsPlugins[credential.provider].full_plugin_name;
};

export { adaptCredential, authenticatorFor };
