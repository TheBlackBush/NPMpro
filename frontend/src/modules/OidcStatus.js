/**
 * What the OIDC section tells before anything is saved: the callback URL of a Redirect domain and the connection
 * values that are still missing. Pure, so node --test checks them without a DOM.
 */

// the four values the backend needs before OIDC can be active (CONNECTION_KEYS in backend/lib/oidc-rules.js)
const CONNECTION_FIELDS = ["issuerUrl", "clientId", "clientSecret", "redirectDomain"];

/**
 * The address the provider redirects back to: the same rule as callbackUrl in backend/lib/oidc-rules.js (https, the
 * domain with its port as typed, /api/oidc/callback); empty without a domain
 *
 * @param   {string} redirectDomain  the Redirect domain field
 * @param   {string} [fallback]      the backend's value, used while the field is not a string
 * @returns {string}
 */
function oidcCallbackUrl(redirectDomain, fallback = "") {
	if (typeof redirectDomain !== "string") return fallback;
	const domain = redirectDomain.trim();
	return domain ? `https://${domain}/api/oidc/callback` : "";
}

/**
 * The connection fields without a value, in the order of the form: the backend counts OIDC as configured only when
 * all four are set (a secret that cannot be decrypted counts as missing)
 *
 * @param   {Object} data  GET /settings/oidc, camelized
 * @returns {string[]}  field names (issuerUrl, clientId, clientSecret, redirectDomain)
 */
function oidcMissingFields(data) {
	const set = {
		issuerUrl: Boolean(data.issuerUrl),
		clientId: Boolean(data.clientId),
		clientSecret: Boolean(data.clientSecretSet) && !data.secretError,
		redirectDomain: Boolean(data.redirectDomain),
	};
	return CONNECTION_FIELDS.filter((field) => !set[field]);
}

export { CONNECTION_FIELDS, oidcCallbackUrl, oidcMissingFields };
