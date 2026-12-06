import assert from "node:assert/strict";
import { it } from "node:test";
import { createIntl } from "react-intl";
import en from "../../translations/ui/en.json" with { type: "json" };
import { fieldPaths } from "./HookForm.js";
import {
	CERTIFICATE_REQUEST_DEFAULTS,
	CLONE_RULES,
	cloneValues,
	DEAD_HOST_TABS,
	deadHostDefaults,
	deadHostPayload,
	deadHostValidate,
	domainNamesOptions,
	forwardHostError,
	forwardingChanges,
	hiddenTlsFields,
	isProxyTlsPossible,
	REDIRECTION_HOST_TABS,
	redirectionHostDefaults,
	redirectionHostPayload,
	redirectionHostValidate,
	requestValues,
	STREAM_TABS,
	streamDefaults,
	streamPayload,
	streamValidate,
	TLS_TAB_FIELDS,
	tlsChanges,
	tlsQueriesSettled,
	windowTitleId,
} from "./HostForms.js";
import { tabOfPath } from "./ModalTabs.js";
import { RATE_LIMIT_FIELDS, STREAM_RATE_LIMIT_FIELDS } from "./RateLimit.js";
import { LB_FIELDS, newServer } from "./UpstreamServers.js";
import { createValidations } from "./ValidationRules.js";

const rules = createValidations(createIntl({ locale: "en", messages: en }));
const DESCRIPTION_LIMIT = /255/u;

const newRedirection = {
	id: 0,
	domainNames: [],
	npmproDescription: "",
	forwardDomainName: "",
	preservePath: false,
	certificateId: 0,
	sslForced: false,
	advancedConfig: "",
	npmproDirectory: "",
	npmproTags: [],
	npmproMtlsCertificateId: 0,
	npmproMtlsVerifyClientOptional: false,
	npmproHttp3Support: false,
	forwardScheme: "$scheme",
	forwardHttpCode: 301,
	hstsEnabled: false,
	hstsSubdomains: false,
};

const newStream = {
	id: 0,
	incomingPort: "",
	forwardingHost: "",
	forwardingPort: "",
	tcpForwarding: true,
	udpForwarding: false,
	npmproProxyProtocolForwarding: 0,
	npmproProxyTls: false,
	npmproAdvancedConfig: "",
	npmproDirectory: "",
	npmproTags: [],
	npmproMtlsCertificateId: 0,
	npmproMtlsVerifyClientOptional: false,
	certificateId: 0,
	npmproDescription: "",
};

it("gives DomainNamesField the flags its rule uses: certificate names, wildcards only over DNS", () => {
	assert.deepEqual(domainNamesOptions({ certificateId: 0 }), {
		isWildcardPermitted: true,
		dnsProviderWildcardSupported: true,
		forCertificate: false,
	});
	assert.deepEqual(domainNamesOptions({ certificateId: "new", npmproDnsChallenge: false }), {
		isWildcardPermitted: false,
		dnsProviderWildcardSupported: true,
		forCertificate: true,
	});
	assert.deepEqual(domainNamesOptions({ certificateId: "new", npmproDnsChallenge: true }), {
		isWildcardPermitted: true,
		dnsProviderWildcardSupported: true,
		forCertificate: true,
	});
	assert.deepEqual(domainNamesOptions({ certificateId: 0 }, { forHttp: false }), {
		isWildcardPermitted: true,
		dnsProviderWildcardSupported: true,
		forCertificate: true,
	});
});

it("redirection host: the same errors as the Formik fields", () => {
	const validate = redirectionHostValidate(rules);
	const fresh = redirectionHostDefaults(newRedirection);
	assert.deepEqual(validate(fresh), { domainNames: "This is required", forwardDomainName: "This is required" });
	assert.deepEqual(validate({ ...fresh, domainNames: ["*.example.com"], forwardDomainName: "a b" }), {
		forwardDomainName: "Must not contain spaces or the characters ; { } \" ' \\ #",
	});
	assert.deepEqual(validate({ ...fresh, domainNames: ["example.com"], forwardDomainName: "x".repeat(254) }), {
		forwardDomainName: "Maximum length is 253 characters",
	});
	// a requested certificate: certificate names, wildcards only over DNS, then the DNS box
	const requested = {
		...fresh,
		domainNames: ["*.example.com"],
		forwardDomainName: "target.com",
		certificateId: "new",
	};
	assert.deepEqual(validate(requested), { domainNames: "Invalid domain: *.example.com" });
	assert.deepEqual(validate({ ...requested, npmproDnsChallenge: true }), { npmproDnsProvider: "This is required" });
	assert.deepEqual(
		validate({
			...requested,
			npmproDnsChallenge: true,
			npmproDnsProvider: "hetzner",
			npmproPropagationSeconds: 7201,
		}),
		{ npmproDnsCredentialId: "This is required", npmproPropagationSeconds: "Enter a whole number from 0 to 7200" },
	);
	assert.deepEqual(
		validate({ ...requested, npmproDnsChallenge: true, npmproDnsProvider: "hetzner", npmproDnsCredentialId: 3 }),
		{},
	);
});

