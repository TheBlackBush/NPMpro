// Part of the image smoke test (.github/workflows/docker.yml): creates one host of each type through the API of a
// running NPMpro, and fails unless nginx accepted each of them. A host with a broken directive must come back offline,
// which proves the check can see a failure.
// It also checks the request headers an upstream gets (an echo server started here, on 127.0.0.1: the container runs
// with the host's network), what a CrowdSec AppSec stand-in gets, that the ACME HTTP-01 challenge is not redirected on
// Force HTTPS hosts, and the redirect of all HTTP to HTTPS (Settings, Network), on and off again.
// Usage: CHECK_PASSWORD=... node .github/scripts/config-check.js <base URL>
// The instance must already be set up (the CSP check does that). Needs openssl.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, request as plainRequest } from "node:http";
import { request as secureRequest } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { fetchRetry } from "./fetch-retry.js";

const [base = "https://127.0.0.1:81"] = process.argv.slice(2);
const password = process.env.CHECK_PASSWORD;
if (!password) throw new Error("CHECK_PASSWORD is not set");

let cookie = "";

async function call(method, path, body) {
	const headers = { cookie };
	const isForm = body instanceof FormData;
	if (body !== undefined && !isForm) headers["content-type"] = "application/json";
	const payload = body === undefined || isForm ? body : JSON.stringify(body);
	const answer = await fetchRetry(`${base}/api${path}`, { method, headers, body: payload });
	const text = await answer.text();
	return {
		status: answer.status,
		text,
		json: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : null,
		answer,
	};
}

async function must(method, path, body) {
	const done = await call(method, path, body);
	if (done.status < 200 || done.status >= 300) throw new Error(`${method} ${path}: ${done.status} ${done.text}`);
	return done.json;
}

async function login() {
	const done = await call("POST", "/tokens", { identity: "admin@example.com", secret: password });
	if (done.status !== 200) throw new Error(`login: ${done.status} ${done.text}`);
	cookie = done.answer.headers
		.getSetCookie()
		.map((line) => line.split(";")[0])
		.join("; ");
	if (!cookie) throw new Error("login: no cookie");
}

// A self-signed certificate, uploaded as the server certificate of a host ("other", with its key) or as the CA that
// checks client certificates ("mtls", certificate only)
async function uploadCertificate(provider, niceName, subject, san) {
	const dir = mkdtempSync(join(tmpdir(), "config-check-"));
	const certificate = join(dir, "cert.pem");
	const key = join(dir, "key.pem");
	execFileSync("openssl", [
		"req",
		"-x509",
		"-newkey",
		"ec",
		"-pkeyopt",
		"ec_paramgen_curve:prime256v1",
		"-nodes",
		"-days",
		"30",
		"-subj",
		subject,
		...(san ? ["-addext", san] : []),
		"-keyout",
		key,
		"-out",
		certificate,
	]);
	const row = await must("POST", "/nginx/certificates", { provider, nice_name: niceName });
	const form = new FormData();
	form.append("certificate", new Blob([readFileSync(certificate)]), "certificate.pem");
	if (provider === "other") form.append("certificate_key", new Blob([readFileSync(key)]), "certificate_key.pem");
	await must("POST", `/nginx/certificates/${row.id}/upload`, form);
	return row.id;
}

async function stateOf(type, id) {
	return must("GET", `/nginx/${type}/${id}`);
}

await login();
// the smoke test starts the container with MaxMind's test Country database, so country rules must be usable
async function geoipState() {
	const state = await must("GET", "/nginx/access-lists/geoip");
	if (state.available !== true || state.custom_directive !== false) {
		throw new Error(`country rules are not usable: ${JSON.stringify(state)}`);
	}
}
await geoipState();
const certificateId = await uploadCertificate(
	"other",
	"config check",
	"/CN=check.example.com",
	"subjectAltName=DNS:*.check.example.com",
);
const mtlsCaId = await uploadCertificate("mtls", "config check client CA", "/CN=config check client CA");
const list = await must("POST", "/nginx/access-lists", {
	name: "config check",
	satisfy_any: true,
	items: [{ username: "check", password: "config-check-password" }],
	clients: [{ address: "10.0.0.0/8", directive: "allow" }],
});
const deniedList = await must("POST", "/nginx/access-lists", {
	name: "config check denied page",
	npmpro_denied_page: "custom",
	npmpro_denied_page_html: '<p>denied <!--# echo var="remote_addr" --></p>',
	items: [],
	clients: [{ address: "10.0.0.0/8", directive: "allow" }],
});
const countriesAllow = await must("POST", "/nginx/access-lists", {
	name: "config check countries allow",
	npmpro_geo_mode: "allow",
	npmpro_countries: [{ country: "GB" }],
	items: [],
	clients: [{ address: "10.0.0.0/8", directive: "allow" }],
});
const countriesDeny = await must("POST", "/nginx/access-lists", {
	name: "config check countries deny",
	npmpro_geo_mode: "deny",
	npmpro_countries: [{ country: "US" }],
	npmpro_geo_drop: true,
	npmpro_geo_unknown: "block",
	items: [],
	clients: [],
});
const PAGE = '<!DOCTYPE html><p><!--# config timefmt="%Y-%m-%d" --><!--# echo var="date_gmt" --> <!--# echo var="status" --></p>';

