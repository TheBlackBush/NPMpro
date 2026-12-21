/**
 * The rules of the host windows (redirection hosts, 404 hosts, streams, and the TLS tab every host window shares) on
 * React Hook Form: their starting values, their validate functions, what a TLS choice changes and hides, and the
 * request a save sends. Pure, so node --test checks them without a DOM.
 */
import { dnsChallengeRules } from "./CertificateForms.js";
import { fieldsValidate, mergeErrors } from "./HookForm.js";
import { wantedFromForm } from "./HostDnsRecords.js";
import { DNS_TAB } from "./HostDnsTab.js";
import { tagsError } from "./HostTags.js";
import { placeDefaults, placeErrors, placePayload } from "./LandingPageForms.js";
import { ACCESS_LISTS, CERTIFICATES, hasPermission, VIEW } from "./Permissions.js";
import {
	RATE_LIMIT_FIELDS,
	rateLimitDefaults,
	rateLimitErrors,
	rateLimitPayload,
	STREAM_RATE_LIMIT_FIELDS,
	streamRateLimitDefaults,
	streamRateLimitErrors,
	streamRateLimitPayload,
} from "./RateLimit.js";
import { clonedServers, LB_FIELDS, lbDefaults, lbPayload, serverErrors } from "./UpstreamServers.js";
import { HOST_PATTERN } from "./ValidationRules.js";