it("404 host: the same errors as the Formik fields", () => {
	const validate = deadHostValidate(rules);
	const fresh = deadHostDefaults({ ...newRedirection, forwardDomainName: undefined });
	assert.deepEqual(validate(fresh), { domainNames: "This is required" });
	assert.deepEqual(validate({ ...fresh, domainNames: ["a b"] }), { domainNames: "Invalid domain: a b" });
	assert.deepEqual(validate({ ...fresh, domainNames: ["example.com"] }), {});
	assert.deepEqual(
		validate({ ...fresh, domainNames: ["example.com"], certificateId: "new", npmproDnsChallenge: true }),
		{
			npmproDnsProvider: "This is required",
		},
	);
});

it("stream: a new range spans at most 1000 ports, a saved one keeps saving", () => {
	const filled = { ...streamDefaults(newStream), incomingPort: "8000-8999", forwardingHost: "10.0.0.1" };
	assert.deepEqual(streamValidate(rules)(filled), {});
	const tooWide = { ...filled, incomingPort: "8000-9000" };
	assert.deepEqual(streamValidate(rules)(tooWide), {
		incomingPort: "A port range can span at most 1000 ports. Split a bigger range into several streams.",
	});
	assert.deepEqual(streamValidate(rules, { savedIncomingPort: "8000-9000" })(tooWide), {});
});

it("stream: the same errors as the Formik fields", () => {
	const validate = streamValidate(rules);
	const fresh = streamDefaults(newStream);
	assert.deepEqual(validate(fresh), { incomingPort: "This is required", forwardingHost: "This is required" });
	const filled = { ...fresh, incomingPort: "8080", forwardingHost: "10.0.0.1" };
	assert.deepEqual(validate(filled), {});
	assert.deepEqual(validate({ ...filled, incomingPort: "8000-8100", forwardingPort: "$server_port" }), {});
	// a stream group needs every port: the forward port and the extra server's
	const portless = validate({ ...filled, npmproServers: [{ ...newServer(), host: "10.0.0.2" }] });
	assert.deepEqual(portless.forwardingPort, "A stream server needs a port from 1 to 65535.");
	assert.deepEqual(portless.npmproServers, [{ port: "A stream server needs a port from 1 to 65535." }]);
	assert.deepEqual(
		validate({ ...filled, incomingPort: "70000", forwardingPort: "0", npmproDescription: "d".repeat(256) }),
		{
			incomingPort: "Enter a port from 1 to 65535 or a range such as 8000-8100",
			npmproDescription: "Maximum length is 255 characters",
			forwardingPort: "Enter a port from 1 to 65535, $server_port, or leave it empty",
		},
	);
	for (const incomingPort of ["9010-9000", "65530-65540", "0-10"]) {
		assert.deepEqual(validate({ ...filled, incomingPort }), {
			incomingPort: "Enter a port from 1 to 65535 or a range such as 8000-8100",
		});
	}
	assert.deepEqual(validate({ ...filled, incomingPort: "65535" }), {});
	// a requested certificate: its domain names with wildcards, the DNS challenge (always on for streams)
	assert.deepEqual(validate({ ...filled, certificateId: "new", npmproDnsChallenge: true }), {
		domainNames: "This is required",
		npmproDnsProvider: "This is required",
	});
	assert.deepEqual(
		validate({
			...filled,
			certificateId: "new",
			npmproDnsChallenge: true,
			domainNames: ["*.example.com"],
			npmproDnsProvider: "hetzner",
			npmproDnsCredentialId: 3,
		}),
		{},
	);
});

it("starts every window with complete values in the window's order", () => {
	assert.deepEqual(Object.keys(redirectionHostDefaults(newRedirection)), [
		"domainNames",
		"npmproDescription",
		"forwardScheme",
		"forwardDomainName",
		"forwardHttpCode",
		"preservePath",
		"certificateId",
		"npmproMtlsCertificateId",
		"npmproMtlsVerifyClientOptional",
		"sslForced",
		"npmproHttp3Support",
		"hstsEnabled",
		"hstsSubdomains",
		"npmproReuseKey",
		"npmproDnsChallenge",
		"npmproDnsProvider",
		"npmproDnsCredentialId",
		"npmproPropagationSeconds",
		...RATE_LIMIT_FIELDS,
		"advancedConfig",
		"npmproDirectory",
		"npmproTags",
	]);
	const stream = streamDefaults(newStream);
	assert.equal(
		Object.values(stream).some((value) => value === undefined),
		false,
	);
	assert.deepEqual(Object.keys(stream).slice(19, 25), [
		"npmproReuseKey",
		"npmproDnsChallenge",
		"domainNames",
		"npmproDnsProvider",
		"npmproDnsCredentialId",
		"npmproPropagationSeconds",
	]);
});

// the fields of the starting values that sit on no tab or on more than one
const misplacedFields = (tabs, values) =>
	fieldPaths(values).filter((path) => tabs.filter((tab) => tabOfPath([tab], path) !== null).length !== 1);