const tls = { certificate_id: certificateId, ssl_forced: true, hsts_enabled: true, hsts_subdomains: true };
const plainProxy = (name) => ({
	domain_names: [`${name}.check.example.com`],
	forward_scheme: "http",
	forward_host: "127.0.0.1",
	forward_port: 8080,
});
// every npmpro_auth_request value except "none", each with an upstream of its own so no Forward authentication
// default is needed
const authValues = [
	"anubis",
	"tinyauth",
	"oauth2proxy",
	"voidauth",
	"authelia",
	"authentik",
	"authentik-send-basic-auth",
];
const authUpstream = "http://127.0.0.1:9000";
const hosts = [
	[
		"proxy-hosts",
		"proxy with TLS, HTTP/3, access list, advanced and location config, a location, noindex, DENY, upstream compression, response buffering off_auto",
		{
			...tls,
			domain_names: ["proxy.check.example.com"],
			forward_scheme: "http",
			forward_host: "127.0.0.1",
			forward_port: 8080,
			npmpro_http3_support: true,
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [list.id],
			advanced_config: "add_header X-Config-Check yes;",
			npmpro_location_config: "add_header X-Location-Check yes;",
			npmpro_noindex: true,
			npmpro_x_frame_options: "DENY",
			npmpro_upstream_compression: true,
			npmpro_proxy_response_buffering: "off_auto",
			locations: [{ path: "/app", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8081 }],
		},
	],
	...["on_auto", "on_forced", "ram_only_auto", "ram_only_forced", "off_auto", "off_forced"].map((mode) => [
		"proxy-hosts",
		`proxy with response buffering ${mode} on the host and a location`,
		{
			...plainProxy(`buffering-${mode.replaceAll("_", "-")}`),
			npmpro_proxy_response_buffering: mode,
			locations: [
				{
					path: "/live",
					forward_scheme: "http",
					forward_host: "127.0.0.1",
					forward_port: 8081,
					npmpro_proxy_response_buffering: mode,
				},
			],
		},
		{ npmpro_proxy_response_buffering: mode, "locations.0.npmpro_proxy_response_buffering": mode },
	]),
	[
		"proxy-hosts",
		"proxy with bot detection turned off for the host and for one location",
		{
			...plainProxy("bot-detection-off"),
			npmpro_crowdsec_bot_detection_off: true,
			locations: [
				{
					path: "/app",
					forward_scheme: "http",
					forward_host: "127.0.0.1",
					forward_port: 8081,
					npmpro_crowdsec_bot_detection_off: true,
				},
				{ path: "/plain", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8081 },
			],
		},
		{
			npmpro_crowdsec_bot_detection_off: true,
			"locations.0.npmpro_crowdsec_bot_detection_off": true,
			"locations.1.npmpro_crowdsec_bot_detection_off": false,
		},
	],
	[
		"proxy-hosts",
		"path host with fancyindex",
		{
			domain_names: ["files.check.example.com"],
			forward_scheme: "path",
			forward_host: "/var/www/check",
			npmpro_fancyindex: true,
		},
	],
	[
		"proxy-hosts",
		"proxy with X-Frame-Options from the upstream",
		{ ...plainProxy("frame"), npmpro_x_frame_options: "upstream" },
	],
	["proxy-hosts", "proxy with X-Frame-Options removed", { ...plainProxy("noframe"), npmpro_x_frame_options: "none" }],
	[
		"proxy-hosts",
		"proxy with mTLS required",
		{ ...tls, ...plainProxy("mtls"), npmpro_mtls_certificate_id: mtlsCaId },
	],
	[
		"proxy-hosts",
		"proxy with optional mTLS, Authelia and the mTLS bypass of the auth request",
		{
			...tls,
			...plainProxy("mtls-bypass"),
			npmpro_mtls_certificate_id: mtlsCaId,
			npmpro_mtls_verify_client_optional: true,
			npmpro_mtls_bypass_auth_request: true,
			npmpro_auth_request: "authelia",
			npmpro_auth_request_upstream: authUpstream,
		},
	],
	...authValues.map((value) => [
		"proxy-hosts",
		`proxy with auth request ${value}`,
		{ ...plainProxy(`auth-${value}`), npmpro_auth_request: value, npmpro_auth_request_upstream: authUpstream },
	]),
	...["tinyauth", "oauth2proxy", "voidauth", "authelia", "authentik", "authentik-send-basic-auth"].map((value) => [
		"proxy-hosts",
		`gRPC proxy with auth request ${value} on the host and a location`,
		{
			...plainProxy(`grpc-auth-${value}`),
			forward_scheme: "grpc",
			npmpro_auth_request: value,
			npmpro_auth_request_upstream: authUpstream,
			locations: [
				{
					path: "/rpc",
					forward_scheme: "grpc",
					forward_host: "127.0.0.1",
					forward_port: 8083,
					npmpro_auth_request: value,
					npmpro_auth_request_upstream: authUpstream,
				},
			],
		},
	]),
	[
		"proxy-hosts",
		"plain proxy",
		{
			domain_names: ["plain.check.example.com"],
			forward_scheme: "http",
			forward_host: "127.0.0.1",
			forward_port: 8080,
		},
	],
	[
		"proxy-hosts",
		"proxy whose custom location takes /.well-known/acme-challenge/ over (plain prefix)",
		{
			...plainProxy("acme-override"),
			locations: [
				{ path: "/.well-known/acme-challenge/", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8081 },
			],
		},
	],
	[
		"proxy-hosts",
		"proxy whose custom location takes /.well-known/acme-challenge/ over (^~)",
		{
			...plainProxy("acme-override-prefix"),
			locations: [
				{ path: "/.well-known/acme-challenge/", location_type: "^~ ", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8081 },
			],
		},
	],
	[
		"proxy-hosts",
		"proxy with Anubis, an exact ACME location and regex locations over the built-in ones",
		{
			...plainProxy("acme-regex"),
			npmpro_auth_request: "anubis",
			npmpro_auth_request_upstream: authUpstream,
			locations: [
				{ path: "/.well-known/acme-challenge/", location_type: "= ", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8081 },
				{ path: "/\\.", location_type: "~ ", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8081 },
				{ path: "\\.(js|css)$", location_type: "~* ", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8081 },
			],
		},
	],
	[
		"proxy-hosts",
		"proxy with every landing page: custom pages, maintenance, a denied page on the host and a location",
		{
			...tls,
			...plainProxy("pages"),
			npmpro_maintenance: true,
			npmpro_page_not_found: "custom",
			npmpro_page_not_found_html: PAGE,
			npmpro_page_upstream: "npmpro",
			npmpro_page_maintenance: "custom",
			npmpro_page_maintenance_html: PAGE,
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [deniedList.id],
			locations: [
				{ path: "/app", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8081, npmpro_access_list_type: "global" },
				{ path: "/grpc", forward_scheme: "grpc", forward_host: "127.0.0.1", forward_port: 8082 },
			],
		},
	],
	[
		"proxy-hosts",
		"proxy with a country list (allow) and an address rule",
		{ ...plainProxy("countries-allow"), npmpro_access_list_type: "custom", npmpro_access_list_ids: [countriesAllow.id] },
	],
	[
		"proxy-hosts",
		"proxy with a country list (deny, drop, unknown blocked) on a custom location and a global location",
		{
			...plainProxy("countries-deny"),
			locations: [
				{
					path: "/geo",
					location_type: "^~ ",
					forward_scheme: "http",
					forward_host: "127.0.0.1",
					forward_port: 8081,
					npmpro_access_list_type: "custom",
					npmpro_access_list_ids: [countriesDeny.id],
				},
				{ path: "/all", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8082, npmpro_access_list_type: "global" },
			],
		},
	],
	[
		"proxy-hosts",
		"proxy with both country lists",
		{
			...plainProxy("countries-both"),
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [countriesAllow.id, countriesDeny.id],
		},
	],
	[
		"proxy-hosts",
		"proxy with Force HTTPS and a country list (allow) on the whole host",
		{
			...tls,
			...plainProxy("geo-early"),
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [countriesAllow.id],
			locations: [{ path: "/app", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8081, npmpro_access_list_type: "global" }],
		},
	],
	[
		"proxy-hosts",
		"proxy with Force HTTPS and a dropping country list (deny) on the whole host",
		{
			...tls,
			...plainProxy("geo-early-drop"),
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [countriesDeny.id],
		},
	],
	[
		"proxy-hosts",
		"proxy with Force HTTPS, a country list and a public location (redirect first)",
		{
			...tls,
			...plainProxy("geo-late"),
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [countriesAllow.id],
			locations: [
				{
					path: "/open",
					forward_scheme: "http",
					forward_host: "127.0.0.1",
					forward_port: 8081,
					npmpro_access_list_type: "public",
				},
			],
		},
	],
	["proxy-hosts", "proxy with the upstream's own errors", { ...plainProxy("own-errors"), npmpro_page_upstream: "upstream" }],
	["proxy-hosts", "proxy with its own proxy_intercept_errors in the location config", { ...plainProxy("own-intercept"), npmpro_location_config: "proxy_intercept_errors off;" }],
	["proxy-hosts", "proxy with its own error_page at server level", { ...plainProxy("own-error-page"), advanced_config: "error_page 418 /teapot.html;" }],
	[
		"proxy-hosts",
		"proxy with three servers, least connections and server options",
		{
			...plainProxy("lb"),
			npmpro_lb_method: "least_conn",
			npmpro_lb_weight: 2,
			npmpro_servers: [
				{ host: "127.0.0.2", port: 8080, max_fails: 3, fail_timeout: 30 },
				{ host: "localhost", port: 8082, backup: true },
				{ host: "127.0.0.3", port: 8080, down: true },
			],
		},
	],
	[
		"proxy-hosts",
		"proxy with hash on the request URI",
		{
			...plainProxy("lb-hash"),
			npmpro_lb_method: "hash",
			npmpro_lb_hash_key: "$request_uri",
			npmpro_servers: [
				{ host: "127.0.0.2", port: 8080 },
				{ host: "127.0.0.3", port: 8080 },
			],
		},
	],
	[
		"proxy-hosts",
		"proxy with IP hash",
		{
			...plainProxy("lb-iphash"),
			npmpro_lb_method: "ip_hash",
			npmpro_servers: [
				{ host: "127.0.0.2", port: 8080 },
				{ host: "127.0.0.3", port: 8080, down: true },
			],
		},
	],
	[
		"proxy-hosts",
		"grpcs proxy with random two",
		{
			...plainProxy("lb-grpcs"),
			forward_scheme: "grpcs",
			npmpro_lb_method: "random_two",
			npmpro_servers: [
				{ host: "127.0.0.2", port: 8080 },
				{ host: "127.0.0.3", port: 8080 },
			],
		},
	],
	[
		"proxy-hosts",
		"proxy with a location of two servers",
		{
			...plainProxy("lb-location"),
			locations: [
				{
					path: "/lb",
					forward_scheme: "https",
					forward_host: "127.0.0.1",
					forward_port: 8443,
					npmpro_servers: [{ host: "127.0.0.4", port: 8443, weight: 5 }],
				},
			],
		},
	],
	[
		"redirection-hosts",
		"redirection",
		{
			...tls,
			domain_names: ["redirect.check.example.com"],
			forward_domain_name: "target.example.org",
			forward_scheme: "https",
			forward_http_code: 301,
			preserve_path: true,
			npmpro_http3_support: true,
		},
	],
	["dead-hosts", "dead host with a custom page", { domain_names: ["dead-page.check.example.com"], npmpro_page: "custom", npmpro_page_html: PAGE }],
	["dead-hosts", "dead host", { ...tls, domain_names: ["dead.check.example.com"], npmpro_http3_support: true }],
	[
		"proxy-hosts",
		"proxy with a rate limit, exclusions, an own and an off location, dry run and 503",
		{
			...plainProxy("rate-limit"),
			npmpro_rate_limit_enabled: true,
			npmpro_rate_limit_rate: 10,
			npmpro_rate_limit_burst: 20,
			npmpro_rate_limit_excess: "delay",
			npmpro_rate_limit_delay: 5,
			npmpro_rate_limit_status: 503,
			npmpro_rate_limit_dry_run: true,
			npmpro_rate_limit_exclude: ["203.0.113.7", "2001:db8::/32"],
			locations: [
				{ path: "/api", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8081, npmpro_rate_limit_mode: "own", npmpro_rate_limit_rate: 5, npmpro_rate_limit_unit: "m", npmpro_rate_limit_burst: 0 },
				{ path: "/static", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8082, npmpro_rate_limit_mode: "off" },
				{ path: "/inherit", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8083 },
			],
		},
	],
	[
		"proxy-hosts",
		"proxy with a rate limit that also limits private addresses",
		{ ...plainProxy("rate-limit-private"), npmpro_rate_limit_enabled: true, npmpro_rate_limit_private: true, npmpro_rate_limit_excess: "delay_all", npmpro_rate_limit_burst: 0 },
	],
	[
		"redirection-hosts",
		"redirection with a rate limit",
		{ domain_names: ["redirect-limit.check.example.com"], forward_scheme: "$scheme", forward_domain_name: "example.org", forward_http_code: 301, preserve_path: true, npmpro_rate_limit_enabled: true },
	],
	["dead-hosts", "dead host with a rate limit", { domain_names: ["dead-limit.check.example.com"], npmpro_rate_limit_enabled: true }],
	[
		"proxy-hosts",
		"proxy with overlapping rate limit exclusions",
		{ ...plainProxy("rate-limit-overlap"), npmpro_rate_limit_enabled: true, npmpro_rate_limit_exclude: ["203.0.113.7", "203.0.113.7/32", "198.51.100.5/24"] },
		// stored as networks, so nginx prints no "duplicate network" or "low address bits" warning
		{ npmpro_rate_limit_exclude: ["203.0.113.7", "198.51.100.0/24"] },
	],
	[
		"streams",
		"stream TCP and UDP with TLS",
		{
			incoming_port: "9443",
			forwarding_host: "127.0.0.1",
			forwarding_port: "8080",
			tcp_forwarding: true,
			udp_forwarding: true,
			certificate_id: certificateId,
		},
	],
	[
		"streams",
		"stream TCP and UDP with a connection limit and dry run",
		{
			incoming_port: "9604",
			forwarding_host: "127.0.0.1",
			forwarding_port: 9,
			tcp_forwarding: true,
			udp_forwarding: true,
			npmpro_rate_limit_enabled: true,
			npmpro_rate_limit_connections: 20,
			npmpro_rate_limit_dry_run: true,
		},
	],
	[
		"streams",
		"stream TCP and UDP with a connection limit",
		{
			incoming_port: "9605",
			forwarding_host: "127.0.0.1",
			forwarding_port: 9,
			tcp_forwarding: true,
			udp_forwarding: true,
			npmpro_rate_limit_enabled: true,
			npmpro_rate_limit_connections: 20,
		},
	],
	[
		"streams",
		"stream with a port range",
		{
			incoming_port: "9500-9510",
			forwarding_host: "127.0.0.1",
			forwarding_port: "$server_port",
			tcp_forwarding: true,
			udp_forwarding: false,
		},
	],
	[
		"streams",
		"stream TCP with three servers and least connections",
		{
			incoming_port: "9601",
			forwarding_host: "127.0.0.1",
			forwarding_port: "8080",
			tcp_forwarding: true,
			udp_forwarding: false,
			npmpro_lb_method: "least_conn",
			npmpro_servers: [
				{ host: "127.0.0.2", port: 8080, weight: 2 },
				{ host: "localhost", port: 8082, backup: true },
				{ host: "127.0.0.4", port: 8083, max_fails: 3, fail_timeout: 30 },
				{ host: "127.0.0.5", port: 8084, down: true },
				{ host: "[::1]", port: 8085 },
			],
		},
	],
	[
		"streams",
		"stream UDP with hash on the client",
		{
			incoming_port: "9602",
			forwarding_host: "127.0.0.1",
			forwarding_port: "5300",
			tcp_forwarding: false,
			udp_forwarding: true,
			npmpro_lb_method: "hash",
			npmpro_servers: [{ host: "127.0.0.2", port: 5300 }],
		},
	],
	[
		"streams",
		"stream TCP and UDP with random two",
		{
			incoming_port: "9603",
			forwarding_host: "127.0.0.1",
			forwarding_port: "8080",
			tcp_forwarding: true,
			udp_forwarding: true,
			npmpro_lb_method: "random_two",
			npmpro_servers: [
				{ host: "127.0.0.2", port: 8080 },
				{ host: "127.0.0.3", port: 8080 },
			],
		},
	],
];

