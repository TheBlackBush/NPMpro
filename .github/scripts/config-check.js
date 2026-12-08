// Part of the image smoke test (.github/workflows/docker.yml): creates one host of each type through the API of a
// running NPMpro, and fails unless nginx accepted each of them. A host with a broken directive must come back offline,
// which proves the check can see a failure.
// Usage: CHECK_PASSWORD=... node .github/scripts/config-check.js <base URL>
// The instance must already be set up (the CSP check does that). Needs openssl.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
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
		"proxy with TLS, HTTP/3, access list, advanced and location config, a location, noindex, DENY, upstream compression, no response buffering",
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
			npmpro_proxy_response_buffering: true,
			locations: [{ path: "/app", forward_scheme: "http", forward_host: "127.0.0.1", forward_port: 8081 }],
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
	for (const [field, value] of Object.entries(stored ?? {})) {
		if (JSON.stringify(row[field]) !== JSON.stringify(value)) {
			failures.push(`${label}: ${field} stored as ${JSON.stringify(row[field])}, not ${JSON.stringify(value)}`);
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

// the variant on disk is the database one: NPMpro's own geoip_country line loaded the fixture
await geoipState();

if (checked !== hosts.length) failures.push(`checked ${checked} of ${hosts.length} hosts`);
if (failures.length > 0) {
	console.error(failures.join("\n"));
	process.exit(1);
}
console.log(`${checked} hosts accepted by nginx`);