it("puts every field of the redirection host, 404 host and stream windows on exactly one tab, Advanced last", () => {
	assert.deepEqual(misplacedFields(REDIRECTION_HOST_TABS, redirectionHostDefaults(newRedirection)), []);
	assert.deepEqual(misplacedFields(DEAD_HOST_TABS, deadHostDefaults(newRedirection)), []);
	assert.deepEqual(misplacedFields(STREAM_TABS, streamDefaults(newStream)), []);
	for (const tabs of [REDIRECTION_HOST_TABS, DEAD_HOST_TABS, STREAM_TABS]) {
		const dns = tabs === STREAM_TABS ? [] : [["dns", "host-dns.tab", false]];
		assert.deepEqual(
			tabs.map((tab) => [tab.id, tab.labelId, Boolean(tab.end)]),
			[
				["details", "column.details", false],
				["tls", "column.ssl", false],
				...dns,
				["advanced", "domains.advanced", false],
			],
		);
	}
	// a stream's domain names belong to its requested certificate, a redirection host's to its details
	assert.equal(tabOfPath(STREAM_TABS, "domainNames"), "tls");
	assert.equal(tabOfPath(REDIRECTION_HOST_TABS, "domainNames"), "details");
	// a host record box with a message opens the DNS tab, right before Advanced
	assert.equal(tabOfPath(REDIRECTION_HOST_TABS, "npmproDnsRecords[0].reachConfirmed"), "dns");
	assert.equal(tabOfPath(DEAD_HOST_TABS, "npmproDnsRecords[1].reachConfirmed"), "dns");
	for (const tabs of [REDIRECTION_HOST_TABS, DEAD_HOST_TABS])
		assert.deepEqual(
			tabs.map((tab) => tab.id),
			["details", "tls", "dns", "advanced"],
		);
	assert.equal(tabOfPath(STREAM_TABS, "npmproAdvancedConfig"), "advanced");
	// the group sits on the Details tab of every host window (UX-03)
	for (const tabs of [REDIRECTION_HOST_TABS, DEAD_HOST_TABS, STREAM_TABS]) {
		assert.equal(tabOfPath(tabs, "npmproDirectory"), "details");
	}
	assert.equal(tabOfPath(DEAD_HOST_TABS, "npmproDnsCredentialId"), "tls");
});

it("keeps the tags on a clone, places them on the Details tab and refuses a bad one", () => {
	const tagged = { ...newRedirection, npmproTags: ["Lab"] };
	assert.deepEqual(redirectionHostDefaults(tagged, { isClone: true }).npmproTags, ["Lab"]);
	assert.deepEqual(streamDefaults({ ...newStream, npmproTags: ["Lab"] }, { isClone: true }).npmproTags, ["Lab"]);
	for (const tabs of [REDIRECTION_HOST_TABS, DEAD_HOST_TABS, STREAM_TABS]) {
		assert.equal(tabOfPath(tabs, "npmproTags"), "details");
	}
	const errors = redirectionHostValidate(rules)({
		...newRedirection,
		domainNames: ["a.example.com"],
		forwardDomainName: "b.example.com",
		npmproTags: ["a/b"],
	});
	assert.ok(errors.npmproTags);
});

it("sets what a certificate choice turns off, as the Formik certificate field did", () => {
	const values = {
		certificateId: "new",
		npmproMtlsCertificateId: 4,
		npmproMtlsVerifyClientOptional: true,
		sslForced: true,
		npmproHttp3Support: true,
		hstsEnabled: true,
		hstsSubdomains: true,
		npmproDnsChallenge: true,
		npmproDnsProvider: "hetzner",
	};
	assert.deepEqual(tlsChanges(values, "certificateId", 0), {
		certificateId: 0,
		npmproMtlsCertificateId: 0,
		npmproMtlsVerifyClientOptional: false,
		sslForced: false,
		npmproHttp3Support: false,
		hstsEnabled: false,
		hstsSubdomains: false,
		...CERTIFICATE_REQUEST_DEFAULTS,
	});
	assert.deepEqual(tlsChanges(values, "certificateId", 7), { certificateId: 7, ...CERTIFICATE_REQUEST_DEFAULTS });
	assert.deepEqual(tlsChanges({ certificateId: 0 }, "certificateId", "new"), {
		certificateId: "new",
		npmproMtlsCertificateId: 0,
		npmproMtlsVerifyClientOptional: false,
	});
	// a stream requests certificates over DNS only, and has no HTTPS options
	assert.deepEqual(tlsChanges({ certificateId: 0 }, "certificateId", "new", { forHttp: false }), {
		certificateId: "new",
		npmproMtlsCertificateId: 0,
		npmproMtlsVerifyClientOptional: false,
		npmproDnsChallenge: true,
	});
});