const failures = [];
let checked = 0;
for (const [type, label, body, stored] of hosts) {
	const made = await must("POST", `/nginx/${type}`, body);
	const row = await stateOf(type, made.id);
	checked += 1;
	if (row.npmpro_nginx_online !== true) failures.push(`${label}: ${row.npmpro_nginx_err}`);
	else console.log(`online: ${label}`);
	// a dotted field ("locations.0.x") reads into the row; one host's answer carries its locations
	for (const [field, value] of Object.entries(stored ?? {})) {
		const found = field.split(".").reduce((part, key) => part?.[key], row);
		if (JSON.stringify(found) !== JSON.stringify(value)) {
			failures.push(`${label}: ${field} stored as ${JSON.stringify(found)}, not ${JSON.stringify(value)}`);
		}
	}
}

// the geo of the trusted proxies, with filled ranges and with none, through a real nginx -t; the saved list is put
// back afterwards
const { trusted_ips: savedTrustedIps } = await must("GET", "/settings/runtime/network");
try {
	await must("PUT", "/settings/runtime/network", { trusted_ips: ["10.0.0.0/8", "fd00::/8", "203.0.113.7"] });
	const trusted = await must("POST", "/nginx/proxy-hosts", {
		domain_names: ["trusted.check.example.com"],
		forward_scheme: "http",
		forward_host: "127.0.0.1",
		forward_port: 8080,
		ssl_forced: false,
	});
	const trustedState = await stateOf("proxy-hosts", trusted.id);
	if (trustedState.npmpro_nginx_online !== true) {
		failures.push(`proxy with trusted proxy ranges: ${trustedState.npmpro_nginx_err}`);
	} else console.log("online: proxy with trusted proxy ranges");
	await must("DELETE", `/nginx/proxy-hosts/${trusted.id}`);
} finally {
	await must("PUT", "/settings/runtime/network", { trusted_ips: savedTrustedIps });
}

// Headers from clients (nginx.conf, client-headers.conf): proxy hosts to an echo server on this machine show what an
// upstream gets. The client's headers of each group are removed, X-authentik-CSRF and CF-IPCountry pass, and the
// forwarding headers carry NPMpro's values. X-Forwarded-For is never sent: loopback is a real IP source
// (set_real_ip_from 127.0.0.0/8), so nginx would take it as the client address.
const authChecks = [];
const oauth2Checks = [];
const appsecRequests = [];
// what the AppSec stand-in answers: 200 allows, 401 refuses the API key, 403 blocks (with a JSON body), 500 fails
let appsecStatus = 200;
// what the LAPI stand-in answers: 200, or 401 when it refuses the API key
let lapiStatus = 200;
// the paths the echo upstream got, as they were sent to it
const echoPaths = [];
const echo = createServer((req, res) => {
	// a LAPI stand-in for the bouncer and the backend during the AppSec check below: no decision for anyone
	if (req.url.startsWith("/v1/")) {
		if (lapiStatus !== 200) {
			res.writeHead(lapiStatus, { "content-type": "application/json" });
			res.end('{"message":"access forbidden"}');
			return;
		}
		res.writeHead(200, { "content-type": "application/json" });
		res.end(req.url.startsWith("/v1/decisions") ? "null" : "{}");
		return;
	}
	// an AppSec stand-in: keeps what the bouncer sends and answers with appsecStatus (allows by default)
	if (req.url.startsWith("/appsec")) {
		appsecRequests.push(req.headers);
		if (appsecStatus === 403) {
			res.writeHead(403, { "content-type": "application/json" });
			res.end(JSON.stringify({ action: "ban", http_status: 403 }));
			return;
		}
		res.writeHead(appsecStatus);
		res.end();
		return;
	}
	// the oauth2-proxy check of an oauth2-proxy host (location = /oauth2/auth): allows, and keeps the URI it got
	if (req.url.startsWith("/oauth2/auth")) {
		oauth2Checks.push(req.url);
		res.writeHead(202);
		res.end();
		return;
	}
	// the Authelia check of an Authelia host (location /internal/authelia/authz): allows and names the user
	if (req.url.startsWith("/api/authz/auth-request")) {
		authChecks.push(req.headers);
		res.writeHead(200, { "remote-user": "provider-user", "remote-groups": "provider-group" });
		res.end();
		return;
	}
	echoPaths.push(req.url);
	res.writeHead(200, { "content-type": "application/json" });
	res.end(JSON.stringify(req.headers));
});
await new Promise((resolve, reject) => {
	echo.once("error", reject);
	echo.listen(0, "127.0.0.1", resolve);
});
const echoPort = echo.address().port;