// the backend's rules (schema/components/stream-object.json), plus the port range
const SINGLE_PORT = /^[0-9]{1,5}$/u;
const PORT_RANGE = /^(?<from>[0-9]{1,5})(?:-(?<to>[0-9]{1,5}))?$/u;
const isPort = (text) => text !== undefined && Number(text) >= 1 && Number(text) <= 65535;
// a proxy target: a host with an optional /path (schema/components/proxy-host-object.json)
const FORWARD_HOST = /^[^\s/;{}"'\\#]{0,253}(?:\/[^\s;{}"'\\#]*)?$/u;

/**
 * The fields of a certificate request (certificate "new"), with their starting values. They only exist in the
 * request while a certificate is requested (requestValues).
 */
export const CERTIFICATE_REQUEST_DEFAULTS = Object.freeze({
	npmproReuseKey: false,
	npmproDnsChallenge: false,
	npmproDnsProvider: "",
	npmproDnsCredentialId: null,
	npmproPropagationSeconds: 0,
});

// the fields of a certificate request that come before and after a stream's domain names
const REQUEST_BEFORE_DOMAINS = ["npmproReuseKey", "npmproDnsChallenge"];
const REQUEST_AFTER_DOMAINS = ["npmproDnsProvider", "npmproDnsCredentialId", "npmproPropagationSeconds"];
const TLS_TAB_HEAD = [
	"certificateId",
	"npmproMtlsCertificateId",
	"npmproMtlsVerifyClientOptional",
	"npmproMtlsBypassAuthRequest",
	"sslForced",
	"npmproHttp3Support",
	"hstsEnabled",
	"hstsSubdomains",
	...REQUEST_BEFORE_DOMAINS,
];

/**
 * The fields of the TLS tab of a host window (SSLCertificateField and SSLOptionsFields), in the order they show, so a
 * refused save focuses the first error top to bottom: the certificate, the mTLS CA certificate and switches, the HTTPS
 * options, the certificate request
 */
export const TLS_TAB_FIELDS = Object.freeze([...TLS_TAB_HEAD, ...REQUEST_AFTER_DOMAINS]);

// a stream's TLS tab: its domain names belong to a requested certificate, between the DNS challenge and its box
const STREAM_TLS_TAB_FIELDS = Object.freeze([...TLS_TAB_HEAD, "domainNames", ...REQUEST_AFTER_DOMAINS]);

/**
 * The Advanced tab of a host window, after the other tabs: the raw nginx configs (the group is on the Details tab)
 *
 * @param   {...string} configs  the fields of the nginx configs, in the order shown
 * @returns {Object}
 */
export const advancedTab = (...configs) =>
	Object.freeze({ id: "advanced", labelId: "domains.advanced", fields: configs });

/**
 * The title of a host or access list window: View for a user who may only view the section, Edit for a saved item
 * (or one saved while the window stayed open), Add otherwise
 *
 * @param   {Object}  options
 * @param   {boolean} options.editing   a saved item, not a clone
 * @param   {boolean} options.readOnly  the user may not manage the section
 * @returns {string}  the translation id, with {object}
 */
export const windowTitleId = ({ editing, readOnly }) => {
	if (readOnly) return "object.view";
	return editing ? "object.edit" : "object.add";
};

// the DNS challenge box: provider, credential, propagation time
const DNS_FIELDS = ["npmproDnsProvider", "npmproDnsCredentialId", "npmproPropagationSeconds"];

const without = (values, names) => Object.fromEntries(Object.entries(values).filter(([key]) => !names.includes(key)));

/**
 * The flags of a host window's DomainNamesField (wildcards, hints, the certificate's domain rules): a requested
 * certificate checks the domains as certificate names, with wildcards only over the DNS challenge. A stream (forHttp
 * false) shows the field only for a requested certificate, always with wildcards.
 *
 * @param   {Object}  values
 * @param   {Object}  [options]
 * @param   {boolean} [options.forHttp]  false for a stream
 * @returns {{ isWildcardPermitted: boolean, dnsProviderWildcardSupported: boolean, forCertificate: boolean }}
 */
export function domainNamesOptions(values, { forHttp = true } = {}) {
	if (!forHttp) return { isWildcardPermitted: true, dnsProviderWildcardSupported: true, forCertificate: true };
	const forCertificate = values.certificateId === "new";
	return {
		isWildcardPermitted: !forCertificate || Boolean(values.npmproDnsChallenge),
		dnsProviderWildcardSupported: true,
		forCertificate,
	};
}

/**
 * The rule of the domain names for the flags of domainNamesOptions
 *
 * @param   {Object} rules    createValidations(intl)
 * @param   {Object} options  domainNamesOptions(...)
 * @returns {Function}
 */
export const domainNamesRule = (rules, options) =>
	rules.validateDomains(options.isWildcardPermitted && options.dnsProviderWildcardSupported, options.forCertificate);

/**
 * The rules of the TLS tab: the domain names of a stream's requested certificate, the DNS challenge box while it
 * shows (a requested certificate over the DNS challenge)
 *
 * @param   {Object}  rules
 * @param   {Object}  values
 * @param   {Object}  [options]
 * @param   {boolean} [options.forHttp]
 * @returns {Object}  path -> rule
 */
export function tlsRules(rules, values, { forHttp = true } = {}) {
	if (values.certificateId !== "new") return {};
	return {
		...(forHttp ? {} : { domainNames: domainNamesRule(rules, domainNamesOptions(values, { forHttp })) }),
		...(values.npmproDnsChallenge ? dnsChallengeRules(rules, values) : {}),
	};
}

/**
 * The fields a change on the TLS tab sets: the changed field, plus what it turns off or on. No saved certificate
 * (none or a requested one): no mTLS CA; no certificate at all: (HTTP hosts) no HTTPS options; a certificate other
 * than a requested one: no request fields; a stream's requested certificate uses the DNS challenge; the DNS challenge
 * off empties its box; HTTPS off turns HSTS off; an mTLS CA without optional verification forces HTTPS (HTTP hosts).
 *
 * @param   {Object}  values   the form's values (getValues() once the changed field is set; the changes are laid
 *                             over them)
 * @param   {string}  name     certificateId, npmproMtlsCertificateId or a TLS switch
 * @param   {*}       value
 * @param   {Object}  [options]
 * @param   {boolean} [options.forHttp]
 * @returns {Object}  name -> value, the changed field first
 */
export function tlsChanges(values, name, value, { forHttp = true } = {}) {
	const changes = { [name]: value };
	if (name === "certificateId") {
		if (!(value > 0)) {
			changes.npmproMtlsCertificateId = 0;
			changes.npmproMtlsVerifyClientOptional = false;
		}
		if (forHttp && !value) {
			Object.assign(changes, {
				sslForced: false,
				npmproHttp3Support: false,
				hstsEnabled: false,
				hstsSubdomains: false,
			});
		}
		if (value !== "new") Object.assign(changes, CERTIFICATE_REQUEST_DEFAULTS);
		else if (!forHttp) changes.npmproDnsChallenge = true;
	}
	if (name === "npmproMtlsCertificateId" && !(value > 0)) changes.npmproMtlsVerifyClientOptional = false;
	if (name === "npmproDnsChallenge" && !value) {
		Object.assign(changes, without(CERTIFICATE_REQUEST_DEFAULTS, ["npmproReuseKey", "npmproDnsChallenge"]));
	}
	if (name === "sslForced" && !value) Object.assign(changes, { hstsEnabled: false, hstsSubdomains: false });
	if (name === "hstsEnabled" && !value) changes.hstsSubdomains = false;
	const next = { ...values, ...changes };
	if (forHttp && next.npmproMtlsCertificateId > 0 && !next.npmproMtlsVerifyClientOptional && !next.sslForced) {
		changes.sslForced = true;
	}
	return changes;
}

/**
 * The TLS fields with rules that the values do not show (their messages go): a stream's certificate domain names
 * without a requested certificate, the DNS challenge box without a requested certificate over the DNS challenge
 *
 * @param   {Object}  values
 * @param   {Object}  [options]
 * @param   {boolean} [options.forHttp]
 * @returns {string[]}
 */
export function hiddenTlsFields(values, { forHttp = true } = {}) {
	const requested = values.certificateId === "new";
	return [
		...(!forHttp && !requested ? ["domainNames"] : []),
		...(requested && values.npmproDnsChallenge ? [] : DNS_FIELDS),
	];
}

/**
 * The values without the request fields a save does not send: all of them without a requested certificate, the DNS
 * challenge box without the DNS challenge, the host record option until the DNS tab was touched
 *
 * @param   {Object} values
 * @returns {Object}
 */
export function requestValues(values) {
	return withDnsRecords(values, tlsRequestValues(values));
}

function tlsRequestValues(values) {
	if (values.certificateId !== "new") return without(values, Object.keys(CERTIFICATE_REQUEST_DEFAULTS));
	return values.npmproDnsChallenge ? values : without(values, DNS_FIELDS);
}

// the host record option: left out until the DNS tab was touched, else the ticked names (wantedFromForm)
function withDnsRecords(values, request) {
	if (!("npmproDnsRecords" in request)) return request;
	const rest = without(request, ["npmproDnsRecords"]);
	const wanted = wantedFromForm(values);
	return wanted === undefined ? rest : { ...rest, npmproDnsRecords: wanted };
}

/**
 * The message of a forward host (the backend's rules: required, no whitespace or nginx syntax characters): a
 * redirection host's domain or a stream's host up to 253 characters; a proxy host's or a location's target (proxy)
 * up to 255 with an optional /path, and none for the "empty" scheme
 *
 * @param   {Object}  rules    createValidations(intl)
 * @param   {*}       value
 * @param   {Object}  [options]
 * @param   {boolean} [options.proxy]   a proxy host or location target
 * @param   {string}  [options.scheme]  the proxy target's forward scheme
 * @returns {string|undefined}
 */
export function forwardHostError(rules, value, { proxy = false, scheme } = {}) {
	if (!proxy) {
		return rules.validateText({ required: true, max: 253, pattern: HOST_PATTERN, messageId: "error.invalid-host" })(
			value,
		);
	}
	if (scheme === "empty") return;
	const host = String(value ?? "").trim();
	if (host === "") return rules.message("error.required");
	if (host.length > 255 || !FORWARD_HOST.test(host)) return rules.message("error.invalid-host");
}

/**
 * A clone's starting values: the source's values with the fields that must be unique emptied (the backend refuses a
 * domain name an enabled host already uses; nginx refuses a second stream on the same port) and, for a non-admin, the
 * raw nginx config left out (admin-only: the backend refuses a non-admin who sets it)
 *
 * @param   {Object}   values
 * @param   {Object}   rule
 * @param   {Object}   rule.empty         the fields that must be unique, with their empty value
 * @param   {string[]} rule.configFields  the raw nginx config fields
 * @param   {Object}   [options]
 * @param   {boolean}  [options.isClone]
 * @param   {boolean}  [options.isAdmin]
 * @returns {Object}
 */
export function cloneValues(values, { empty, configFields }, { isClone = false, isAdmin = false } = {}) {
	if (!isClone) return values;
	const cloned = { ...values, ...empty };
	if (!isAdmin) for (const name of configFields) cloned[name] = "";
	return cloned;
}

/**
 * What a clone of each host type empties and which raw nginx config a non-admin's clone leaves out (cloneValues)
 */
export const CLONE_RULES = Object.freeze({
	redirectionHost: { empty: { domainNames: [] }, configFields: ["advancedConfig"] },
	deadHost: { empty: { domainNames: [] }, configFields: ["advancedConfig"] },
	stream: { empty: { incomingPort: "" }, configFields: ["npmproAdvancedConfig"] },
});

/**
 * The starting values of a redirection host (a new one has the defaults of useRedirectionHost), in the window's order;
 * a clone's as cloneValues makes them
 *
 * @param   {Object}  data
 * @param   {Object}  [options]
 * @param   {boolean} [options.isClone]
 * @param   {boolean} [options.isAdmin]
 * @returns {Object}
 */
export const redirectionHostDefaults = (data, options) =>
	cloneValues(
		{
			domainNames: data.domainNames,
			npmproDescription: data.npmproDescription ?? "",
			forwardScheme: data.forwardScheme,
			forwardDomainName: data.forwardDomainName,
			forwardHttpCode: data.forwardHttpCode,
			preservePath: data.preservePath,
			certificateId: data.certificateId,
			npmproMtlsCertificateId: data.npmproMtlsCertificateId,
			npmproMtlsVerifyClientOptional: data.npmproMtlsVerifyClientOptional,
			sslForced: data.sslForced,
			npmproHttp3Support: data.npmproHttp3Support,
			hstsEnabled: data.hstsEnabled,
			hstsSubdomains: data.hstsSubdomains,
			...CERTIFICATE_REQUEST_DEFAULTS,
			...rateLimitDefaults(data),
			advancedConfig: data.advancedConfig,
			npmproDirectory: data.npmproDirectory,
			npmproTags: data.npmproTags ?? [],
		},
		CLONE_RULES.redirectionHost,
		options,
	);

/**
 * The tabs of the redirection host window (ModalTabs)
 */
export const REDIRECTION_HOST_TABS = Object.freeze([
	{
		id: "details",
		labelId: "column.details",
		fields: [
			"domainNames",
			"npmproDescription",
			"forwardScheme",
			"forwardDomainName",
			"forwardHttpCode",
			"npmproDirectory",
			"npmproTags",
			"preservePath",
		],
	},
	{ id: "tls", labelId: "column.ssl", fields: TLS_TAB_FIELDS },
	DNS_TAB,
	advancedTab(...RATE_LIMIT_FIELDS, "advancedConfig"),
]);

/**
 * Redirection host: the domain names, the forward domain (required, at most 253, the backend's host rule), the TLS tab
 */
export const redirectionHostValidate = (rules) =>
	fieldsValidate(
		(values) => ({
			domainNames: domainNamesRule(rules, domainNamesOptions(values)),
			npmproDescription: rules.validateString(0, 255),
			npmproTags: (value) => tagsError(rules, value),
			forwardDomainName: (value) => forwardHostError(rules, value),
			...tlsRules(rules, values),
		}),
		(values) => rateLimitErrors(rules, values),
	);

/**
 * The request of a redirection host: the request fields only for a requested certificate, the rate limit as the API
 * takes it
 *
 * @param   {Object} values
 * @returns {Object}
 */
export const redirectionHostPayload = (values) => ({ ...requestValues(values), ...rateLimitPayload(values) });

/**
 * The starting values of a 404 host; a clone's as cloneValues makes them
 *
 * @param   {Object}  data
 * @param   {Object}  [options]
 * @param   {boolean} [options.isClone]
 * @param   {boolean} [options.isAdmin]
 * @returns {Object}
 */
export const deadHostDefaults = (data, options) =>
	cloneValues(
		{
			domainNames: data.domainNames,
			npmproDescription: data.npmproDescription ?? "",
			certificateId: data.certificateId,
			npmproMtlsCertificateId: data.npmproMtlsCertificateId,
			npmproMtlsVerifyClientOptional: data.npmproMtlsVerifyClientOptional,
			sslForced: data.sslForced,
			npmproHttp3Support: data.npmproHttp3Support,
			hstsEnabled: data.hstsEnabled,
			hstsSubdomains: data.hstsSubdomains,
			...CERTIFICATE_REQUEST_DEFAULTS,
			...rateLimitDefaults(data),
			advancedConfig: data.advancedConfig,
			npmproDirectory: data.npmproDirectory,
			npmproTags: data.npmproTags ?? [],
			...placeDefaults("deadHost", data),
		},
		CLONE_RULES.deadHost,
		options,
	);

/**
 * The tabs of the 404 host window (ModalTabs)
 */
export const DEAD_HOST_TABS = Object.freeze([
	{
		id: "details",
		labelId: "column.details",
		fields: ["domainNames", "npmproDescription", "npmproDirectory", "npmproTags", "npmproPage", "npmproPageHtml"],
	},
	{ id: "tls", labelId: "column.ssl", fields: TLS_TAB_FIELDS },
	DNS_TAB,
	advancedTab(...RATE_LIMIT_FIELDS, "advancedConfig"),
]);

/**
 * 404 host: the domain names and the TLS tab
 */
export const deadHostValidate = (rules) =>
	fieldsValidate(
		(values) => ({
			domainNames: domainNamesRule(rules, domainNamesOptions(values)),
			npmproDescription: rules.validateString(0, 255),
			npmproTags: (value) => tagsError(rules, value),
			...tlsRules(rules, values),
		}),
		(values) => mergeErrors(placeErrors(rules, "deadHost", values), rateLimitErrors(rules, values)),
	);

/**
 * The request of a 404 host: its page html only for a custom page, the rate limit as the API takes it
 *
 * @param   {Object} values
 * @returns {Object}
 */
export const deadHostPayload = (values) => ({
	...placePayload("deadHost", requestValues(values)),
	...rateLimitPayload(values),
});

// the balancing fields of a stream; a clone by a non-admin drops the servers only an admin may keep
const clonedStreamLb = (data, dropAdminOnly) => {
	const values = lbDefaults(data);
	return { ...values, npmproServers: clonedServers(values.npmproServers, { dropAdminOnly }) };
};

/**
 * The starting values of a stream; its domain names only belong to a requested certificate; a clone's as cloneValues
 * makes them
 *
 * @param   {Object}  data
 * @param   {Object}  [options]
 * @param   {boolean} [options.isClone]
 * @param   {boolean} [options.isAdmin]
 * @returns {Object}
 */
export const streamDefaults = (data, options) =>
	cloneValues(
		{
			incomingPort: data.incomingPort,
			npmproDescription: data.npmproDescription,
			forwardingHost: data.forwardingHost,
			forwardingPort: data.forwardingPort,
			...clonedStreamLb(data, Boolean(options?.isClone) && !options?.isAdmin),
			tcpForwarding: data.tcpForwarding,
			udpForwarding: data.udpForwarding,
			npmproProxyTls: data.npmproProxyTls,
			npmproProxyProtocolForwarding: data.npmproProxyProtocolForwarding,
			certificateId: data.certificateId,
			npmproMtlsCertificateId: data.npmproMtlsCertificateId,
			npmproMtlsVerifyClientOptional: data.npmproMtlsVerifyClientOptional,
			npmproReuseKey: false,
			npmproDnsChallenge: false,
			domainNames: [],
			npmproDnsProvider: "",
			npmproDnsCredentialId: null,
			npmproPropagationSeconds: 0,
			npmproAdvancedConfig: data.npmproAdvancedConfig,
			npmproDirectory: data.npmproDirectory,
			npmproTags: data.npmproTags ?? [],
			...streamRateLimitDefaults(data),
		},
		CLONE_RULES.stream,
		options,
	);

/**
 * The tabs of the stream window (ModalTabs); the domain names of a requested certificate sit on the TLS tab
 */
export const STREAM_TABS = Object.freeze([
	{
		id: "details",
		labelId: "column.details",
		fields: [
			"incomingPort",
			"npmproDescription",
			"forwardingHost",
			"forwardingPort",
			...LB_FIELDS,
			"npmproDirectory",
			"npmproTags",
			"tcpForwarding",
			"udpForwarding",
			"npmproProxyTls",
			"npmproProxyProtocolForwarding",
		],
	},
	{ id: "tls", labelId: "column.ssl", fields: STREAM_TLS_TAB_FIELDS },
	advancedTab(...STREAM_RATE_LIMIT_FIELDS, "npmproAdvancedConfig"),
]);

// the backend's cap (lib/stream-rules.js): a range opens one socket per port
const STREAM_PORT_RANGE_MAX = 1000;

/**
 * Stream: the incoming port (a port or a range of at most 1000 ports; a saved range, savedIncomingPort, keeps
 * saving), the description (at most 255), the forward host, the forward port (a port, $server_port or empty), the
 * TLS tab
 */
export const streamValidate = (rules, { savedIncomingPort } = {}) =>
	fieldsValidate(
		(values) => ({
			incomingPort: (value) => {
				const text = String(value ?? "").trim();
				if (text === "") return rules.message("error.required");
				const match = PORT_RANGE.exec(text);
				const valid =
					match &&
					isPort(match.groups.from) &&
					(match.groups.to === undefined ||
						(isPort(match.groups.to) && Number(match.groups.from) <= Number(match.groups.to)));
				if (!valid) return rules.message("stream.incoming-port.invalid");
				const size =
					match.groups.to === undefined ? 1 : Number(match.groups.to) - Number(match.groups.from) + 1;
				// a stored range keeps saving, as in the backend
				if (size > STREAM_PORT_RANGE_MAX && text !== savedIncomingPort) {
					return rules.message("error.stream-port-range-too-wide");
				}
			},
			npmproDescription: rules.validateString(0, 255),
			npmproTags: (value) => tagsError(rules, value),
			forwardingHost: (value) => forwardHostError(rules, value),
			forwardingPort: (value) => {
				const text = String(value ?? "").trim();
				if (text === "" || text === "$server_port" || (SINGLE_PORT.test(text) && isPort(text))) return;
				return rules.message("stream.forward-port.invalid");
			},
			...tlsRules(rules, values, { forHttp: false }),
		}),
		(values) => mergeErrors(serverErrors(rules, values, "stream"), streamRateLimitErrors(rules, values)),
	);

/**
 * Whether "TLS to upstream" can be on: not with UDP, and not without a certificate (it would downgrade the stream to
 * plain text)
 *
 * @param   {Object} values
 * @returns {boolean}
 */
export const isProxyTlsPossible = (values) =>
	!values.udpForwarding && (values.certificateId === "new" || values.certificateId > 0);

/**
 * The fields a TCP or UDP switch sets: one of them stays on; UDP has no TLS and no certificate, and sends PROXY
 * protocol v2 only
 *
 * @param   {Object}  values
 * @param   {string}  name     tcpForwarding or udpForwarding
 * @param   {boolean} checked
 * @returns {Object}  name -> value, the switch first
 */
export function forwardingChanges(values, name, checked) {
	if (checked && name === "tcpForwarding") return { tcpForwarding: true };
	if (!checked && name === "udpForwarding") return { udpForwarding: false, tcpForwarding: true };
	return {
		[name]: checked,
		...(name === "tcpForwarding" ? { udpForwarding: true } : {}),
		...(values.npmproProxyProtocolForwarding === 1 ? { npmproProxyProtocolForwarding: 2 } : {}),
		npmproProxyTls: false,
		...tlsChanges(values, "certificateId", 0, { forHttp: false }),
	};
}

/**
 * The request of a stream: the domain names only for a requested certificate, TLS to upstream only where possible
 *
 * @param   {Object} values
 * @returns {Object}
 */
export const streamPayload = (values) => ({
	...requestValues(values),
	...lbPayload(values, "stream"),
	...streamRateLimitPayload(values),
	domainNames: values.certificateId === "new" ? values.domainNames : undefined,
	npmproProxyTls: values.npmproProxyTls && isProxyTlsPossible(values),
});

// a read that loaded, failed, or failed once and retries (the field it feeds shows its placeholder and error)
const querySettled = (query) => !query.isPending || query.failureCount > 0;

/**
 * Whether a host window can mount its form: the signed-in user and the DNS providers have settled, and the
 * certificates (and the access lists of the proxy host window) too for a user who may read them (a user without
 * that access does not wait behind the spinner for a read that fails)
 *
 * @param   {Object} queries
 * @param   {Object} queries.user           useUser("me")
 * @param   {Object} queries.certificates   useCertificates()
 * @param   {Object} queries.dnsProviders   useDnsProviders()
 * @param   {Object} [queries.accessLists]  useAccessLists(...), only for a window with access fields
 * @returns {boolean}
 */
export function tlsQueriesSettled({ user, certificates, dnsProviders, accessLists }) {
	if (!(querySettled(user) && querySettled(dnsProviders))) return false;
	const readSettled = (query, section) =>
		query === undefined ||
		querySettled(query) ||
		!hasPermission(section, VIEW, user.data?.permissions, user.data?.roles);
	return readSettled(certificates, CERTIFICATES) && readSettled(accessLists, ACCESS_LISTS);
}