it("sets what a TLS switch or the mTLS certificate turns off or on, as the Formik TLS fields did", () => {
	assert.deepEqual(tlsChanges({}, "npmproDnsChallenge", false), {
		npmproDnsChallenge: false,
		npmproDnsProvider: "",
		npmproDnsCredentialId: null,
		npmproPropagationSeconds: 0,
	});
	assert.deepEqual(tlsChanges({}, "sslForced", false), {
		sslForced: false,
		hstsEnabled: false,
		hstsSubdomains: false,
	});
	assert.deepEqual(tlsChanges({}, "hstsEnabled", false), { hstsEnabled: false, hstsSubdomains: false });
	assert.deepEqual(tlsChanges({}, "npmproReuseKey", true), { npmproReuseKey: true });
	// an mTLS certificate without optional verification forces HTTPS on HTTP hosts
	const withCertificate = { certificateId: 3, npmproMtlsCertificateId: 0, sslForced: false };
	assert.deepEqual(tlsChanges(withCertificate, "npmproMtlsCertificateId", 9), {
		npmproMtlsCertificateId: 9,
		sslForced: true,
	});
	assert.deepEqual(tlsChanges(withCertificate, "npmproMtlsCertificateId", 9, { forHttp: false }), {
		npmproMtlsCertificateId: 9,
	});
	assert.deepEqual(
		tlsChanges(
			{ ...withCertificate, npmproMtlsCertificateId: 9, npmproMtlsVerifyClientOptional: true },
			"npmproMtlsVerifyClientOptional",
			false,
		),
		{ npmproMtlsVerifyClientOptional: false, sslForced: true },
	);
	assert.deepEqual(tlsChanges({ ...withCertificate, npmproMtlsCertificateId: 9 }, "npmproMtlsCertificateId", 0), {
		npmproMtlsCertificateId: 0,
		npmproMtlsVerifyClientOptional: false,
	});
});

it("names the TLS fields with rules that a choice hides", () => {
	assert.deepEqual(hiddenTlsFields({ certificateId: 0 }), [
		"npmproDnsProvider",
		"npmproDnsCredentialId",
		"npmproPropagationSeconds",
	]);
	assert.deepEqual(hiddenTlsFields({ certificateId: "new", npmproDnsChallenge: false }), [
		"npmproDnsProvider",
		"npmproDnsCredentialId",
		"npmproPropagationSeconds",
	]);
	assert.deepEqual(hiddenTlsFields({ certificateId: "new", npmproDnsChallenge: true }), []);
	assert.deepEqual(hiddenTlsFields({ certificateId: 0 }, { forHttp: false }), [
		"domainNames",
		"npmproDnsProvider",
		"npmproDnsCredentialId",
		"npmproPropagationSeconds",
	]);
	assert.deepEqual(hiddenTlsFields({ certificateId: "new", npmproDnsChallenge: true }, { forHttp: false }), []);
});

it("sends the request fields only for a requested certificate, the DNS box only over DNS", () => {
	const values = { domainNames: ["a.com"], certificateId: 5, ...CERTIFICATE_REQUEST_DEFAULTS };
	assert.deepEqual(requestValues(values), { domainNames: ["a.com"], certificateId: 5 });
	assert.deepEqual(requestValues({ ...values, certificateId: "new", npmproReuseKey: true }), {
		domainNames: ["a.com"],
		certificateId: "new",
		npmproReuseKey: true,
		npmproDnsChallenge: false,
	});
	const dns = {
		...values,
		certificateId: "new",
		npmproDnsChallenge: true,
		npmproDnsProvider: "hetzner",
		npmproDnsCredentialId: 3,
	};
	assert.deepEqual(requestValues(dns), dns);
});

it("sends the host record option only after the DNS tab was touched, as the ticked names the host still has", () => {
	const values = { domainNames: ["a.com", "b.com"], certificateId: 5, ...CERTIFICATE_REQUEST_DEFAULTS };
	assert.deepEqual(requestValues(values), { domainNames: ["a.com", "b.com"], certificateId: 5 });
	assert.deepEqual(requestValues({ ...values, npmproDnsRecords: undefined }), {
		domainNames: ["a.com", "b.com"],
		certificateId: 5,
	});
	assert.deepEqual(requestValues({ ...values, npmproDnsRecords: [] }).npmproDnsRecords, []);
	assert.deepEqual(
		requestValues({ ...values, npmproDnsRecords: [{ name: "b.com", ipv6: true }, { name: "gone.com" }] })
			.npmproDnsRecords,
		[{ name: "b.com", ipv6: true }],
	);
});

it("stream: keeps TCP or UDP on and drops TLS and the certificate with UDP", () => {
	const values = { npmproProxyProtocolForwarding: 1, certificateId: "new", npmproMtlsCertificateId: 2 };
	const tlsOff = {
		npmproProxyTls: false,
		certificateId: 0,
		npmproMtlsCertificateId: 0,
		npmproMtlsVerifyClientOptional: false,
		...CERTIFICATE_REQUEST_DEFAULTS,
	};
	assert.deepEqual(forwardingChanges(values, "tcpForwarding", false), {
		tcpForwarding: false,
		udpForwarding: true,
		npmproProxyProtocolForwarding: 2,
		...tlsOff,
	});
	assert.deepEqual(forwardingChanges({ ...values, npmproProxyProtocolForwarding: 0 }, "udpForwarding", true), {
		udpForwarding: true,
		...tlsOff,
	});
	assert.deepEqual(forwardingChanges(values, "udpForwarding", false), { udpForwarding: false, tcpForwarding: true });
	assert.deepEqual(forwardingChanges(values, "tcpForwarding", true), { tcpForwarding: true });
});