// a plain http request to nginx's HTTP port on this machine, with the Host header of a host
function plainGet(host, path, headers = {}) {
	return new Promise((resolve, reject) => {
		const req = plainRequest(
			{ host: "127.0.0.1", port: 80, path, method: "GET", headers: { ...headers, host }, timeout: 10_000 },
			(res) => {
				let text = "";
				res.setEncoding("utf8");
				res.on("data", (chunk) => {
					text += chunk;
				});
				res.on("end", () => resolve({ status: res.statusCode, location: res.headers.location, text }));
			},
		);
		req.on("timeout", () => req.destroy(new Error(`GET http://${host}${path} timed out`)));
		req.on("error", reject);
		req.end();
	});
}
// the same over https to nginx's HTTPS port, with the host's name in the TLS handshake (the certificate is not checked)
function tlsGet(host, path) {
	return new Promise((resolve, reject) => {
		const options = { host: "127.0.0.1", port: 443, path, servername: host, headers: { host }, timeout: 10_000 };
		const req = secureRequest({ ...options, rejectUnauthorized: false }, (res) => {
			res.resume();
			res.on("end", () => resolve({ status: res.statusCode }));
		});
		req.on("timeout", () => req.destroy(new Error(`GET https://${host}${path} timed out`)));
		req.on("error", reject);
		req.end();
	});
}
// a host saved a moment ago may still meet a worker of the old configuration: retry until it answers 200 (10 s)
async function echoed(host, headers) {
	let done = await plainGet(host, "/", headers);
	for (let attempt = 1; attempt < 20 && done.status !== 200; attempt += 1) {
		await sleep(500);
		done = await plainGet(host, "/", headers);
	}
	if (done.status !== 200) {
		throw new Error(`GET http://${host}/ through the echo upstream: ${done.status} ${done.text.slice(0, 200)}`);
	}
	return JSON.parse(done.text);
}

// one or more headers of each group of client-headers.conf
const SPOOFED = {
	forwarded: "for=198.51.100.7;proto=https",
	"x-forwarded-port": "8443",
	"x-forwarded-prefix": "/spoofed",
	"x-forwarded-server": "spoofed.example.org",
	proxy: "http://198.51.100.7:3128",
	"x-original-url": "https://spoofed.example.org/admin",
	"cf-connecting-ip": "198.51.100.7",
	"x-client-ip": "198.51.100.7",
	"true-client-ip": "198.51.100.7",
	"remote-user": "spoofed-user",
	"x-auth-request-user": "spoofed-user",
	"x-user": "spoofed-user",
	"x-access-token": "spoofed-token",
	"x-anubis-status": "PASS",
	"gap-auth": "spoofed-user",
	"x-authentik-username": "spoofed-user",
	"x-authentik-meta-app": "spoofed",
};
const PASSING = { "x-authentik-csrf": "csrf-from-client", "cf-ipcountry": "GB" };
const ECHO_HOST = "headers.check.example.com";
const AUTH_HOST = "authz.check.example.com";

