import dnsPlugins from "../certbot/dns-plugins.json" with { type: "json" };

// DNS providers that left certbot/dns-plugins.json while certificates, DNS credentials, renewal confs and backups may
// still name them. Their rows and files stay as they are; what fails says why and what to do instead.

const MOVE =
	"Create a DNS credential for the provider that hosts the domain now, request a new certificate with it and delete the old one";

const REMOVED_PROVIDERS = {
	cloudxns: {
		authenticator: "dns-cloudxns",
		message: `The DNS provider CloudXNS was removed because the service is closed. ${MOVE}`,
	},
	googledomains: {
		authenticator: "dns-google-domains",
		message: `The DNS provider Google Domains was removed because the service is closed. ${MOVE}`,
	},
	dreamhost: {
		authenticator: "dns-dreamhost",
		message:
			"The old DNS provider DreamHost was removed because DreamHost closed the API it used. Create a new API key at DreamHost and a DNS credential with it for the provider DreamHost, request a new certificate and delete the old one",
	},
};

/** authenticators of an older plugin of a provider that is still listed: the name in a renewal conf to the provider */
const REPLACED_AUTHENTICATORS = { "dns-oci": "oci" };

/**
 * @param   {string} key  a stored provider key
 * @returns {?string}     why the provider is gone and what to do, null for a provider that was not removed
 */
const removedProviderMessage = (key) =>
	Object.hasOwn(REMOVED_PROVIDERS, key ?? "") ? REMOVED_PROVIDERS[key].message : null;

/**
 * @param   {string} key  a provider key that is not in dns-plugins.json
 * @returns {string}
 */
const missingProviderMessage = (key) => removedProviderMessage(key) ?? `Unknown DNS provider '${key}'`;

/** @returns {string[]} the authenticators an older NPMpro wrote into renewal confs and the current list lacks */
const formerAuthenticators = () => [
	...Object.values(REMOVED_PROVIDERS).map(({ authenticator }) => authenticator),
	...Object.keys(REPLACED_AUTHENTICATORS),
];

/**
 * The plugin that renews a certificate whose renewal conf still names the provider's older plugin
 *
 * @param   {string}  providerKey
 * @param   {string}  [authenticator]  of the renewal conf
 * @returns {?Object}  the provider's entry of dns-plugins.json, null when the conf needs no switch
 */
const replacementPlugin = (providerKey, authenticator) =>
	Object.hasOwn(REPLACED_AUTHENTICATORS, authenticator ?? "") &&
	REPLACED_AUTHENTICATORS[authenticator] === providerKey
		? dnsPlugins[providerKey]
		: null;

export {
	formerAuthenticators,
	missingProviderMessage,
	REPLACED_AUTHENTICATORS,
	removedProviderMessage,
	replacementPlugin,
};