it("stream: the request has domain names only for a requested certificate, TLS only where possible", () => {
	const values = { ...streamDefaults(newStream), incomingPort: "80", forwardingHost: "h", npmproProxyTls: true };
	const saved = streamPayload(values);
	assert.equal(saved.domainNames, undefined);
	assert.equal(saved.npmproProxyTls, false);
	assert.equal("npmproDnsProvider" in saved, false);
	assert.equal(isProxyTlsPossible({ certificateId: 3, udpForwarding: false }), true);
	assert.equal(isProxyTlsPossible({ certificateId: 3, udpForwarding: true }), false);
	const requested = streamPayload({
		...values,
		certificateId: "new",
		npmproDnsChallenge: true,
		domainNames: ["a.com"],
		npmproDnsProvider: "hetzner",
		npmproDnsCredentialId: 3,
	});
	assert.deepEqual(requested.domainNames, ["a.com"]);
	assert.equal(requested.npmproProxyTls, true);
	assert.equal(requested.npmproDnsCredentialId, 3);
});

it("checks a forward host with one rule: up to 253 for a domain, a /path and 255 for a proxy target", () => {
	assert.equal(forwardHostError(rules, ""), "This is required");
	assert.equal(forwardHostError(rules, "example.com"), undefined);
	assert.equal(forwardHostError(rules, "x".repeat(254)), "Maximum length is 253 characters");
	assert.equal(forwardHostError(rules, "a;b"), "Must not contain spaces or the characters ; { } \" ' \\ #");
	assert.equal(forwardHostError(rules, " ", { proxy: true, scheme: "http" }), "This is required");
	assert.equal(forwardHostError(rules, "", { proxy: true, scheme: "empty" }), undefined);
	assert.equal(forwardHostError(rules, "10.0.0.1/app", { proxy: true, scheme: "http" }), undefined);
	assert.equal(
		forwardHostError(rules, "a/b/c d", { proxy: true, scheme: "http" }),
		"Must not contain spaces or the characters ; { } \" ' \\ #",
	);
	assert.equal(
		forwardHostError(rules, "x".repeat(256), { proxy: true, scheme: "path" }),
		"Must not contain spaces or the characters ; { } \" ' \\ #",
	);
});

it("tlsQueriesSettled: waits for the user and the DNS providers, the certificates only for a user who may read them", () => {
	const loaded = (data) => ({ isPending: false, failureCount: 0, data });
	const loading = { isPending: true, failureCount: 0, data: undefined };
	const retrying = { isPending: true, failureCount: 1, data: undefined };
	const admin = loaded({ roles: ["admin"], permissions: {} });
	const viewer = loaded({ roles: [], permissions: { certificates: "view" } });
	const noCertificates = loaded({ roles: [], permissions: { certificates: "hidden" } });
	const all = { user: admin, certificates: loaded([]), dnsProviders: loaded([]) };
	assert.equal(tlsQueriesSettled(all), true);
	assert.equal(tlsQueriesSettled({ ...all, user: loading }), false);
	assert.equal(tlsQueriesSettled({ ...all, dnsProviders: loading }), false);
	assert.equal(tlsQueriesSettled({ ...all, certificates: loading }), false);
	assert.equal(tlsQueriesSettled({ ...all, user: viewer, certificates: loading }), false);
	// no wait behind the spinner while a failed read retries, nor for a read the user may not make
	assert.equal(tlsQueriesSettled({ ...all, certificates: retrying }), true);
	assert.equal(tlsQueriesSettled({ ...all, dnsProviders: retrying }), true);
	assert.equal(tlsQueriesSettled({ ...all, user: noCertificates, certificates: loading }), true);
	// a user read that fails once counts as settled (no certificate permission known, so no wait); if it loads later as
	// a user who may read certificates that are still loading, the result turns false again: useTlsQueriesSettled
	// latches the first true, so the open form is not unmounted
	assert.equal(tlsQueriesSettled({ ...all, user: retrying, certificates: loading }), true);
	assert.equal(tlsQueriesSettled({ ...all, user: viewer, certificates: loading }), false);
});