const echoHosts = [];
const { trusted_ips: savedEchoTrustedIps } = await must("GET", "/settings/runtime/network");
try {
	for (const body of [
		{ domain_names: [ECHO_HOST], forward_scheme: "http", forward_host: "127.0.0.1", forward_port: echoPort },
		{
			domain_names: [AUTH_HOST],
			forward_scheme: "http",
			forward_host: "127.0.0.1",
			forward_port: echoPort,
			npmpro_auth_request: "authelia",
			npmpro_auth_request_upstream: `http://127.0.0.1:${echoPort}`,
		},
	]) {
		const made = await must("POST", "/nginx/proxy-hosts", body);
		echoHosts.push(made.id);
		const state = await stateOf("proxy-hosts", made.id);
		if (state.npmpro_nginx_online !== true) {
			failures.push(`echo host ${body.domain_names[0]}: ${state.npmpro_nginx_err}`);
		}
	}

	const seen = await echoed(ECHO_HOST, {
		...SPOOFED,
		...PASSING,
		"x-forwarded-proto": "https",
		"x-forwarded-host": "spoofed.example.org",
		"x-real-ip": "198.51.100.7",
	});
	for (const name of Object.keys(SPOOFED)) {
		if (Object.hasOwn(seen, name)) failures.push(`client header ${name} reached the upstream: ${seen[name]}`);
	}
	for (const [name, value] of Object.entries(PASSING)) {
		if (seen[name] !== value) failures.push(`client header ${name} did not reach the upstream: ${seen[name]}`);
	}
	const own = {
		"x-forwarded-proto": "http",
		"x-forwarded-host": ECHO_HOST,
		"x-real-ip": "127.0.0.1",
		"x-forwarded-for": "127.0.0.1",
	};
	for (const [name, value] of Object.entries(own)) {
		if (seen[name] !== value) failures.push(`${name} at the upstream is ${seen[name]}, not NPMpro's ${value}`);
	}
	console.log("checked: client headers at the upstream");

	// forward authentication: the provider's user replaces the client's, and the check gets NPMpro's X-Original-URL
	// and no client Remote-User
	authChecks.length = 0;
	const behind = await echoed(AUTH_HOST, {
		"remote-user": "spoofed-user",
		"x-original-url": "https://spoofed.example.org/",
	});
	if (behind["remote-user"] !== "provider-user") {
		failures.push(`Remote-User behind Authelia is ${behind["remote-user"]}, not the provider's`);
	}
	const check = authChecks[0];
	if (!check) failures.push("the Authelia check never reached the echo server");
	else {
		if (check["x-original-url"] !== `http://${AUTH_HOST}/`) {
			failures.push(`X-Original-URL of the Authelia check is ${check["x-original-url"]}, not NPMpro's`);
		}
		if (Object.hasOwn(check, "remote-user")) failures.push("the client's Remote-User reached the Authelia check");
	}
	console.log("checked: forward authentication headers");

	// oauth2-proxy: the auth check gets $npmpro_oauth2proxy_query (as $args), set for the whole host (server level) or in one
	// location; unset, the query is empty
	const OAUTH2_HOST = "oauth2.check.example.com";
	const OAUTH2_LOCATION_HOST = "oauth2-location.check.example.com";
	const echoTarget = { forward_scheme: "http", forward_host: "127.0.0.1", forward_port: echoPort };
	for (const body of [
		{
			...echoTarget,
			domain_names: [OAUTH2_HOST],
			npmpro_auth_request: "oauth2proxy",
			npmpro_auth_request_upstream: `http://127.0.0.1:${echoPort}`,
			advanced_config: 'set $npmpro_oauth2proxy_query "allowed_groups=admins";',
		},
		{
			...echoTarget,
			domain_names: [OAUTH2_LOCATION_HOST],
			npmpro_auth_request: "oauth2proxy",
			npmpro_auth_request_upstream: `http://127.0.0.1:${echoPort}`,
			locations: [
				{
					...echoTarget,
					path: "/team",
					npmpro_auth_request: "global",
					advanced_config: 'set $npmpro_oauth2proxy_query "allowed_groups=team";',
				},
			],
		},
	]) {
		const made = await must("POST", "/nginx/proxy-hosts", body);
		echoHosts.push(made.id);
		const state = await stateOf("proxy-hosts", made.id);
		if (state.npmpro_nginx_online !== true) {
			failures.push(`oauth2 host ${body.domain_names[0]}: ${state.npmpro_nginx_err}`);
		}
	}
	for (const [host, path, want] of [
		[OAUTH2_HOST, "/", "/oauth2/auth?allowed_groups=admins"],
		[OAUTH2_LOCATION_HOST, "/team", "/oauth2/auth?allowed_groups=team"],
		[OAUTH2_LOCATION_HOST, "/", "/oauth2/auth"],
	]) {
		oauth2Checks.length = 0;
		let done = await plainGet(host, path);
		for (let attempt = 1; attempt < 20 && done.status !== 200; attempt += 1) {
			await sleep(500);
			oauth2Checks.length = 0;
			done = await plainGet(host, path);
		}
		const got = oauth2Checks.at(-1);
		if (done.status !== 200 || got !== want) {
			failures.push(`oauth2 check of http://${host}${path}: ${done.status}, the check got ${got}, not ${want}`);
		}
	}
	console.log("checked: oauth2-proxy query");

	// A ".." segment in the path, or a segment that starts with ";" or ".;" and is not the last one (the condition in
	// proxy_host.conf): a host with a custom location answers 400 ahead of its other rules, a host without one passes
	// it on. Asked over http and https
	const [HOST_A, HOST_B, HOST_NONE] = ["a", "b", "none"].map((name) => `paths-${name}.check.example.com`);
	for (const body of [
		{
			...echoTarget,
			domain_names: [HOST_A],
			certificate_id: certificateId,
			locations: [{ ...echoTarget, path: "/a" }],
		},
		{
			...echoTarget,
			domain_names: [HOST_B],
			certificate_id: certificateId,
			locations: [{ ...echoTarget, path: "/b", location_type: "= " }],
		},
		{ ...echoTarget, domain_names: [HOST_NONE], certificate_id: certificateId },
	]) {
		const made = await must("POST", "/nginx/proxy-hosts", body);
		echoHosts.push(made.id);
		const state = await stateOf("proxy-hosts", made.id);
		if (state.npmpro_nginx_online !== true) {
			failures.push(`paths host ${body.domain_names[0]}: ${state.npmpro_nginx_err}`);
		}
		for (let attempt = 0; attempt < 20; attempt += 1) {
			const { status } = await plainGet(body.domain_names[0], "/a/ready");
			if (status === 200) break;
			await sleep(500);
		}
	}
	// the status of each request, and whether the upstream got its path unchanged
	const refused = [
		"/a/../b",
		"/a/%2e%2e/b",
		"/a/.%2E/b",
		"/a/..",
		"/a/..?p=1",
		"/..%2fa",
		"/a%2f..%2fb",
		"/a//../b",
		"/a;x=%2f..%2fb",
		"/a;%2F%2E%2E%2Fb",
		"/a/x%2f..%2f..%2fb",
		"/a/..;/b",
		"/a/%2e%2e;x=1/b",
		"/a/..\\b",
		"/a/..%5cb",
		"/a%5c..%5cb",
		"/a/..#b",
		"/a#/../b",
		"/;/b",
		"/;x/b",
		"/a/;/",
		"/a/;x/b",
		"/a/;x%2fb",
		"/a/;v=1/b",
		"/.;/b",
		"/%2e;x/b",
		"/a/.;x/b",
		"/a//;x/b",
		"/a%2f;x/b",
		"/a%5c;x%5cb",
		`/${"a/".repeat(4000)}../b`,
	];
	const passed = [
		"/",
		"/a..b",
		"/a/..b",
		"/a/b..",
		"/a/.../b",
		"/a/x..;/b",
		"/a..;b",
		"/a?p=/../b",
		"/a/%252e%252e/b",
		"/a/./b",
		"/a//b",
		"/a;x=1/b",
		"/a;v=1/b",
		"/a/page;v=1",
		"/;",
		"/;v=1",
		"/a/;",
		"/a/;v=1",
		"/a/;x?p=/b",
		"/a/.;",
		"/a/.;x",
		`/${"a/".repeat(3500)};x`,
		"/a/%3bx/b",
		"/%3bx/b",
		"/a?x=/;b",
		"/a%5cb",
		"/a/..%23b",
	];
	const rows = [
		[HOST_A, `http://${HOST_A}/a/../b`, 400],
		...[HOST_A, HOST_B].flatMap((host) => refused.map((path) => [host, path, 400])),
		...[HOST_A, HOST_B].flatMap((host) => passed.map((path) => [host, path, 200])),
		...["/a/../b", "/a/%2e%2e/b", "/a/..;/b", "/a/..%5cb", "/;x/b", "/a/;x/b"].map((path) => [HOST_NONE, path, 200]),
	];
	for (const [scheme, get] of [
		["http", plainGet],
		["https", tlsGet],
	]) {
		for (const [host, path, want] of rows) {
			echoPaths.length = 0;
			const { status } = await get(host, path);
			const got = echoPaths.join(" ");
			if (status !== want || got !== (want === 200 ? path : "")) {
				const shown = `${scheme}://${host} ${path.slice(0, 100)}`;
				failures.push(`${shown}: ${status}, the upstream got "${got.slice(0, 100)}", not ${want}`);
			}
		}
	}
	console.log('checked: ".." segments and ";" segments in the middle are refused on hosts with custom locations');

	// a trusted proxy keeps its X-Forwarded-Proto (http or https only); the saved list is put back afterwards
	await must("PUT", "/settings/runtime/network", { trusted_ips: ["127.0.0.1"] });
	let proto = "";
	for (let attempt = 0; attempt < 20 && proto !== "https"; attempt += 1) {
		if (attempt > 0) await sleep(500);
		proto = (await echoed(ECHO_HOST, { "x-forwarded-proto": "https" }))["x-forwarded-proto"];
	}
	if (proto !== "https") failures.push(`X-Forwarded-Proto https from a trusted proxy reached the upstream as ${proto}`);
	const odd = (await echoed(ECHO_HOST, { "x-forwarded-proto": "ftp" }))["x-forwarded-proto"];
	if (odd !== "http") {
		failures.push(`X-Forwarded-Proto ftp from a trusted proxy reached the upstream as ${odd}, not http`);
	}
	console.log("checked: X-Forwarded-Proto from a trusted proxy");

	// an h2c upgrade request never reaches the upstream: nginx drops the Upgrade and HTTP2-Settings it got (nginx.conf)
	const h2c = await echoed(ECHO_HOST, { upgrade: "h2c", "http2-settings": "AAMAAABkAARAAAAAAAIAAAAA" });
	if (h2c.upgrade !== undefined || h2c["http2-settings"] !== undefined) {
		failures.push(`h2c upgrade reached the upstream as Upgrade ${h2c.upgrade}, HTTP2-Settings ${h2c["http2-settings"]}`);
	}
	console.log("checked: h2c upgrade is dropped");

	// CrowdSec AppSec sees the client's own headers (patches/lua-cs-bouncer-appsec-client-headers.patch): the bouncer
	// on with this echo server as LAPI (no decisions) and AppSec (allows); the admin UI is left out of the bouncer so
	// this script's own API calls never meet it, and the settings are put back afterwards
	const savedCrowdsec = await must("GET", "/settings/crowdsec");
	try {
		await must("PUT", "/settings/crowdsec", {
			enabled: true,
			api_url: `http://127.0.0.1:${echoPort}`,
			api_key: "config-check-bouncer-key",
			appsec_url: `http://127.0.0.1:${echoPort}/appsec`,
			appsec_failure_action: "passthrough",
			admin_ui: "out",
		});
		const payload = "' OR 1=1 --";
		const sent = { "x-client-ip": payload, "remote-user": payload, "x-forwarded-host": "spoofed.example.org" };
		appsecRequests.length = 0;
		let upstream = {};
		let atAppsec;
		for (let attempt = 0; attempt < 20 && !atAppsec; attempt += 1) {
			if (attempt > 0) await sleep(500);
			upstream = await echoed(ECHO_HOST, sent);
			atAppsec = appsecRequests.find((headers) => headers["x-crowdsec-appsec-host"] === ECHO_HOST);
		}
		if (atAppsec) {
			for (const [name, value] of Object.entries(sent)) {
				if (atAppsec[name] !== value) failures.push(`the AppSec got ${name} as ${atAppsec[name]}, not the client's`);
			}
			if (!atAppsec["x-crowdsec-appsec-ip"]) failures.push("the AppSec request has no x-crowdsec-appsec-ip");
		} else failures.push("with the bouncer on, the AppSec stand-in never got a request for the echo host");
		for (const name of ["x-client-ip", "remote-user"]) {
			if (Object.hasOwn(upstream, name)) failures.push(`with the bouncer on, ${name} reached the upstream`);
		}
		if (upstream["x-forwarded-host"] !== ECHO_HOST) {
			failures.push(`with the bouncer on, X-Forwarded-Host at the upstream is ${upstream["x-forwarded-host"]}`);
		}
		console.log("checked: the AppSec sees the client's headers, the upstream does not");

		// bot detection off (patches/lua-cs-bouncer-bot-detection.patch): the AppSec request says so only for the host or
		// location with the switch on, whatever the client sends itself, also repeated or in other letter case
		const BOT_HEADER = "x-npmpro-bot-detection";
		const BOT_HOSTS = ["bot-host.check.example.com", "bot-location.check.example.com"];
		for (const [index, domain] of BOT_HOSTS.entries()) {
			const made = await must("POST", "/nginx/proxy-hosts", {
				...echoTarget,
				domain_names: [domain],
				npmpro_crowdsec_bot_detection_off: index === 0,
				locations: [{ ...echoTarget, path: "/other", npmpro_crowdsec_bot_detection_off: index === 1 }],
			});
			echoHosts.push(made.id);
			const state = await stateOf("proxy-hosts", made.id);
			if (state.npmpro_nginx_online !== true) failures.push(`bot detection host ${domain}: ${state.npmpro_nginx_err}`);
			await echoed(domain, {});
		}
		for (const [host, path, want] of [
			[BOT_HOSTS[0], "/", "off"],
			[BOT_HOSTS[0], "/other", undefined],
			[BOT_HOSTS[1], "/", undefined],
			[BOT_HOSTS[1], "/other", "off"],
		]) {
			for (const [fromClient, clientHeaders] of [
				["nothing", {}],
				["off", { [BOT_HEADER]: "off" }],
				["on", { [BOT_HEADER]: "on" }],
				["off twice as X-NPMPRO-Bot-Detection", { "X-NPMPRO-Bot-Detection": ["off", "off"] }],
			]) {
				appsecRequests.length = 0;
				const done = await plainGet(host, path, clientHeaders);
				const request = appsecRequests.find((headers) => headers["x-crowdsec-appsec-host"] === host);
				if (done.status !== 200 || !request || request[BOT_HEADER] !== want) {
					const got = request ? request[BOT_HEADER] : "no AppSec request";
					failures.push(
						`${BOT_HEADER}, client sends ${fromClient}, to ${host}${path}: ${done.status}, the AppSec got ${got}, not ${want}`,
					);
				}
			}
		}
		console.log("checked: the AppSec is told to leave out bot detection only where the switch is on");

		// a ".." segment in the path (patches/lua-cs-bouncer-dot-segments.patch): 400 and no AppSec request where the
		// bot detection switch is not set, passed to the AppSec where it is. Hosts without custom locations: with one,
		// proxy_host.conf refuses such a path before the bouncer
		const PLAIN_HOSTS = ["bot-plain.check.example.com", "bot-plain-off.check.example.com"];
		for (const [index, domain] of PLAIN_HOSTS.entries()) {
			const made = await must("POST", "/nginx/proxy-hosts", {
				...echoTarget,
				domain_names: [domain],
				npmpro_crowdsec_bot_detection_off: index === 1,
			});
			echoHosts.push(made.id);
			const state = await stateOf("proxy-hosts", made.id);
			if (state.npmpro_nginx_online !== true) failures.push(`bot detection host ${domain}: ${state.npmpro_nginx_err}`);
			await echoed(domain, {});
		}
		for (const [host, path, want] of [
			[PLAIN_HOSTS[0], "/a/%2e%2e/b", 400],
			[PLAIN_HOSTS[0], "/a%2f..%2fb", 400],
			[PLAIN_HOSTS[0], "/a\\..\\b", 400],
			[PLAIN_HOSTS[0], "/a/..;/b", 400],
			[PLAIN_HOSTS[0], "/a/..%3b/b", 400],
			[PLAIN_HOSTS[0], "/a/b/..", 400],
			[PLAIN_HOSTS[0], "/a/..#b", 400],
			[PLAIN_HOSTS[0], `http://${PLAIN_HOSTS[0]}/a/%2e%2e/b`, 400],
			[PLAIN_HOSTS[0], "/a..b/%252e%252e?p=/../c", 200],
			[PLAIN_HOSTS[1], "/a/%2e%2e/b", 200],
		]) {
			appsecRequests.length = 0;
			const done = await plainGet(host, path);
			const asked = appsecRequests.some((headers) => headers["x-crowdsec-appsec-host"] === host);
			if (done.status !== want || asked !== (want === 200)) {
				failures.push(`http://${host} ${path}: ${done.status}, AppSec asked ${asked}, not ${want}`);
			}
		}
		console.log("checked: a .. path segment is refused only where the bot detection switch is not set");

		// a refused API key fails open, loudly (patches/lua-cs-bouncer-appsec-key-refused.patch, the admin UI's local
		// peer skip in nginx.conf): failure action deny and the admin UI checked, AppSec answering 200 at first
		await must("PUT", "/settings/crowdsec", {
			enabled: true,
			api_url: `http://127.0.0.1:${echoPort}`,
			api_key: "config-check-bouncer-key",
			appsec_url: `http://127.0.0.1:${echoPort}/appsec`,
			appsec_failure_action: "deny",
			admin_ui: "checked",
			force: true,
		});
		// this script's own calls come from the loopback, so they never meet the bouncer on the admin UI
		const hostStatus = async (suffix) => (await plainGet(ECHO_HOST, `/?${suffix}`)).status;
		// the admin UI with an outside client named by a trusted loopback peer is checked like any host
		const OUTSIDE = { "x-forwarded-for": "203.0.113.9" };
		const adminStatus = async (suffix, headers = {}) =>
			(await fetchRetry(`${base}/api/?${suffix}`, { headers })).status;
		const reachedAppsec = (suffix) =>
			appsecRequests.some((headers) => headers["x-crowdsec-appsec-uri"]?.includes(suffix));
		// wait for the reload: only the new configuration checks the admin UI, so an outside client reaches the stand-in
		appsecRequests.length = 0;
		let reloaded = false;
		for (let attempt = 0; attempt < 20 && !reloaded; attempt += 1) {
			if (attempt > 0) await sleep(500);
			await adminStatus(`keyrefused-warm-${attempt}`, OUTSIDE);
			reloaded = reachedAppsec("keyrefused-warm-");
		}
		if (!reloaded) failures.push("after the save an outside client of the admin UI never reached the AppSec stand-in");
		const allowed = await hostStatus("keyrefused-200");
		if (allowed !== 200) failures.push(`with AppSec answering 200 a host answered ${allowed}, not 200`);

		// AppSec answers 401 while the LAPI takes the same key: not a confirmed refusal (AppSec may not have reached its
		// LAPI), so deny keeps blocking
		appsecStatus = 401;
		const unconfirmedHost = await hostStatus("keyrefused-401-unconfirmed");
		if (unconfirmedHost !== 403) {
			failures.push(`with AppSec answering 401 and the LAPI taking the key a host answered ${unconfirmedHost}, not 403`);
		}
		const unconfirmedAdmin = await adminStatus("keyrefused-admin-401-unconfirmed", OUTSIDE);
		if (unconfirmedAdmin !== 403) {
			failures.push(
				`with AppSec answering 401 and the LAPI taking the key the admin UI answered ${unconfirmedAdmin} to an outside client, not 403`,
			);
		}
		const tested = await must("POST", "/settings/crowdsec/test", {});
		if (!tested.checks.some((item) => item.name === "appsec" && item.result === "refused")) {
			failures.push(`Test connection with AppSec refusing the key: ${JSON.stringify(tested.checks)}`);
		}
		const afterTest = (await must("GET", "/settings/crowdsec")).status?.key_refused;
		if (afterTest?.appsec !== true || afterTest?.confirmed !== false) {
			failures.push(`after Test connection with the LAPI taking the key key_refused is ${JSON.stringify(afterTest)}`);
		}

		// the LAPI refuses the same key: Test connection confirms the refusal (the backend's flag file), and the bouncer,
		// which reads the flag at most every 5 seconds, lets AppSec's 401 pass
		lapiStatus = 401;
		await must("POST", "/settings/crowdsec/test", {});
		const confirmed = (await must("GET", "/settings/crowdsec")).status?.key_refused;
		if (confirmed?.confirmed !== true) {
			failures.push(`with the LAPI refusing the key key_refused is ${JSON.stringify(confirmed)}, not confirmed`);
		}
		await sleep(5500);
		const refusedHost = await hostStatus("keyrefused-401");
		if (refusedHost !== 200) {
			failures.push(`with AppSec and the LAPI refusing the key (401) a host answered ${refusedHost}, not 200`);
		}
		const refusedAdmin = await adminStatus("keyrefused-admin-401", OUTSIDE);
		if (refusedAdmin !== 200) {
			failures.push(`with AppSec and the LAPI refusing the key (401) the admin UI answered ${refusedAdmin} to an outside client`);
		}

		// the LAPI takes the key again: the flag goes and AppSec's 401 follows deny again
		lapiStatus = 200;
		await must("POST", "/settings/crowdsec/test", {});
		const accepted = (await must("GET", "/settings/crowdsec")).status?.key_refused;
		if (accepted?.confirmed !== false || accepted?.lapi !== false) {
			failures.push(`with the LAPI taking the key again key_refused is ${JSON.stringify(accepted)}`);
		}
		await sleep(5500);
		const againHost = await hostStatus("keyrefused-401-again");
		if (againHost !== 403) {
			failures.push(`after the LAPI took the key again AppSec's 401 let a host answer ${againHost}, not 403`);
		}

		appsecStatus = 403;
		const blockedHost = await hostStatus("keyrefused-403");
		if (blockedHost !== 403) failures.push(`with AppSec blocking (403) a host answered ${blockedHost}, not 403`);
		const blockedAdmin = await adminStatus("keyrefused-admin-403", OUTSIDE);
		if (blockedAdmin !== 403) {
			failures.push(`with AppSec blocking (403) the admin UI answered ${blockedAdmin} to an outside client`);
		}

		appsecStatus = 500;
		const failedHost = await hostStatus("keyrefused-500");
		if (failedHost !== 403) {
			failures.push(`with AppSec failing (500) and the action deny a host answered ${failedHost}, not 403`);
		}
		const failedAdmin = await adminStatus("keyrefused-admin-500", OUTSIDE);
		if (failedAdmin !== 403) {
			failures.push(`with AppSec failing (500) and the action deny the admin UI answered ${failedAdmin}, not 403`);
		}

		// the admin UI: a caller on the loopback never reaches AppSec, one named by a trusted loopback peer does
		appsecStatus = 200;
		appsecRequests.length = 0;
		const local = await adminStatus("keyrefused-local");
		if (local !== 200) failures.push(`the admin UI answered ${local} to a loopback caller`);
		if (reachedAppsec("keyrefused-local")) {
			failures.push("a loopback request to the admin UI reached the AppSec stand-in");
		}
		await adminStatus("keyrefused-forwarded", OUTSIDE);
		if (!reachedAppsec("keyrefused-forwarded")) {
			failures.push("an outside client forwarded by a loopback peer never reached the AppSec stand-in");
		}

		// pass through with an AppSec 401 the LAPI does not confirm: requests pass. The admin UI left out marks the
		// reload: an outside client of the admin UI no longer reaches the stand-in
		await must("PUT", "/settings/crowdsec", { appsec_failure_action: "passthrough", admin_ui: "out", force: true });
		appsecStatus = 401;
		let passthroughLoaded = false;
		for (let attempt = 0; attempt < 20 && !passthroughLoaded; attempt += 1) {
			if (attempt > 0) await sleep(500);
			appsecRequests.length = 0;
			await adminStatus(`keyrefused-pass-warm-${attempt}`, OUTSIDE);
			passthroughLoaded = !reachedAppsec("keyrefused-pass-warm-");
		}
		if (!passthroughLoaded) failures.push("after the pass through save the admin UI still reached the AppSec stand-in");
		const passedHost = await hostStatus("keyrefused-401-pass");
		if (passedHost !== 200) {
			failures.push(`with pass through and an unconfirmed AppSec 401 a host answered ${passedHost}, not 200`);
		}
		appsecStatus = 200;
		console.log("checked: an AppSec 401 passes only with a refusal the LAPI confirms, the admin UI skips local callers only");
	} finally {
		await must("PUT", "/settings/crowdsec", {
			enabled: savedCrowdsec.enabled,
			api_url: savedCrowdsec.api_url,
			appsec_url: savedCrowdsec.appsec_url,
			appsec_failure_action: savedCrowdsec.appsec_failure_action,
			admin_ui: savedCrowdsec.admin_ui,
			force: true,
		});
	}
} finally {
	await must("PUT", "/settings/runtime/network", { trusted_ips: savedEchoTrustedIps });
	for (const id of echoHosts) await must("DELETE", `/nginx/proxy-hosts/${id}`);
	echo.closeAllConnections();
	echo.close();
}