it("tlsQueriesSettled: the proxy host window also waits for the access lists, only for a user who may read them", () => {
	const loaded = (data) => ({ isPending: false, failureCount: 0, data });
	const loading = { isPending: true, failureCount: 0, data: undefined };
	const retrying = { isPending: true, failureCount: 1, data: undefined };
	const admin = loaded({ roles: ["admin"], permissions: {} });
	const listViewer = loaded({ roles: [], permissions: { certificates: "view", accessLists: "view" } });
	const noLists = loaded({ roles: [], permissions: { certificates: "view", accessLists: "hidden" } });
	const all = { user: admin, certificates: loaded([]), dnsProviders: loaded([]), accessLists: loaded([]) };
	assert.equal(tlsQueriesSettled(all), true);
	assert.equal(tlsQueriesSettled({ ...all, accessLists: loading }), false);
	assert.equal(tlsQueriesSettled({ ...all, user: listViewer, accessLists: loading }), false);
	// a failed read that retries, or a read the user may not make, does not keep the window behind the spinner
	assert.equal(tlsQueriesSettled({ ...all, accessLists: retrying }), true);
	assert.equal(tlsQueriesSettled({ ...all, user: noLists, accessLists: loading }), true);
	// the other windows pass no access lists
	assert.equal(tlsQueriesSettled({ ...all, accessLists: undefined }), true);
});

it("the TLS tab lists its fields in the order they show: certificate, mTLS, HTTPS options, certificate request", () => {
	assert.deepEqual(TLS_TAB_FIELDS, [
		"certificateId",
		"npmproMtlsCertificateId",
		"npmproMtlsVerifyClientOptional",
		"npmproMtlsBypassAuthRequest",
		"sslForced",
		"npmproHttp3Support",
		"hstsEnabled",
		"hstsSubdomains",
		"npmproReuseKey",
		"npmproDnsChallenge",
		"npmproDnsProvider",
		"npmproDnsCredentialId",
		"npmproPropagationSeconds",
	]);
	const stream = STREAM_TABS.find((tab) => tab.id === "tls").fields;
	assert.deepEqual(
		stream.filter((name) => ["npmproDnsChallenge", "domainNames", "npmproDnsProvider"].includes(name)),
		["npmproDnsChallenge", "domainNames", "npmproDnsProvider"],
	);
	for (const tabs of [REDIRECTION_HOST_TABS, DEAD_HOST_TABS]) {
		assert.deepEqual(tabs.find((tab) => tab.id === "tls").fields, TLS_TAB_FIELDS);
	}
});

it("titles a window View for a user who may only view, Edit for a saved item, Add otherwise", () => {
	assert.equal(windowTitleId({ editing: true, readOnly: true }), "object.view");
	assert.equal(windowTitleId({ editing: false, readOnly: true }), "object.view");
	assert.equal(windowTitleId({ editing: true, readOnly: false }), "object.edit");
	assert.equal(windowTitleId({ editing: false, readOnly: false }), "object.add");
});

it("clone: empties what must be unique, keeps the rest, drops the raw nginx config only for a non-admin", () => {
	const redirection = {
		...newRedirection,
		id: 3,
		domainNames: ["a.example.com"],
		forwardDomainName: "b.example.com",
	};
	const withConfig = { ...redirection, advancedConfig: "add_header X-A 1;", npmproDirectory: "Lab" };
	assert.deepEqual(redirectionHostDefaults(withConfig), redirectionHostDefaults(withConfig, { isClone: false }));
	const byUser = redirectionHostDefaults(withConfig, { isClone: true });
	assert.deepEqual(byUser.domainNames, []);
	assert.equal(byUser.forwardDomainName, "b.example.com");
	assert.equal(byUser.npmproDirectory, "Lab");
	assert.equal(byUser.advancedConfig, "");
	assert.equal(
		redirectionHostDefaults(withConfig, { isClone: true, isAdmin: true }).advancedConfig,
		"add_header X-A 1;",
	);
	const dead = deadHostDefaults({ ...withConfig, domainNames: ["c.example.com"] }, { isClone: true, isAdmin: true });
	assert.deepEqual(dead.domainNames, []);
	assert.equal(dead.advancedConfig, "add_header X-A 1;");
	const stream = {
		...newStream,
		id: 4,
		incomingPort: "8080",
		forwardingHost: "10.0.0.1",
		npmproAdvancedConfig: "x;",
	};
	const streamClone = streamDefaults(stream, { isClone: true });
	assert.equal(streamClone.incomingPort, "");
	assert.equal(streamClone.forwardingHost, "10.0.0.1");
	assert.equal(streamClone.npmproAdvancedConfig, "");
	assert.deepEqual(Object.keys(streamClone), Object.keys(streamDefaults(stream)));
	// the source's values are never changed
	assert.deepEqual(withConfig.domainNames, ["a.example.com"]);
	// not a clone: the values as they are
	const plain = { incomingPort: "80" };
	assert.equal(cloneValues(plain, CLONE_RULES.stream), plain);
});

it("404 host: the Page field's default, tab, errors and payload", () => {
	assert.deepEqual(DEAD_HOST_TABS[0].fields.slice(-2), ["npmproPage", "npmproPageHtml"]);
	const fresh = deadHostDefaults({ ...newRedirection, forwardDomainName: undefined });
	assert.equal(fresh.npmproPage, "global");
	const validate = deadHostValidate(rules);
	const custom = { ...fresh, domainNames: ["example.com"], npmproPage: "custom" };
	assert.deepEqual(validate(custom), { npmproPageHtml: "This is required" });
	assert.deepEqual(validate({ ...custom, npmproPageHtml: "<p>x</p>" }), {});
	assert.equal(deadHostPayload({ ...custom, npmproPageHtml: "<p>x</p>" }).npmproPageHtml, "<p>x</p>");
	assert.equal("npmproPageHtml" in deadHostPayload({ ...custom, npmproPage: "npmpro" }), false);
});

it("keeps the description on a clone and places it on the Details tab of every host window", () => {
	const described = { ...newRedirection, npmproDescription: "Kitchen camera" };
	assert.equal(redirectionHostDefaults(described, { isClone: true }).npmproDescription, "Kitchen camera");
	assert.equal(deadHostDefaults(described, { isClone: true }).npmproDescription, "Kitchen camera");
	for (const tabs of [REDIRECTION_HOST_TABS, DEAD_HOST_TABS, STREAM_TABS]) {
		assert.equal(tabOfPath(tabs, "npmproDescription"), "details");
	}
	assert.equal(REDIRECTION_HOST_TABS[0].fields[1], "npmproDescription");
	assert.equal(DEAD_HOST_TABS[0].fields[1], "npmproDescription");
});

it("refuses a description over 255 characters in the redirection and 404 windows", () => {
	for (const validate of [redirectionHostValidate(rules), deadHostValidate(rules)]) {
		const errors = validate({
			...newRedirection,
			domainNames: ["a.example.com"],
			forwardDomainName: "b.example.com",
			npmproDescription: "x".repeat(256),
		});
		assert.match(errors.npmproDescription, DESCRIPTION_LIMIT);
	}
});

const streamBalanced = {
	...newStream,
	forwardingHost: "10.0.0.1",
	forwardingPort: "8081",
	npmproServers: [
		{ host: "10.0.0.2", port: 8081, weight: 2, maxFails: 1, failTimeout: 10, backup: false, down: false },
	],
	npmproLbMethod: "hash",
	npmproLbWeight: 3,
};

it("stream: the balancing fields have defaults, sit on the details tab and are sent as numbers", () => {
	const empty = streamDefaults(newStream);
	assert.deepEqual(empty.npmproServers, []);
	assert.equal(empty.npmproLbMethod, "round_robin");
	assert.equal(empty.npmproLbWeight, "1");
	for (const field of LB_FIELDS) assert.ok(STREAM_TABS[0].fields.includes(field), field);
	const values = { ...streamDefaults(streamBalanced), incomingPort: "80" };
	assert.equal(values.npmproServers[0].weight, "2");
	assert.equal(values.npmproLbWeight, "3");
	const payload = streamPayload(values);
	assert.equal(payload.npmproServers[0].weight, 2);
	assert.equal(payload.npmproServers[0].port, 8081);
	assert.equal(payload.npmproLbWeight, 3);
	// the hash of a stream is the client address, whatever the form holds
	assert.equal(payload.npmproLbMethod, "hash");
	assert.equal(payload.npmproLbHashKey, "$remote_addr");
	assert.equal(streamPayload({ ...values, npmproLbMethod: "least_conn", npmproLbHashKey: "x" }).npmproLbHashKey, "");
});

it("stream: a non-admin clone drops the unix: and $ servers", () => {
	const data = {
		...streamBalanced,
		npmproServers: [
			{ ...streamBalanced.npmproServers[0], host: "unix:/run/x.sock", port: 0 },
			{ ...streamBalanced.npmproServers[0], host: "a$b" },
			streamBalanced.npmproServers[0],
		],
	};
	const hosts = (options) => streamDefaults(data, options).npmproServers.map((server) => server.host);
	assert.deepEqual(hosts({ isClone: true, isAdmin: false }), ["10.0.0.2"]);
	assert.deepEqual(hosts({ isClone: true, isAdmin: true }), ["unix:/run/x.sock", "a$b", "10.0.0.2"]);
	assert.deepEqual(hosts({ isClone: false, isAdmin: false }), ["unix:/run/x.sock", "a$b", "10.0.0.2"]);
});

it("stream: the server rules (duplicate, $server_port, an empty port counts as no port)", () => {
	const validate = streamValidate(rules);
	const filled = { ...streamDefaults(streamBalanced), incomingPort: "80" };
	assert.deepEqual(validate(filled), {});
	const same = { ...filled, npmproServers: [{ ...filled.npmproServers[0], host: "10.0.0.1", port: "8081" }] };
	assert.deepEqual(validate(same).npmproServers[0].host, "Two servers have the same host and port: 10.0.0.1:8081.");
	// a first port that is empty or not a number compares as 0, in the backend too
	const noPort = { ...same, forwardingPort: "" };
	assert.equal(validate(noPort).npmproServers, undefined);
	const bothNoPort = { ...noPort, npmproServers: [{ ...same.npmproServers[0], port: "" }] };
	assert.equal(validate(bothNoPort).npmproServers[0].host, "Two servers have the same host and port: 10.0.0.1.");
	const variable = { ...filled, forwardingPort: "$server_port" };
	assert.equal(validate(variable).npmproServers[0].host, rules.message("error.upstream.server-port-variable"));
	assert.equal(validate({ ...variable, npmproServers: [], npmproLbMethod: "round_robin" }).npmproServers, undefined);
});