// HTTP-01 ($npmpro_https_redirect): on a Force HTTPS host the challenge path is answered on plain http, also with
// required mTLS; every other path, a normalised /../ included, is still redirected. No token is placed (the runner
// user cannot write the container's /data/public/acme-challenge), so a missing token answers 404.
for (const host of ["mtls.check.example.com", "redirect.check.example.com", "dead.check.example.com"]) {
	const challenge = await plainGet(host, "/.well-known/acme-challenge/config-check-missing");
	if (challenge.status !== 404) {
		failures.push(`HTTP-01 on ${host}: ${challenge.status} ${challenge.location ?? ""}, not 404 on plain http`);
	}
	for (const path of ["/", "/.well-known/acme-challenge/../config-check"]) {
		const other = await plainGet(host, path);
		if (other.status !== 301 || !other.location?.startsWith(`https://${host}/`)) {
			failures.push(`GET http://${host}${path}: ${other.status} ${other.location ?? ""}, not a 301 to https`);
		}
	}
}
console.log("checked: HTTP-01 on Force HTTPS hosts");

// Country rules before the Force HTTPS redirect: a host whose every location uses the list refuses a blocked visitor on
// plain http (403 page, or a closed connection for a dropping list); an allowed visitor and the ACME challenge are not
// refused; a host with a public location redirects first. nginx trusts X-Forwarded-For from 127.0.0.1, and in the test
// Country database 2.125.160.216 is GB, 89.160.20.112 SE and 216.160.83.56 US.
const FROM_GB = { "x-forwarded-for": "2.125.160.216" };
const FROM_SE = { "x-forwarded-for": "89.160.20.112" };
const FROM_US = { "x-forwarded-for": "216.160.83.56" };
// the countriesAllow list uses the global denied page, the stock landing page, which carries this marker
const DENIED_PAGE_MARK = 'id="npmpro-texts"';
async function answerOf(host, path, headers) {
	try {
		const done = await plainGet(host, path, headers);
		if (done.status === 301) return `301 ${done.location}`;
		if (done.status === 403) return done.text.includes(DENIED_PAGE_MARK) ? "403 page" : "403 bare";
		return String(done.status);
	} catch {
		return "closed";
	}
}
for (const [host, path, headers, want] of [
	["geo-early.check.example.com", "/", FROM_SE, "403 page"],
	["geo-early.check.example.com", "/app", FROM_SE, "403 page"],
	["geo-early.check.example.com", "/", FROM_GB, "301 https://geo-early.check.example.com/"],
	["geo-early.check.example.com", "/.well-known/acme-challenge/config-check-missing", FROM_SE, "404"],
	["geo-early-drop.check.example.com", "/", FROM_US, "closed"],
	["geo-early-drop.check.example.com", "/", FROM_GB, "301 https://geo-early-drop.check.example.com/"],
	["geo-late.check.example.com", "/", FROM_SE, "301 https://geo-late.check.example.com/"],
	["geo-late.check.example.com", "/open", FROM_SE, "301 https://geo-late.check.example.com/open"],
	// a direct request under the landing page prefix is redirected like any other path
	["geo-early.check.example.com", "/.npmpro-page/xyz", FROM_GB, "301 https://geo-early.check.example.com/.npmpro-page/xyz"],
	["geo-early.check.example.com", "/.npmpro-page/denied-1", FROM_GB, "301 https://geo-early.check.example.com/.npmpro-page/denied-1"],
	["geo-late.check.example.com", "/.npmpro-page/xyz", FROM_SE, "301 https://geo-late.check.example.com/.npmpro-page/xyz"],
]) {
	const got = await answerOf(host, path, headers);
	if (got !== want) failures.push(`GET http://${host}${path} from ${headers["x-forwarded-for"]}: ${got}, not ${want}`);
}
console.log("checked: country rules before the Force HTTPS redirect");

// The refusal of a ".." segment comes before maintenance mode, the country rules and the Force HTTPS redirect. The
// maintenance host answers 503 to any other path over https
for (const [path, want] of [
	["/", 503],
	["/app/x", 503],
	["/app/../x", 400],
	["/app/..;/x", 400],
]) {
	const { status } = await tlsGet("pages.check.example.com", path);
	if (status !== want) failures.push(`GET https://pages.check.example.com${path}: ${status}, not ${want}`);
}
for (const [host, path, headers, want] of [
	["pages.check.example.com", "/app/../x", {}, "400"],
	["geo-early.check.example.com", "/app/../x", FROM_SE, "400"],
	["geo-late.check.example.com", "/open/../x", FROM_GB, "400"],
]) {
	const got = await answerOf(host, path, headers);
	if (got !== want) failures.push(`GET http://${host}${path}: ${got}, not ${want}`);
}
console.log('checked: a ".." segment is refused before the other rules');

// Settings, Network, Redirect all HTTP to HTTPS: while it is on, a host with a certificate and without Force HTTPS
// redirects plain http to its https address with path and query; a host without a certificate, the HTTP-01 challenge,
// a trusted proxy that already has https and the silent default site (444) do not. Off before and after: every host
// answers itself. The hosts are not saved again by the setting.
const REDIRECT_HOSTS = {
	proxy: ["proxy-hosts", { forward_scheme: "http", forward_host: "127.0.0.1" }, "200"],
	redirection: [
		"redirection-hosts",
		{ forward_scheme: "https", forward_domain_name: "target.example.org", forward_http_code: 308 },
		"308",
	],
	dead: ["dead-hosts", {}, "404"],
	plain: ["proxy-hosts", { forward_scheme: "http", forward_host: "127.0.0.1", certificate_id: 0 }, "200"],
};
const redirectName = (name) => `redirect-all-${name}.check.example.com`;
const QUERY_PATH = "/some/page?a=1&b=%20x";
const FROM_HTTPS = { "x-forwarded-proto": "https" };
const networkPath = "/settings/runtime/network";
const savedNetwork = await must("GET", networkPath);
const savedSite = await must("GET", "/settings/default-site");
const redirectHosts = [];
// the reload is live when the probe answers as wanted twice in a row (10 s), an old worker may still take one request;
// the checks after it then run once
async function redirectLive(want) {
	let inRow = 0;
	for (let attempt = 0; attempt < 20 && inRow < 2; attempt += 1) {
		if (attempt > 0) await sleep(500);
		inRow = (await answerOf(redirectName("proxy"), "/", {})) === want ? inRow + 1 : 0;
	}
}
// a step that fails while the settings are put back is a failure, and the steps after it still run
async function putBack(method, path, body) {
	try {
		await must(method, path, body);
	} catch (err) {
		failures.push(`redirect all, putting back: ${err.message}`);
	}
}
async function expectAnswers(label, rows) {
	for (const [host, path, headers, want] of rows) {
		const got = await answerOf(host, path, headers);
		if (got !== want) failures.push(`${label}: GET http://${host}${path} ${JSON.stringify(headers)}: ${got}, not ${want}`);
	}
}
const asBefore = Object.entries(REDIRECT_HOSTS).map(([name, [, , own]]) => [redirectName(name), QUERY_PATH, {}, own]);
const backend = createServer((_, res) => res.end("redirect check"));
await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
try {
	for (const [name, [type, fields]] of Object.entries(REDIRECT_HOSTS)) {
		const host = await must("POST", `/nginx/${type}`, {
			domain_names: [redirectName(name)],
			certificate_id: certificateId,
			ssl_forced: false,
			...fields,
			...(fields.forward_host ? { forward_port: backend.address().port } : {}),
		});
		redirectHosts.push([type, host.id]);
	}
	const rows = async () => JSON.stringify(await Promise.all(redirectHosts.map(([type, id]) => stateOf(type, id))));
	const rowsBefore = await rows();
	await must("PUT", "/settings/default-site", { value: "444", meta: {} });
	await must("PUT", networkPath, { trusted_ips: ["127.0.0.1"], redirect_http: false });
	await redirectLive("200");
	await expectAnswers("redirect all off", asBefore);

	await must("PUT", networkPath, { redirect_http: true });
	await redirectLive(`301 https://${redirectName("proxy")}/`);
	const challenge = "/.well-known/acme-challenge/config-check-missing";
	await expectAnswers("redirect all on", [
		...["proxy", "redirection", "dead"].flatMap((name) => [
			[redirectName(name), QUERY_PATH, {}, `301 https://${redirectName(name)}${QUERY_PATH}`],
			[redirectName(name), challenge, {}, "404"],
		]),
		[redirectName("plain"), QUERY_PATH, {}, "200"],
		[redirectName("proxy"), QUERY_PATH, FROM_HTTPS, "200"],
		["redirect.check.example.com", "/", {}, "301 https://redirect.check.example.com/"],
		["unknown.example.org", "/", {}, "closed"],
	]);
	if ((await rows()) !== rowsBefore) failures.push("redirect all: the setting changed a host row");

	await must("PUT", networkPath, { redirect_http: false });
	await redirectLive("200");
	await expectAnswers("redirect all off again", asBefore);
	if ((await rows()) !== rowsBefore) failures.push("redirect all: switching it off changed a host row");
	console.log("checked: the redirect of all HTTP to HTTPS, on and off");
} catch (err) {
	failures.push(`redirect all: ${err.message}`);
} finally {
	const { trusted_ips, redirect_http } = savedNetwork;
	await putBack("PUT", networkPath, { trusted_ips, redirect_http });
	await putBack("PUT", "/settings/default-site", { value: savedSite.value, meta: savedSite.meta ?? {} });
	for (const [type, id] of redirectHosts) await putBack("DELETE", `/nginx/${type}/${id}`);
	backend.closeAllConnections();
	backend.close();
}