const storedLimit = {
	npmproRateLimitEnabled: true,
	npmproRateLimitRate: 5,
	npmproRateLimitUnit: "m",
	npmproRateLimitBurst: 12,
	npmproRateLimitExcess: "delay",
	npmproRateLimitDelay: 4,
	npmproRateLimitStatus: 503,
	npmproRateLimitDryRun: true,
	npmproRateLimitExclude: ["10.0.0.0/8", "192.0.2.1"],
	npmproRateLimitPrivate: true,
};
const limitValues = {
	npmproRateLimitEnabled: true,
	npmproRateLimitRate: "5",
	npmproRateLimitUnit: "m",
	npmproRateLimitBurst: "12",
	npmproRateLimitExcess: "delay",
	npmproRateLimitDelay: "4",
	npmproRateLimitStatus: "503",
	npmproRateLimitDryRun: true,
	npmproRateLimitExclude: "10.0.0.0/8\n192.0.2.1",
	npmproRateLimitPrivate: true,
};
const limitPayload = {
	...storedLimit,
	npmproRateLimitExclude: ["10.0.0.0/8", "192.0.2.1"],
};

it("starts the redirection and 404 windows with the stored rate limit as form text, a clone by a non-admin too", () => {
	for (const defaults of [redirectionHostDefaults, deadHostDefaults]) {
		const values = defaults({ ...newRedirection, ...storedLimit });
		for (const [key, value] of Object.entries(limitValues)) assert.deepEqual(values[key], value, key);
		const clone = defaults({ ...newRedirection, ...storedLimit }, { isClone: true, isAdmin: false });
		for (const [key, value] of Object.entries(limitValues)) assert.deepEqual(clone[key], value, key);
		assert.equal(defaults(newRedirection).npmproRateLimitEnabled, false);
	}
});

it("puts the rate limit fields first on the Advanced tab of the redirection and 404 windows", () => {
	for (const tabs of [REDIRECTION_HOST_TABS, DEAD_HOST_TABS]) {
		assert.deepEqual(tabs.at(-1).fields, [...RATE_LIMIT_FIELDS, "advancedConfig"]);
		assert.equal(tabOfPath(tabs, "npmproRateLimitDelay"), "advanced");
	}
});

it("sends the API values of the rate limit from the redirection and 404 windows", () => {
	const redirection = redirectionHostPayload({ ...redirectionHostDefaults(newRedirection), ...limitValues });
	const dead = deadHostPayload({ ...deadHostDefaults(newRedirection), ...limitValues });
	for (const payload of [redirection, dead]) {
		for (const [key, value] of Object.entries(limitPayload)) assert.deepEqual(payload[key], value, key);
		assert.equal("npmproReuseKey" in payload, false);
	}
});

it("refuses a bad delay of the redirection and 404 windows only while the limit is on", () => {
	for (const [validate, defaults] of [
		[redirectionHostValidate, redirectionHostDefaults],
		[deadHostValidate, deadHostDefaults],
	]) {
		const bad = { ...defaults({ ...newRedirection, forwardDomainName: "a.example.com" }), ...limitValues };
		bad.npmproRateLimitDelay = "99";
		const on = validate(rules)(bad);
		assert.ok(on.npmproRateLimitDelay, "on");
		assert.equal(validate(rules)({ ...bad, npmproRateLimitEnabled: false }).npmproRateLimitDelay, undefined);
	}
});

it("stream: starts with the connection limit, puts it first on the Advanced tab and sends it", () => {
	const stored = {
		...newStream,
		npmproRateLimitEnabled: true,
		npmproRateLimitConnections: 25,
		npmproRateLimitDryRun: true,
	};
	const values = streamDefaults(stored);
	assert.equal(values.npmproRateLimitEnabled, true);
	assert.equal(values.npmproRateLimitConnections, "25");
	assert.equal(values.npmproRateLimitDryRun, true);
	assert.equal(streamDefaults(newStream).npmproRateLimitConnections, "10");
	assert.deepEqual(STREAM_TABS.at(-1).fields, [...STREAM_RATE_LIMIT_FIELDS, "npmproAdvancedConfig"]);
	const filled = { ...values, incomingPort: "80", forwardingHost: "h" };
	const payload = streamPayload(filled);
	assert.equal(payload.npmproRateLimitConnections, 25);
	assert.equal(payload.npmproRateLimitEnabled, true);
	assert.ok(streamValidate(rules)({ ...filled, npmproRateLimitConnections: "0" }).npmproRateLimitConnections);
	assert.equal(streamValidate(rules)(filled).npmproRateLimitConnections, undefined);
});