const broken = await must("POST", "/nginx/proxy-hosts", {
	domain_names: ["broken.check.example.com"],
	forward_scheme: "http",
	forward_host: "127.0.0.1",
	forward_port: 8080,
	advanced_config: "this_is_not_a_directive;",
});
const brokenState = await stateOf("proxy-hosts", broken.id);
if (brokenState.npmpro_nginx_online !== false) failures.push("negative control: a broken directive came back online");
else console.log("negative control: refused as it should be");
await must("DELETE", `/nginx/proxy-hosts/${broken.id}`);

// the balancing control: a group nginx refuses (a backup server with IP hash) must be refused by the API, before nginx
const refusedGroup = await call("POST", "/nginx/proxy-hosts", {
	...plainProxy("lb-refused"),
	npmpro_lb_method: "ip_hash",
	npmpro_servers: [{ host: "127.0.0.2", port: 8080, backup: true }],
});
if (refusedGroup.status !== 400 || refusedGroup.json?.error?.message_i18n !== "error.upstream.backup-method") {
	failures.push(`negative control: a group nginx refuses was accepted (${refusedGroup.status} ${refusedGroup.text})`);
} else console.log("negative control: a group nginx refuses was refused as it should be");

// Forward authentication without an upstream (none on the host, none as the Settings default) is refused by the API
const noUpstream = await call("POST", "/nginx/proxy-hosts", {
	...plainProxy("auth-no-upstream"),
	npmpro_auth_request: "authelia",
});
if (noUpstream.status !== 400 || noUpstream.json?.error?.message_i18n !== "error.auth-request-no-upstream") {
	failures.push(
		`negative control: forward authentication without an upstream was accepted (${noUpstream.status} ${noUpstream.text})`,
	);
} else console.log("negative control: forward authentication without an upstream was refused as it should be");

// the variant on disk is the database one: NPMpro's own geoip_country line loaded the fixture
await geoipState();

if (checked !== hosts.length) failures.push(`checked ${checked} of ${hosts.length} hosts`);
if (failures.length > 0) {
	console.error(failures.join("\n"));
	process.exit(1);
}
console.log(`${checked} hosts accepted by nginx`);
