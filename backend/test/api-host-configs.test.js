import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";
import { addCertificate, countRows, created, fileExists, listDir, readConfig } from "./support/hosts.js";

// What the generated host configs contain (templates/proxy_host.conf, _common.conf, _upstream.conf,
// _proxy_host_custom_location.conf, redirection_host.conf, dead_host.conf, stream.conf) and which admin-only fields the
// host-config guard refuses. HTTP/2 is switched on for all hosts in the base nginx.conf (http2 on), so a host config
// has no http2 parameter. The reports at the end count hosts per type.

const ctx = {};
let counter = 0;
const body = (overrides = {}) => {
	counter += 1;
	return {
		domain_names: [`cfg${counter}.example.com`],
		forward_scheme: "http",
		forward_host: `10.0.3.${counter}`,
		forward_port: 8000 + counter,
		...overrides,
	};
};
const URL = "/nginx/proxy-hosts";
const RESPONSE_BUFFERING_MESSAGE =
	"npmpro_proxy_response_buffering must be one of on_auto, on_forced, ram_only_auto, ram_only_forced, off_auto, off_forced. true and false are not accepted: off_auto is the old true, on_auto the old false.";
const confOf = (id) => `data/nginx/proxy_host/${id}.conf`;
const PASS_AUTH_CLEARED = /proxy_set_header Authorization "";/u;
const PHP_REQUEST_ID_DROPPED = /fastcgi_param HTTP_X_NPMPRO_REQUEST_ID "" if_not_empty;/u;
const AUTHORIZATION_EMPTY = /Authorization ""/u;
const AUTHELIA_CHECK = /auth_request \/internal\/authelia\/authz;/u;
const ANY_AUTH_REQUEST = /auth_request/u;
const BUILT_IN_ACME = /location \^~ \/\.well-known\/acme-challenge\/ \{/gu;
const CUSTOM_ACME_PROXY_PASS = /proxy_pass http:\/\/upstream_\d+_location_0;/u;
const UNPREFIXED_HELPER = /location \/(?:\.within\.website\/|oauth2\/|outpost\.goauthentik\.io) /u;
const ACME_ROOT = /root \/data\/public\/acme-challenge;/u;
const NO_PROVIDER_CHECK = /auth_request \/|authelia\/authz|goauthentik|\/tinyauth/u;

const count = (text, regex) => (text.match(regex) ?? []).length;
const read = (file) => readConfig(ctx.api, file);
const configOf = async (host) => read(confOf(host.id));
const make = async (overrides, who = ctx.admin) => created(await who.post(URL, body(overrides)), "create");
// the text of a location block, up to the line that closes it at the same indent
const block = (config, header) => {
	const start = config.indexOf(header);
	assert.ok(start >= 0, `no "${header}" in the config`);
	const rest = config.slice(start);
	return rest.slice(0, rest.search(/\n\s*location /u) > 0 ? rest.search(/\n\s*location /u) : rest.length);
};

before(async () => {
	ctx.api = await startApi({
		env: {
			IPV4_BINDING: "0.0.0.0",
			IPV6_BINDING: "[::]",
			HTTP_PORT: "80",
			HTTPS_PORT: "443",
			DISABLE_HTTP: "false",
			DISABLE_IPV6: "false",
			DISABLE_H3_QUIC: "false",
		},
	});
	ctx.admin = await ctx.api.admin();
});
after(() => ctx.api?.stop());

it("writes the plain HTTP listeners and the server name of a host without a certificate", async () => {
	const host = await make({ domain_names: ["plain.example.com", "www.plain.example.com"] });
	const config = await configOf(host);
	assert.match(config, /server_name "plain\.example\.com" "www\.plain\.example\.com";/u);
	assert.match(config, /listen unix:\/run\/nginx\.sock;/u);
	assert.match(config, /listen 0\.0\.0\.0:80;/u);
	assert.match(config, /listen \[::\]:80;/u);
	assert.doesNotMatch(config, /ssl_certificate|ssl;|quic;/u);
	assert.match(config, /more_clear_headers "Strict-Transport-Security";/u);
	assert.match(config, /location \^~ \/\.well-known\/acme-challenge\/ \{\s+root \/data\/public\/acme-challenge;/u);
	assert.match(config, /include \/data\/custom_nginx\/server_proxy\.conf;/u);
});

it("writes an upstream for http and https, and proxy_pass with the scheme", async () => {
	const http = await make({ forward_scheme: "http", forward_host: "app.internal", forward_port: 3000 });
	const https = await make({ forward_scheme: "https", forward_host: "secure.internal", forward_port: 8443 });
	const first = await configOf(http);
	assert.match(
		first,
		new RegExp(
			`upstream upstream_${http.id} \\{\\s+zone upstream_${http.id} 128k;\\s+server app\\.internal:3000 resolve;\\s+\\}`,
			"u",
		),
	);
	assert.match(first, new RegExp(`proxy_pass http://upstream_${http.id};`, "u"));
	assert.match(first, /include proxy-headers\.conf;/u);
	assert.match(await configOf(https), new RegExp(`proxy_pass https://upstream_${https.id};`, "u"));
	assert.match(await configOf(https), /server secure\.internal:8443 resolve;/u);
});

it("splits a path off the forward host into the proxy_pass path", async () => {
	const host = await make({ forward_host: "app.internal/base/", forward_port: 80 });
	const config = await configOf(host);
	assert.match(config, /server app\.internal:80 resolve;/u);
	assert.match(config, new RegExp(`proxy_pass http://upstream_${host.id}/base/;`, "u"));
});

it("uses grpc_pass for gRPC, and no upstream or proxy_pass for a path or empty scheme", async () => {
	const grpc = await make({ forward_scheme: "grpc", forward_host: "rpc.internal", forward_port: 50051 });
	const grpcs = await make({ forward_scheme: "grpcs", forward_host: "rpcs.internal", forward_port: 50052 });
	assert.match(await configOf(grpc), new RegExp(`grpc_pass grpc://upstream_${grpc.id};`, "u"));
	assert.match(await configOf(grpc), /include grpc-headers\.conf;/u);
	assert.match(await configOf(grpcs), new RegExp(`grpc_pass grpcs://upstream_${grpcs.id};`, "u"));
	const files = await make({ forward_scheme: "path", forward_host: "/var/www/site", forward_port: 0 });
	const config = await configOf(files);
	assert.match(config, /root \/var\/www\/site;/u);
	assert.doesNotMatch(config, /upstream upstream_|proxy_pass http/u);
	const folder = await make({ forward_scheme: "path", forward_host: "/var/www/folder/", forward_port: 0 });
	assert.match(await configOf(folder), /alias \/var\/www\/folder\/;/u);
	const php = await make({
		forward_scheme: "path",
		forward_host: "/var/www/php",
		forward_port: 83,
		npmpro_fancyindex: true,
	});
	const phpConfig = await configOf(php);
	assert.match(phpConfig, /fancyindex on;/u);
	assert.match(phpConfig, /fastcgi_pass unix:\/run\/php83\.sock;/u);
	assert.match(phpConfig, PHP_REQUEST_ID_DROPPED);
	const empty = await make({ forward_scheme: "empty", forward_host: "", forward_port: 0 });
	assert.doesNotMatch(await configOf(empty), /proxy_pass http|grpc_pass|upstream upstream_/u);
});

it("keeps the forward options only where the scheme uses them", async () => {
	const proxy = await make({
		npmpro_crowdsec_appsec: true,
		npmpro_proxy_request_buffering: true,
		npmpro_proxy_response_buffering: "off_auto",
	});
	assert.equal(proxy.npmpro_proxy_request_buffering, true);
	assert.equal(proxy.npmpro_proxy_response_buffering, "off_auto");
	const config = await configOf(proxy);
	assert.match(config, /proxy_request_buffering off;/u);
	assert.match(config, /proxy_buffering off;/u);
	assert.match(config, /set \$crowdsec_disable_appsec 1;/u);
	// request buffering needs the AppSec switch, fancyindex needs the path scheme
	const plain = await make({ npmpro_proxy_request_buffering: true, npmpro_fancyindex: true });
	assert.equal(plain.npmpro_proxy_request_buffering, false);
	assert.equal(plain.npmpro_fancyindex, false);
	assert.equal(plain.npmpro_proxy_response_buffering, "on_auto");
	assert.doesNotMatch(await configOf(plain), /proxy_request_buffering/u);
	// a scheme that cannot use response buffering stores on_auto, on the host and on each location
	const grpc = await make({
		forward_scheme: "grpc",
		npmpro_proxy_response_buffering: "off_forced",
		locations: [
			{
				path: "/rpc",
				forward_scheme: "grpcs",
				forward_host: "10.0.4.2",
				forward_port: 9000,
				npmpro_proxy_response_buffering: "ram_only_forced",
			},
			{
				path: "/files/",
				forward_scheme: "path",
				forward_host: "/var/www/files/",
				npmpro_proxy_response_buffering: "off_auto",
			},
			{
				path: "/live",
				forward_scheme: "http",
				forward_host: "10.0.4.3",
				forward_port: 8080,
				npmpro_proxy_response_buffering: "off_auto",
			},
		],
	});
	assert.equal(grpc.npmpro_proxy_response_buffering, "on_auto");
	assert.deepEqual(
		grpc.locations.map((location) => location.npmpro_proxy_response_buffering),
		["on_auto", "on_auto", "off_auto"],
	);
});

const BOT_OFF = "npmpro_crowdsec_bot_detection_off";

it("stores the bot detection switch of a host and of a location, each with its own value", async () => {
	const target = { forward_host: "10.0.4.1", forward_port: 8080 };
	const made = await make({
		[BOT_OFF]: true,
		locations: [
			{ path: "/plain", ...target },
			{ path: "/app", ...target, [BOT_OFF]: true },
		],
	});
	const values = async () => {
		const row = (await ctx.admin.get(`${URL}/${made.id}`)).body;
		return [row[BOT_OFF], ...row.locations.map((location) => location[BOT_OFF])];
	};
	assert.deepEqual(await values(), [true, false, true]);
	// another field changes nothing here, and the AppSec switch does not touch the stored value
	assert.equal((await ctx.admin.put(`${URL}/${made.id}`, { npmpro_crowdsec_appsec: true })).status, 200);
	assert.deepEqual(await values(), [true, false, true]);
	assert.equal((await ctx.admin.put(`${URL}/${made.id}`, { [BOT_OFF]: false })).status, 200);
	assert.deepEqual(await values(), [false, false, true]);
	const plain = await make();
	assert.equal(plain[BOT_OFF], false);
	const refused = await ctx.admin.post(URL, body({ [BOT_OFF]: "yes" }));
	assert.equal(refused.status, 400);
});

const BOT_OFF_LINE = "set $crowdsec_disable_bot_detection 1;";
const countOf = (text, part) => text.split(part).length - 1;

it("writes the bot detection switch only into location / or the custom location that has it", async () => {
	const target = { forward_host: "10.0.4.1", forward_port: 8080 };
	const onHost = await configOf(await make({ [BOT_OFF]: true, locations: [{ path: "/plain", ...target }] }));
	assert.equal(countOf(onHost, BOT_OFF_LINE), 1);
	assert.ok(block(onHost, "location / {").includes(BOT_OFF_LINE));
	const onLocation = await configOf(await make({ locations: [{ path: "/app", ...target, [BOT_OFF]: true }] }));
	assert.equal(countOf(onLocation, BOT_OFF_LINE), 1);
	assert.ok(block(onLocation, 'location "/app" {').includes(BOT_OFF_LINE));
	// AppSec stays on for both
	assert.equal(countOf(onHost + onLocation, "set $crowdsec_disable_appsec"), 0);
});

it("writes the bot detection switch into the PHP location too, which does not run the set around it", async () => {
	const php = { forward_scheme: "path", forward_host: "/var/www/php", forward_port: 83 };
	const PHP_LOCATION = "location ~* [^/]\\.php(?:$|/) {";
	const onHost = await configOf(await make({ ...php, [BOT_OFF]: true }));
	assert.equal(countOf(onHost, BOT_OFF_LINE), 2);
	assert.ok(block(onHost, PHP_LOCATION).includes(BOT_OFF_LINE));
	const onLocation = await configOf(await make({ locations: [{ path: "/php", ...php, [BOT_OFF]: true }] }));
	assert.equal(countOf(onLocation, BOT_OFF_LINE), 2);
	assert.ok(block(onLocation, PHP_LOCATION).includes(BOT_OFF_LINE));
});

const APPSEC_OFF_LINE = "set $crowdsec_disable_appsec 1;";

it("writes Disable Crowdsec Appsec into the PHP location too, alone and beside the bot detection switch", async () => {
	const php = { forward_scheme: "path", forward_host: "/var/www/php", forward_port: 83 };
	const PHP_LOCATION = "location ~* [^/]\\.php(?:$|/) {";
	for (const botOff of [false, true]) {
		const switches = { npmpro_crowdsec_appsec: true, [BOT_OFF]: botOff };
		const onHost = await configOf(await make({ ...php, ...switches }));
		const onLocation = await configOf(await make({ locations: [{ path: "/php", ...php, ...switches }] }));
		for (const config of [onHost, onLocation]) {
			assert.equal(countOf(config, APPSEC_OFF_LINE), 2);
			assert.ok(block(config, PHP_LOCATION).includes(APPSEC_OFF_LINE));
			assert.equal(countOf(config, BOT_OFF_LINE), botOff ? 2 : 0);
			assert.equal(block(config, PHP_LOCATION).includes(BOT_OFF_LINE), botOff);
		}
	}
});

const BUFFERING_LINES = {
	on_auto: [],
	on_forced: ["proxy_ignore_headers X-Accel-Buffering;"],
	ram_only_auto: ["proxy_max_temp_file_size 0;"],
	ram_only_forced: ["proxy_max_temp_file_size 0;", "proxy_ignore_headers X-Accel-Buffering;"],
	off_auto: ["proxy_buffering off;"],
	off_forced: ["proxy_buffering off;", "proxy_ignore_headers X-Accel-Buffering;"],
};
const BUFFERING_DIRECTIVE = /^(?:proxy_buffering|proxy_max_temp_file_size|proxy_ignore_headers) /u;
const bufferingLines = (text) =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => BUFFERING_DIRECTIVE.test(line));

it("writes the response buffering lines of each mode in location / and in a custom location", async () => {
	for (const [mode, lines] of Object.entries(BUFFERING_LINES)) {
		const host = await make({
			npmpro_proxy_response_buffering: mode,
			locations: [
				{ path: "/live", forward_host: "10.0.4.1", forward_port: 8080, npmpro_proxy_response_buffering: mode },
			],
		});
		assert.equal(host.npmpro_proxy_response_buffering, mode);
		assert.equal(host.locations[0].npmpro_proxy_response_buffering, mode);
		const config = await configOf(host);
		// the directives of a mode share one template line; on_auto renders none
		const expected = lines.length > 0 ? [lines.join(" ")] : [];
		assert.deepEqual(bufferingLines(block(config, "location / {")), expected, `${mode} in location /`);
		assert.deepEqual(bufferingLines(block(config, 'location "/live" {')), expected, `${mode} in /live`);
	}
});

it("refuses true and false for response buffering with a message that names the modes", async () => {
	for (const [payload, where] of [
		[{ npmpro_proxy_response_buffering: true }, "the host"],
		[{ npmpro_proxy_response_buffering: false }, "the host"],
		[
			{ locations: [{ path: "/x", forward_host: "10.0.4.9", npmpro_proxy_response_buffering: true }] },
			"a location",
		],
	]) {
		const answer = await ctx.admin.post(URL, body(payload));
		assert.equal(answer.status, 400, `${where}: ${answer.text}`);
		assert.equal(answer.body.error.message, RESPONSE_BUFFERING_MESSAGE, where);
	}
	const unknown = await ctx.admin.post(URL, body({ npmpro_proxy_response_buffering: "fast" }));
	assert.equal(unknown.status, 400);
	assert.equal(unknown.body.error.message, RESPONSE_BUFFERING_MESSAGE);
});

it("writes noindex, the X-Frame-Options choice and the upstream compression switch", async () => {
	const host = await make({
		npmpro_noindex: true,
		npmpro_x_frame_options: "DENY",
		npmpro_upstream_compression: true,
	});
	const config = await configOf(host);
	assert.match(config, /include noindex-nofollow\.conf;/u);
	assert.match(config, /more_set_headers "X-Frame-Options: DENY";/u);
	assert.doesNotMatch(config, /proxy_set_header Accept-Encoding ""/u);
	const none = await make({ npmpro_x_frame_options: "none" });
	assert.match(await configOf(none), /more_clear_headers "X-Frame-Options";/u);
	assert.match(await configOf(none), /proxy_set_header Accept-Encoding "";/u);
	const upstream = await make({ npmpro_x_frame_options: "upstream" });
	assert.doesNotMatch(await configOf(upstream), /X-Frame-Options/u);
	assert.equal((await ctx.admin.post(URL, body({ npmpro_x_frame_options: "ALLOW" }))).status, 400);
});

it("writes the certificate, the TLS listeners and the HTTP/3 listener, and no HSTS without a forced redirect", async () => {
	const certificate = await addCertificate(ctx.api, { domain: "tls.example.com" });
	const host = await make({ domain_names: ["tls.example.com"], certificate_id: certificate });
	const config = await configOf(host);
	assert.match(config, /listen 0\.0\.0\.0:443 ssl;/u);
	assert.match(config, /listen \[::\]:443 ssl;/u);
	assert.match(config, /listen 0\.0\.0\.0:443 quic;/u);
	assert.match(config, new RegExp(`ssl_certificate /data/tls/custom/npm-${certificate}/fullchain\\.pem;`, "u"));
	assert.match(config, new RegExp(`ssl_certificate_key /data/tls/custom/npm-${certificate}/privkey\\.pem;`, "u"));
	assert.match(config, /# Custom TLS/u);
	// no forced redirect (only the one of Settings, Network, Redirect all HTTP to HTTPS): HTTP stays usable, HSTS is
	// cleared, and HTTP/3 is not announced
	assert.doesNotMatch(config, FORCE_HTTPS_REDIRECT);
	assert.match(config, /more_clear_headers "Strict-Transport-Security";/u);
	assert.doesNotMatch(config, /Alt-Svc/u);
	assert.doesNotMatch(config, /http2/u);
});

it("announces HTTP/3 only when the host asks for it", async () => {
	const certificate = await addCertificate(ctx.api, { domain: "h3.example.com" });
	const on = await make({
		domain_names: ["h3.example.com"],
		certificate_id: certificate,
		npmpro_http3_support: true,
	});
	assert.equal(on.npmpro_http3_support, true);
	assert.match(await configOf(on), /more_set_headers 'Alt-Svc: h3=":\$alt_svc_port"; ma=86400';/u);
	const off = await ctx.admin.put(`${URL}/${on.id}`, { npmpro_http3_support: false });
	assert.equal(off.status, 200, off.text);
	assert.doesNotMatch(await configOf(on), /Alt-Svc/u);
	// without a certificate the switch is dropped
	const bare = await make({ npmpro_http3_support: true });
	assert.equal(bare.npmpro_http3_support, false);
});

const FORCE_HTTPS_REDIRECT = /if \(\$npmpro_https_redirect\) \{\s+return 301 https:/u;
const FORCE_HTTPS_REDIRECT_FULL =
	/if \(\$npmpro_https_redirect\) \{\s+return 301 https:\/\/\$host\$is_request_port\$request_port\$request_uri;/u;
const REDIRECT_ALL = /\$npmpro_https_redirect_all/u;
const REDIRECT_ALL_FULL =
	/if \(\$npmpro_https_redirect_all\) \{\s+return 301 https:\/\/\$host\$is_request_port\$request_port\$request_uri;\s+\}/gu;
const FIRST_LOCATION = /^\s*location /mu;
const PROTO_ONLY_REDIRECT = /\$npmpro_forwarded_proto = "http"/u;
const OLD_PROTO_CHECKS = /\$http_x_forwarded_proto|if \(\$scheme = "http"\)/u;

it("forces HTTPS and HSTS by the forwarded proto of a trusted proxy", async () => {
	const certificate = await addCertificate(ctx.api, { domain: "proto.example.com" });
	const host = await make({
		domain_names: ["proto.example.com"],
		certificate_id: certificate,
		ssl_forced: true,
		hsts_enabled: true,
	});
	const config = await configOf(host);
	assert.match(config, FORCE_HTTPS_REDIRECT);
	assert.doesNotMatch(config, PROTO_ONLY_REDIRECT);
	assert.doesNotMatch(config, OLD_PROTO_CHECKS);
});
it("redirects HTTP to HTTPS when SSL is forced, and writes HSTS with or without subdomains", async () => {
	const certificate = await addCertificate(ctx.api, { domain: "hsts.example.com" });
	const forced = await make({ domain_names: ["hsts.example.com"], certificate_id: certificate, ssl_forced: true });
	const forcedConfig = await configOf(forced);
	assert.match(forcedConfig, FORCE_HTTPS_REDIRECT_FULL);
	assert.match(forcedConfig, /more_clear_headers "Strict-Transport-Security";/u);
	assert.doesNotMatch(forcedConfig, /more_set_headers "Strict-Transport-Security/u);
	const hsts = await ctx.admin.put(`${URL}/${forced.id}`, { hsts_enabled: true });
	assert.equal(hsts.status, 200, hsts.text);
	assert.match(await configOf(forced), /more_set_headers "Strict-Transport-Security: \$hsts_header";/u);
	assert.doesNotMatch(await configOf(forced), /more_clear_headers "Strict-Transport-Security"/u);
	const subdomains = await ctx.admin.put(`${URL}/${forced.id}`, { hsts_subdomains: true });
	assert.equal(subdomains.body.hsts_subdomains, true);
	assert.match(
		await configOf(forced),
		/more_set_headers "Strict-Transport-Security: \$hsts_includeSubDomains_header";/u,
	);
	// turning the redirect off turns HSTS and its subdomain switch off with it
	const off = await ctx.admin.put(`${URL}/${forced.id}`, { ssl_forced: false });
	assert.equal(off.body.ssl_forced, false);
	assert.equal(off.body.hsts_enabled, false);
	assert.equal(off.body.hsts_subdomains, false);
	assert.doesNotMatch(await configOf(forced), FORCE_HTTPS_REDIRECT);
	assert.doesNotMatch(await configOf(forced), /more_set_headers "Strict-Transport/u);
});

it("asks the redirect of all HTTP on a host with a certificate and without Force HTTPS, on every HTTP host type", async () => {
	const types = {
		"/nginx/proxy-hosts": ["proxy_host", { forward_scheme: "http", forward_host: "10.0.0.1", forward_port: 80 }],
		"/nginx/redirection-hosts": [
			"redirection_host",
			{ forward_scheme: "https", forward_domain_name: "to.example.com", forward_http_code: 308 },
		],
		"/nginx/dead-hosts": ["dead_host", {}],
	};
	let made = 0;
	const configFor = async (url, { certificate, forced }) => {
		made += 1;
		const domain = `redirect-all-${made}.example.com`;
		const [folder, fields] = types[url];
		const response = await ctx.admin.post(url, {
			domain_names: [domain],
			...fields,
			certificate_id: certificate ? await addCertificate(ctx.api, { domain }) : 0,
			ssl_forced: forced,
		});
		const host = await created(response, url);
		return read(`data/nginx/${folder}/${host.id}.conf`);
	};
	for (const url of Object.keys(types)) {
		const open = await configFor(url, { certificate: true, forced: false });
		assert.equal(open.match(REDIRECT_ALL_FULL)?.length, 1, url);
		assert.doesNotMatch(open, FORCE_HTTPS_REDIRECT, url);
		// the redirect of the whole server: before its first location
		assert.ok(open.search(REDIRECT_ALL) < open.search(FIRST_LOCATION), url);
		// Force HTTPS has its own line, a host without a certificate has none: it stays on HTTP
		assert.doesNotMatch(await configFor(url, { certificate: true, forced: true }), REDIRECT_ALL, url);
		assert.doesNotMatch(await configFor(url, { certificate: false, forced: false }), REDIRECT_ALL, url);
	}
});

it("answers the ACME challenge on plain http on a host with required mTLS and Force HTTPS", async () => {
	const certificate = await addCertificate(ctx.api, { domain: "acme-mtls.example.com" });
	const ca = await addCertificate(ctx.api, { provider: "mtls", domain: "acme-mtls-ca.example.com" });
	const host = await make({
		domain_names: ["acme-mtls.example.com"],
		certificate_id: certificate,
		npmpro_mtls_certificate_id: ca,
	});
	assert.equal(host.ssl_forced, true);
	const config = await configOf(host);
	assert.match(config, /ssl_verify_client on;/u);
	assert.match(config, FORCE_HTTPS_REDIRECT_FULL);
	assert.doesNotMatch(config, PROTO_ONLY_REDIRECT);
	assert.equal(count(config, BUILT_IN_ACME), 1);
});

it("gives a Force HTTPS redirection host and 404 host the same challenge exemption", async () => {
	const certificate = await addCertificate(ctx.api, { domain: "acme-forced.example.com" });
	const redirect = await created(
		await ctx.admin.post("/nginx/redirection-hosts", {
			domain_names: ["acme-forced.example.com"],
			forward_domain_name: "t.example.org",
			certificate_id: certificate,
			ssl_forced: true,
		}),
		"redirect",
	);
	const dead = await created(
		await ctx.admin.post("/nginx/dead-hosts", {
			domain_names: ["acme-forced2.example.com"],
			certificate_id: certificate,
			ssl_forced: true,
		}),
		"dead",
	);
	for (const file of [`data/nginx/redirection_host/${redirect.id}.conf`, `data/nginx/dead_host/${dead.id}.conf`]) {
		const config = await read(file);
		assert.match(config, FORCE_HTTPS_REDIRECT_FULL, file);
		assert.doesNotMatch(config, PROTO_ONLY_REDIRECT, file);
		assert.equal(count(config, BUILT_IN_ACME), 1, file);
	}
});

it("sends the plain http challenge to a custom location that takes the challenge path on a Force HTTPS host", async () => {
	const certificate = await addCertificate(ctx.api, { domain: "acme-own.example.com" });
	const host = await make({
		domain_names: ["acme-own.example.com"],
		certificate_id: certificate,
		ssl_forced: true,
		locations: [
			{
				path: "/.well-known/acme-challenge/",
				forward_scheme: "http",
				forward_host: "10.9.8.7",
				forward_port: 8081,
			},
		],
	});
	const config = await configOf(host);
	assert.match(config, FORCE_HTTPS_REDIRECT_FULL);
	assert.equal(count(config, BUILT_IN_ACME), 0);
	assert.match(config, CUSTOM_ACME_PROXY_PASS);
});

it("drops SSL, HSTS and HTTP/3 when a host has no certificate", async () => {
	const host = await make({
		ssl_forced: true,
		hsts_enabled: true,
		hsts_subdomains: true,
		npmpro_http3_support: true,
	});
	assert.equal(host.ssl_forced, false);
	assert.equal(host.hsts_enabled, false);
	assert.equal(host.hsts_subdomains, false);
	assert.equal(host.npmpro_http3_support, false);
	assert.doesNotMatch(await configOf(host), /ssl|quic|return 301 https/u);
});

it("requires a client certificate when an mTLS certificate is set, and forces SSL with it", async () => {
	const certificate = await addCertificate(ctx.api, { domain: "mtls.example.com" });
	const ca = await addCertificate(ctx.api, { provider: "mtls", domain: "ca.example.com" });
	const strict = await make({
		domain_names: ["mtls.example.com"],
		certificate_id: certificate,
		npmpro_mtls_certificate_id: ca,
	});
	assert.equal(strict.ssl_forced, true);
	const config = await configOf(strict);
	assert.match(config, /ssl_verify_client on;/u);
	assert.match(config, new RegExp(`ssl_client_certificate /data/tls/mtls/npm-${ca}\\.pem;`, "u"));
	const optional = await ctx.admin.put(`${URL}/${strict.id}`, {
		npmpro_mtls_verify_client_optional: true,
		ssl_forced: false,
	});
	assert.equal(optional.status, 200, optional.text);
	assert.match(await configOf(strict), /ssl_verify_client optional;/u);
	// an mTLS certificate is no server certificate, and a server certificate is no CA
	const swapped = await ctx.admin.post(URL, body({ certificate_id: ca }));
	assert.equal(swapped.body.error.message_i18n, "error.certificate.is-mtls");
	const notCa = await ctx.admin.post(
		URL,
		body({ certificate_id: certificate, npmpro_mtls_certificate_id: certificate }),
	);
	assert.equal(notCa.body.error.message_i18n, "error.certificate.not-mtls");
});

it("includes the basic auth and allow rules of an access list, and writes its password file", async () => {
	const list = await ctx.admin.post("/nginx/access-lists", {
		name: "Staff",
		satisfy_any: true,
		items: [{ username: "bob", password: "bobs-password-1" }],
		clients: [
			{ address: "10.1.0.0/16", directive: "allow" },
			{ address: "all", directive: "deny" },
		],
	});
	assert.equal(list.status, 201, list.text);
	const host = await make({ npmpro_access_list_type: "custom", npmpro_access_list_ids: [list.body.id] });
	const config = await configOf(host);
	assert.match(
		config,
		new RegExp(
			`auth_basic\\s+"basic access authentication required";\\s+auth_basic_user_file\\s+/data/access/${list.body.id};`,
			"u",
		),
	);
	const main = block(config, "location / {");
	assert.match(main, /auth_basic_user_file\s+\/data\/access\/\d+;/u);
	assert.match(main, /allow 10\.1\.0\.0\/16;\s+deny all;/u);
	assert.match(main, /satisfy any;/u);
	assert.match(main, /proxy_set_header Authorization "";/u);
	assert.match(main, /grpc_set_header Authorization "";/u);
	const passwords = await read(`data/access/${list.body.id}`);
	assert.match(passwords, /^bob:/mu);
	assert.doesNotMatch(passwords, /bobs-password-1/u);
	// public again: the include is gone
	const publicHost = await ctx.admin.put(`${URL}/${host.id}`, {
		npmpro_access_list_type: "public",
		npmpro_access_list_ids: [],
	});
	assert.equal(publicHost.status, 200, publicHost.text);
	assert.doesNotMatch(await configOf(host), /auth_basic\s+"|allow 10\.1/u);
});

it("passes the Authorization header on when the access list has pass_auth", async () => {
	const list = await ctx.admin.post("/nginx/access-lists", {
		name: "Passing",
		pass_auth: true,
		items: [{ username: "carol", password: "carols-password-1" }],
	});
	assert.equal(list.status, 201, list.text);
	const host = await make({ npmpro_access_list_type: "custom", npmpro_access_list_ids: [list.body.id] });
	const main = block(await configOf(host), "location / {");
	assert.match(main, /auth_basic_user_file/u);
	assert.doesNotMatch(main, /Authorization ""/u);
});

it("passes the Authorization header on only when every list with users has pass_auth", async () => {
	const lists = [];
	for (const [name, pass_auth] of [
		["Pass-1", true],
		["NoPass-2", false],
	]) {
		const list = await ctx.admin.post("/nginx/access-lists", {
			name,
			pass_auth,
			items: [{ username: name.toLowerCase(), password: `${name}-password-1` }],
		});
		assert.equal(list.status, 201, list.text);
		lists.push(list.body.id);
	}
	const mixed = await make({ npmpro_access_list_type: "custom", npmpro_access_list_ids: lists });
	assert.match(block(await configOf(mixed), "location / {"), PASS_AUTH_CLEARED);
	// a list without users (rules only) does not count
	const rulesOnly = await ctx.admin.post("/nginx/access-lists", {
		name: "Rules-3",
		pass_auth: false,
		clients: [{ address: "10.1.0.0/16", directive: "allow" }],
	});
	const passing = await make({
		npmpro_access_list_type: "custom",
		npmpro_access_list_ids: [lists[0], rulesOnly.body.id],
	});
	assert.doesNotMatch(block(await configOf(passing), "location / {"), AUTHORIZATION_EMPTY);
});

it("merges two access lists into one file for the host and removes the file with the host", async () => {
	const lists = [];
	for (const name of ["First", "Second"]) {
		const list = await ctx.admin.post("/nginx/access-lists", {
			name,
			items: [{ username: name.toLowerCase(), password: `${name}-password-1` }],
		});
		lists.push(list.body.id);
	}
	const host = await make({ npmpro_access_list_type: "custom", npmpro_access_list_ids: lists });
	const config = await configOf(host);
	const file = config.match(/auth_basic_user_file\s+(?<file>\S+);/u).groups.file;
	assert.match(file, /^\/data\/access\//u);
	const merged = await read(file.slice(1));
	assert.match(merged, /^first:/mu);
	assert.match(merged, /^second:/mu);
	assert.equal((await ctx.admin.delete(`${URL}/${host.id}`)).status, 200);
	assert.equal(await fileExists(ctx.api, file.slice(1)), false);
	// the lists themselves stay
	assert.equal(await fileExists(ctx.api, `data/access/${lists[0]}`), true);
});

it("refuses an access list that does not exist, and a custom type without a list", async () => {
	const rows = await countRows(ctx.api, "proxy_host");
	const missing = await ctx.admin.post(
		URL,
		body({ npmpro_access_list_type: "custom", npmpro_access_list_ids: [9999] }),
	);
	assert.equal(missing.status, 400, missing.text);
	assert.match(missing.body.error.message, /access list/iu);
	const none = await ctx.admin.post(URL, body({ npmpro_access_list_type: "custom" }));
	assert.equal(none.status, 400);
	assert.equal(await countRows(ctx.api, "proxy_host"), rows);
});

it("writes custom locations with their own upstream, scheme, access list and flags", async () => {
	const list = await ctx.admin.post("/nginx/access-lists", {
		name: "Admin area",
		items: [{ username: "root", password: "root-password-1" }],
	});
	const host = await make({
		locations: [
			{
				path: "/admin",
				forward_scheme: "https",
				forward_host: "admin.internal",
				forward_port: 9443,
				npmpro_access_list_type: "custom",
				npmpro_access_list_ids: [list.body.id],
				npmpro_noindex: true,
			},
			{
				path: "/rpc",
				location_type: "= ",
				forward_scheme: "grpc",
				forward_host: "rpc.internal",
				forward_port: 50051,
			},
			{
				path: "/files/",
				location_type: "^~ ",
				forward_scheme: "path",
				forward_host: "/var/www/files/",
				forward_port: 0,
			},
			{ path: "/off", forward_host: "off.internal", npmpro_enabled: false },
		],
	});
	const config = await configOf(host);
	const admin = block(config, 'location "/admin" {');
	assert.match(admin, /auth_basic_user_file/u);
	assert.match(admin, new RegExp(`proxy_pass https://upstream_${host.id}_location_0;`, "u"));
	assert.match(admin, /include noindex-nofollow\.conf;/u);
	assert.match(
		config,
		new RegExp(`upstream upstream_${host.id}_location_0 \\{[^}]*server admin\\.internal:9443 resolve;`, "u"),
	);
	assert.match(
		block(config, 'location = "/rpc" {'),
		new RegExp(`grpc_pass grpc://upstream_${host.id}_location_1;`, "u"),
	);
	assert.match(block(config, 'location ^~ "/files/" {'), /alias \/var\/www\/files\/;/u);
	// the main location has no basic auth, a disabled location is left out
	assert.doesNotMatch(block(config, "location / {"), /auth_basic_user_file/u);
	assert.doesNotMatch(config, /\/off|off\.internal/u);
});

const ACME_PATH = "/.well-known/acme-challenge/";

it("a custom location with exactly /.well-known/acme-challenge/ replaces the built-in ACME location, plain prefix and ^~", async () => {
	for (const [location_type, header] of [
		["", `location "${ACME_PATH}" {`],
		["^~ ", `location ^~ "${ACME_PATH}" {`],
	]) {
		const host = await make({
			locations: [{ path: ACME_PATH, location_type, forward_host: "10.7.7.7", forward_port: 8080 }],
		});
		const config = await configOf(host);
		assert.equal(count(config, BUILT_IN_ACME), 0, `type "${location_type}"`);
		assert.doesNotMatch(config, ACME_ROOT);
		assert.equal(config.split(header).length - 1, 1, header);
		assert.match(block(config, header), CUSTOM_ACME_PROXY_PASS);
	}
});

it("keeps the built-in ACME location for other types, the path without a slash, a deeper path and a disabled location", async () => {
	const cases = [
		{ path: ACME_PATH, location_type: "= " },
		{ path: "^/\\.well-known/acme-challenge/", location_type: "~ " },
		{ path: ACME_PATH, location_type: "~* " },
		{ path: "/.well-known/acme-challenge", location_type: "" },
		{ path: "/.well-known/acme-challenge/sub/", location_type: "" },
		{ path: ACME_PATH, location_type: "", npmpro_enabled: false },
	];
	for (const entry of cases) {
		const host = await make({ locations: [{ ...entry, forward_host: "10.7.7.8", forward_port: 8080 }] });
		assert.equal(count(await configOf(host), BUILT_IN_ACME), 1, JSON.stringify(entry));
	}
});

it("a hand-quoted stored path counts as the override", async () => {
	const host = await make({
		locations: [{ path: `"${ACME_PATH}"`, location_type: "", forward_host: "10.7.7.9", forward_port: 8080 }],
	});
	assert.equal(count(await configOf(host), BUILT_IN_ACME), 0);
});

it("redirection and 404 hosts keep the built-in ACME location with ^~", async () => {
	const redirection = await created(
		await ctx.admin.post("/nginx/redirection-hosts", {
			domain_names: ["acme-redir.example.com"],
			forward_domain_name: "target.example.org",
			forward_scheme: "https",
			forward_http_code: 301,
		}),
		"create",
	);
	const dead = await created(
		await ctx.admin.post("/nginx/dead-hosts", { domain_names: ["acme-dead.example.com"] }),
		"create",
	);
	assert.equal(count(await read(`data/nginx/redirection_host/${redirection.id}.conf`), BUILT_IN_ACME), 1);
	assert.equal(count(await read(`data/nginx/dead_host/${dead.id}.conf`), BUILT_IN_ACME), 1);
});

it("puts ^~ on the built-in forward authentication prefix locations", async () => {
	const wanted = {
		anubis: "location ^~ /.within.website/ {",
		oauth2proxy: "location ^~ /oauth2/ {",
		authentik: "location ^~ /outpost.goauthentik.io {",
	};
	for (const [provider, header] of Object.entries(wanted)) {
		const host = await make({
			npmpro_auth_request: provider,
			npmpro_auth_request_upstream: "http://127.0.0.1:9000",
		});
		const config = await configOf(host);
		assert.ok(config.includes(header), header);
		assert.equal(config.includes("location = /oauth2/auth {"), provider === "oauth2proxy");
		assert.doesNotMatch(config, UNPREFIXED_HELPER);
	}
});

it("quotes names and paths so they cannot leave their directive", async () => {
	const regex = '~^a"b;c{2}$';
	const host = await make({
		domain_names: [regex, "*.wild.example.com"],
		locations: [{ path: "/a;b{c}", forward_host: "10.9.9.9" }],
	});
	const config = await configOf(host);
	assert.match(config, /server_name "~\^a\\"b;c\{2\}\$" "\*\.wild\.example\.com";/u);
	assert.match(config, /location "\/a;b\{c\}" \{/u);
});

it("writes the advanced config of an administrator into the host and into a location", async () => {
	const host = await make({
		advanced_config: "add_header X-Host-Advanced one;",
		npmpro_location_config: "add_header X-Main-Location two;",
		locations: [{ path: "/loc", forward_host: "10.9.9.8", advanced_config: "add_header X-Loc-Advanced three;" }],
	});
	assert.equal(host.advanced_config, "add_header X-Host-Advanced one;");
	const config = await configOf(host);
	assert.match(config, /add_header X-Host-Advanced one;[\s\S]*include \/data\/custom_nginx\/server_proxy\.conf;/u);
	assert.match(block(config, "location / {"), /add_header X-Main-Location two;/u);
	assert.match(block(config, 'location "/loc" {'), /add_header X-Loc-Advanced three;/u);
	assert.doesNotMatch(block(config, 'location "/loc" {'), /X-Main-Location/u);
});

const KEEP_SCHEME_REDIRECT = /return 301 \$npmpro_forwarded_proto:\/\/t\.example\.org\$request_uri;/u;
const CONNECTION_SCHEME_REDIRECT = /\$scheme:\/\//u;
const HTTPS_REDIRECT = /return 301 https:\/\/t\.example\.org\$request_uri;/u;
const HTTP_REDIRECT = /return 301 http:\/\/t\.example\.org\$request_uri;/u;

it("a redirection host that keeps the scheme follows a trusted proxy's X-Forwarded-Proto, a fixed scheme stays", async () => {
	const configFor = async (name, scheme) => {
		const host = await created(
			await ctx.admin.post("/nginx/redirection-hosts", {
				domain_names: [`${name}.example.com`],
				forward_domain_name: "t.example.org",
				forward_scheme: scheme,
				forward_http_code: 301,
				preserve_path: true,
			}),
			name,
		);
		assert.equal(host.forward_scheme, scheme);
		return read(`data/nginx/redirection_host/${host.id}.conf`);
	};
	const keep = await configFor("keep-scheme", "$scheme");
	assert.match(keep, KEEP_SCHEME_REDIRECT);
	assert.doesNotMatch(keep, CONNECTION_SCHEME_REDIRECT);
	assert.match(await configFor("fixed-https", "https"), HTTPS_REDIRECT);
	assert.match(await configFor("fixed-http", "http"), HTTP_REDIRECT);
});

it("gives a redirection host and a 404 host the certificate, HSTS and the HTTP/3 header of the shared block", async () => {
	const certificate = await addCertificate(ctx.api, { domain: "shared-tls.example.com" });
	const redirect = await created(
		await ctx.admin.post("/nginx/redirection-hosts", {
			domain_names: ["shared-tls.example.com"],
			forward_domain_name: "t.example.org",
			certificate_id: certificate,
			ssl_forced: true,
			hsts_enabled: true,
			npmpro_http3_support: true,
		}),
		"redirect",
	);
	const config = await read(`data/nginx/redirection_host/${redirect.id}.conf`);
	assert.match(config, /listen 0\.0\.0\.0:443 ssl;/u);
	assert.match(config, new RegExp(`ssl_certificate /data/tls/custom/npm-${certificate}/fullchain\\.pem;`, "u"));
	assert.match(config, /Strict-Transport-Security: \$hsts_header/u);
	assert.match(config, /Alt-Svc/u);
	const dead = await created(
		await ctx.admin.post("/nginx/dead-hosts", {
			domain_names: ["shared-tls2.example.com"],
			certificate_id: certificate,
			ssl_forced: true,
		}),
		"dead",
	);
	assert.match(await read(`data/nginx/dead_host/${dead.id}.conf`), /return 301 https:/u);
});

it("writes a stream with TLS, the PROXY protocol and the certificate the host uses", async () => {
	const certificate = await addCertificate(ctx.api, { domain: "stream.example.com" });
	const stream = await created(
		await ctx.admin.post("/nginx/streams", {
			incoming_port: "9600",
			forwarding_host: "10.0.4.1",
			forwarding_port: "443",
			tcp_forwarding: true,
			certificate_id: certificate,
			npmpro_proxy_protocol_forwarding: 2,
		}),
		"stream",
	);
	const config = await read(`data/nginx/stream/${stream.id}.conf`);
	assert.match(config, /# 9600 TCP: true UDP: false/u);
	assert.match(config, /listen 0\.0\.0\.0:9600 ssl reuseport deferred so_keepalive=on;/u);
	assert.match(config, /listen \[::\]:9600 ssl reuseport deferred so_keepalive=on;/u);
	assert.match(config, /proxy_protocol v2;/u);
	assert.match(config, new RegExp(`ssl_certificate /data/tls/custom/npm-${certificate}/fullchain\\.pem;`, "u"));
});

it("does not let a user with manage set a custom location's advanced config or a path outside /var/www", async () => {
	const user = await ctx.api.limited({
		visibility: "user",
		proxy_hosts: "manage",
		access_lists: "view",
		certificates: "view",
	});
	const rows = await countRows(ctx.api, "proxy_host");
	const files = await listDir(ctx.api, "data/nginx/proxy_host");
	const advanced = await ctx.api.limited({
		visibility: "user",
		proxy_hosts: "manage",
		access_lists: "view",
		certificates: "view",
	});
	for (const attempt of [
		[
			advanced,
			{ locations: [{ path: "/a", forward_host: "10.1.1.1", advanced_config: "return 200;" }] },
			403,
			"error.advanced-config-admin-only",
		],
		[user, { npmpro_location_config: "return 200;" }, 403, "error.advanced-config-admin-only"],
		[user, { advanced_config: "return 200;" }, 403, "error.advanced-config-admin-only"],
		[user, { forward_scheme: "path", forward_host: "/etc", forward_port: 0 }, 400, "error.path-scheme-webroot"],
		[
			user,
			{ forward_scheme: "path", forward_host: "/var/www/../etc", forward_port: 0 },
			400,
			"error.path-scheme-webroot",
		],
		[
			user,
			{ forward_scheme: "path", forward_host: "/var/www2", forward_port: 0 },
			400,
			"error.path-scheme-webroot",
		],
		[user, { forward_scheme: "path", forward_host: "relative", forward_port: 0 }, 400, "error.path-scheme-webroot"],
		[
			user,
			{ locations: [{ path: "/p", forward_scheme: "path", forward_host: "/etc/", forward_port: 0 }] },
			400,
			"error.path-scheme-webroot",
		],
		[
			user,
			{ locations: [{ path: "/p", forward_scheme: "path", forward_host: "/var/www/a/", forward_port: 0 }] },
			400,
			"error.path-scheme-alias-prefix",
		],
	]) {
		const [who, extra, status, code] = attempt;
		const answer = await who.post(URL, body(extra));
		assert.equal(answer.status, status, JSON.stringify(extra));
		assert.equal(answer.body.error.message_i18n, code, JSON.stringify(extra));
	}
	assert.equal(await countRows(ctx.api, "proxy_host"), rows);
	assert.deepEqual(await listDir(ctx.api, "data/nginx/proxy_host"), files);
	const allowed = await user.post(
		URL,
		body({ forward_scheme: "path", forward_host: "/var/www/mine", forward_port: 0 }),
	);
	assert.equal(allowed.status, 201, allowed.text);
	assert.match(await configOf(allowed.body), /root \/var\/www\/mine;/u);
});

it("refuses an administrator's folder location without the trailing slash, and keeps a stored one", async () => {
	const folder = { path: "/p", forward_scheme: "path", forward_host: "/var/www/a/", forward_port: 0 };
	const refused = await ctx.admin.post(URL, body({ locations: [folder] }));
	assert.equal(refused.status, 400, refused.text);
	assert.equal(refused.body.error.message_i18n, "error.path-scheme-alias-prefix");
	const host = await make({ locations: [{ ...folder, path: "/p/" }] });
	// a location stored before the rule (written to the table directly) keeps saving
	await ctx.api.db("npmpro_location").where({ proxy_host_id: host.id }).update({ path: "/p" });
	const kept = await ctx.admin.put(`${URL}/${host.id}`, { forward_port: 8099, locations: [folder] });
	assert.equal(kept.status, 200, kept.text);
});

it("lets a user with manage keep what an administrator set, and refuses a change of it", async () => {
	const user = await ctx.api.limited({
		visibility: "user",
		proxy_hosts: "manage",
		access_lists: "view",
		certificates: "view",
	});
	const host = await make({
		advanced_config: "add_header X-Keep yes;",
		locations: [{ path: "/k", forward_host: "10.5.5.5", advanced_config: "add_header X-Loc-Keep yes;" }],
	});
	assert.equal((await ctx.admin.put(`/users/${user.user.id}/permissions`, { visibility: "all" })).status, 200);
	// the same value and an omitted value keep the stored config, a different one is refused
	const same = await user.put(`${URL}/${host.id}`, { advanced_config: "add_header X-Keep yes;", forward_port: 8123 });
	assert.equal(same.status, 200, same.text);
	assert.equal(same.body.forward_port, 8123);
	const kept = await user.put(`${URL}/${host.id}`, {
		forward_port: 8124,
		locations: [{ path: "/k", forward_host: "10.5.5.5" }],
	});
	assert.equal(kept.status, 200, kept.text);
	assert.equal(kept.body.advanced_config, "add_header X-Keep yes;");
	assert.equal(kept.body.locations[0].advanced_config, "add_header X-Loc-Keep yes;");
	assert.match(await configOf(host), /add_header X-Loc-Keep yes;/u);
	const changed = await user.put(`${URL}/${host.id}`, { advanced_config: "add_header X-Other yes;" });
	assert.equal(changed.status, 403);
	const locationChanged = await user.put(`${URL}/${host.id}`, {
		locations: [{ path: "/k", forward_host: "10.5.5.5", advanced_config: "return 200;" }],
	});
	assert.equal(locationChanged.status, 403);
	assert.equal(
		(await ctx.api.db("proxy_host").where({ id: host.id }).first()).advanced_config,
		"add_header X-Keep yes;",
	);
});

it("counts the hosts per type in the report, only the own ones for visibility user, and the hosts with an error", async () => {
	const api = ctx.api;
	const own = await api.limited({
		visibility: "user",
		proxy_hosts: "manage",
		redirection_hosts: "manage",
		dead_hosts: "manage",
		streams: "manage",
		access_lists: "view",
		certificates: "view",
	});
	const total = async (table) => countRows(api, table);
	const before = (await ctx.admin.get("/reports/hosts")).body;
	assert.equal(before.proxy, await total("proxy_host"));
	assert.equal(before.redirection, await total("redirection_host"));
	assert.equal(before.dead, await total("dead_host"));
	assert.equal(before.stream, await total("stream"));
	assert.equal(before.access_list, await total("access_list"));
	assert.equal(before.certificate, await total("certificate"));
	assert.deepEqual(before.errors, { proxy: 0, redirection: 0, dead: 0, stream: 0 });
	assert.deepEqual((await own.get("/reports/hosts")).body.proxy, 0);

	await created(await own.post(URL, body()), "proxy");
	await created(
		await own.post("/nginx/redirection-hosts", {
			domain_names: ["rep-r.example.com"],
			forward_domain_name: "t.example.org",
		}),
		"redirection",
	);
	await created(await own.post("/nginx/dead-hosts", { domain_names: ["rep-d.example.com"] }), "dead");
	await created(
		await own.post("/nginx/streams", { incoming_port: "9700", forwarding_host: "10.0.5.1", tcp_forwarding: true }),
		"stream",
	);
	const mine = (await own.get("/reports/hosts")).body;
	assert.deepEqual([mine.proxy, mine.redirection, mine.dead, mine.stream], [1, 1, 1, 1]);
	const all = (await ctx.admin.get("/reports/hosts")).body;
	assert.deepEqual(
		[all.proxy, all.redirection, all.dead, all.stream],
		[before.proxy + 1, before.redirection + 1, before.dead + 1, before.stream + 1],
	);

	// a host whose reload nginx refused counts as an error, a disabled one does not
	api.outside.control.failNext = "nginx: [emerg] bad";
	const broken = await make();
	assert.equal(broken.npmpro_nginx_online, false);
	assert.equal((await ctx.admin.get("/reports/hosts")).body.errors.proxy, 1);
	assert.equal((await ctx.admin.post(`${URL}/${broken.id}/disable`)).status, 200);
	assert.equal((await ctx.admin.get("/reports/hosts")).body.errors.proxy, 0);
	assert.equal((await api.client().get("/reports/hosts")).status, 401);
});

const FORWARD_AUTH = [
	{
		value: "anubis",
		path: "/.within.website/x/cmd/anubis/api/check",
		errorPage: /error_page 401 403 =200 \/\.within\.website\/\?redir=\$request_uri;/u,
		helpers: ["location ^~ /.within.website/ {"],
	},
	{
		value: "tinyauth",
		path: "/tinyauth",
		errorPage: /error_page 401 403 =302 \$redirection_url;/u,
		helpers: ["location = /tinyauth {"],
	},
	{
		value: "oauth2proxy",
		path: "/oauth2/auth",
		errorPage: /error_page 401 = @oauth2_signin;/u,
		helpers: ["location ^~ /oauth2/ {", "location = /oauth2/auth {", "location @oauth2_signin {"],
	},
	{
		value: "voidauth",
		path: "/api/authz/auth-request",
		errorPage: /error_page 401 =302 \$redirection_url;/u,
		helpers: ["location = /api/authz/auth-request {"],
	},
	{
		value: "authelia",
		path: "/internal/authelia/authz",
		errorPage: /error_page 401 =302 \$redirection_url;/u,
		helpers: ["location = /internal/authelia/authz {"],
	},
	{
		value: "authentik",
		path: "/outpost.goauthentik.io/auth/nginx",
		errorPage: /error_page 401 = @goauthentik_proxy_signin;/u,
		helpers: ["location ^~ /outpost.goauthentik.io {", "location @goauthentik_proxy_signin {"],
	},
	{
		value: "authentik-send-basic-auth",
		path: "/outpost.goauthentik.io/auth/nginx",
		errorPage: /error_page 401 = @goauthentik_proxy_signin;/u,
		helpers: ["location ^~ /outpost.goauthentik.io {", "location @goauthentik_proxy_signin {"],
		extra: /proxy_set_header Authorization \$authentik_auth;/u,
	},
];
const providerOf = (value) => (value === "authentik-send-basic-auth" ? "authentik" : value);

for (const provider of FORWARD_AUTH) {
	it(`forward auth ${provider.value}: the main location asks the helper, which proxies to the host's upstream`, async () => {
		const host = await make({
			npmpro_auth_request: provider.value,
			npmpro_auth_request_upstream: "http://auth.internal:9091",
		});
		assert.equal(host.npmpro_auth_request, provider.value);
		const config = await configOf(host);
		const main = block(config, "location / {");
		assert.match(main, new RegExp(`auth_request ${provider.path.replaceAll(".", "\\.")};`, "u"));
		assert.match(main, provider.errorPage);
		if (provider.extra) assert.match(main, provider.extra);
		for (const helper of provider.helpers) assert.ok(config.includes(helper), helper);
		const name = `auth_request_${providerOf(provider.value)}_${host.id}`;
		assert.match(
			config,
			new RegExp(`upstream ${name} \\{\\s+zone ${name} 128k;\\s+server auth\\.internal:9091 resolve;`, "u"),
		);
		assert.match(config, new RegExp(`proxy_pass http://${name}[/;]`, "u"));
		// the helpers of the other providers are not written
		for (const other of FORWARD_AUTH.filter((entry) => providerOf(entry.value) !== providerOf(provider.value))) {
			assert.doesNotMatch(main, new RegExp(`auth_request ${other.path.replaceAll(".", "\\.")};`, "u"));
		}
	});
}

const OAUTH2_QUERY_MAP = /^ {2}map \$host \$npmpro_oauth2proxy_query \{\n {4}default "";\n {2}\}$/mu;

it("oauth2-proxy: the auth check sets $args from $npmpro_oauth2proxy_query, the sign-in location does not", async () => {
	const nginxConf = await readFile(
		path.join(import.meta.dirname, "../../rootfs/usr/local/nginx/conf/nginx.conf"),
		"utf8",
	);
	assert.match(nginxConf, OAUTH2_QUERY_MAP);

	const host = await make({
		npmpro_auth_request: "oauth2proxy",
		npmpro_auth_request_upstream: "http://auth.internal:4180",
	});
	const config = await configOf(host);
	const name = `auth_request_oauth2proxy_${host.id}`;
	const check = block(config, "location = /oauth2/auth {");
	assert.ok(check.includes(`proxy_pass http://${name};`), check);
	assert.ok(check.includes("set $args $npmpro_oauth2proxy_query;"), check);
	assert.ok(check.indexOf("set $args") < check.indexOf("proxy_pass http://"), check);
	const signIn = block(config, "location ^~ /oauth2/ {");
	assert.ok(signIn.includes(`proxy_pass http://${name};`), signIn);
	assert.equal(config.split("$npmpro_oauth2proxy_query").length - 1, 1);
	assert.equal(signIn.includes("$args"), false);

	// a cu_ custom upstream group and a location that brings oauth2-proxy to a host without it
	const custom = await make({ npmpro_auth_request: "oauth2proxy", npmpro_auth_request_upstream: "http://cu_oauth" });
	assert.ok(block(await configOf(custom), "location = /oauth2/auth {").includes("proxy_pass http://cu_oauth;"));
	const viaLocation = await make({
		locations: [
			{
				path: "/team",
				forward_host: "10.9.9.7",
				npmpro_auth_request: "oauth2proxy",
				npmpro_auth_request_upstream: "http://auth.internal:4180",
			},
		],
	});
	assert.ok(
		block(await configOf(viaLocation), "location = /oauth2/auth {").includes(
			`proxy_pass http://auth_request_oauth2proxy_${viaLocation.id};`,
		),
	);
	// a host without oauth2-proxy names no query
	assert.equal((await configOf(await make())).includes("npmpro_oauth2proxy_query"), false);
});

const NO_GRPC_AUTHORIZATION = /grpc_set_header Authorization \$authentik_auth;/u;
const NO_GRPC_IDENTITY = /grpc_set_header (?:X-|Remote-|Authorization)/u;
const TV_LINE = /^TV="42"$/mu;
const GRPC_HEADERS = {
	tinyauth: [
		"grpc_set_header Remote-User $tinyauth_remote_user;",
		"grpc_set_header Remote-Email $tinyauth_remote_email;",
		"grpc_set_header Remote-Name $tinyauth_remote_name;",
		"grpc_set_header Remote-Groups $tinyauth_remote_groups;",
		"grpc_set_header Remote-Sub $tinyauth_remote_sub;",
		"grpc_set_header Authorization $tinyauth_authorization;",
	],
	authentik: [
		"grpc_set_header X-authentik-username $authentik_username;",
		"grpc_set_header X-authentik-groups $authentik_groups;",
		"grpc_set_header X-authentik-entitlements $authentik_entitlements;",
		"grpc_set_header X-authentik-email $authentik_email;",
		"grpc_set_header X-authentik-name $authentik_name;",
		"grpc_set_header X-authentik-uid $authentik_uid;",
	],
	oauth2proxy: [
		"grpc_set_header X-User $user;",
		"grpc_set_header X-Email $email;",
		"grpc_set_header X-Access-Token $token;",
	],
	voidauth: [
		"grpc_set_header Remote-User $user;",
		"grpc_set_header Remote-Groups $groups;",
		"grpc_set_header Remote-Name $name;",
		"grpc_set_header Remote-Email $email;",
	],
	authelia: [
		"grpc_set_header Remote-User $user;",
		"grpc_set_header Remote-Groups $groups;",
		"grpc_set_header Remote-Email $email;",
		"grpc_set_header Remote-Name $name;",
	],
};
GRPC_HEADERS["authentik-send-basic-auth"] = [
	...GRPC_HEADERS.authentik,
	"grpc_set_header Authorization $authentik_auth;",
];

for (const [value, lines] of Object.entries(GRPC_HEADERS)) {
	for (const scheme of ["grpc", "grpcs"]) {
		it(`forward auth ${value} on a ${scheme} host and location sends the identity and Authorization headers`, async () => {
			const upstream = "http://auth.internal:9091";
			const host = await make({
				forward_scheme: scheme,
				forward_port: 50051,
				npmpro_auth_request: value,
				npmpro_auth_request_upstream: upstream,
				locations: [
					{
						path: "/rpc",
						forward_scheme: scheme,
						forward_host: "10.9.7.1",
						forward_port: 50052,
						npmpro_auth_request: value,
						npmpro_auth_request_upstream: upstream,
					},
				],
			});
			const config = await configOf(host);
			const main = block(config, "location / {");
			const custom = block(config, 'location "/rpc" {');
			for (const line of lines) {
				assert.ok(main.includes(line), `host: ${line}`);
				assert.ok(custom.includes(line), `location: ${line}`);
			}
		});
	}
}

it("forward auth authentik without basic auth sends no Authorization header to gRPC", async () => {
	const upstream = "http://auth.internal:9091";
	const host = await make({
		forward_scheme: "grpc",
		npmpro_auth_request: "authentik",
		npmpro_auth_request_upstream: upstream,
		locations: [
			{
				path: "/rpc",
				forward_scheme: "grpc",
				forward_host: "10.9.7.1",
				forward_port: 50052,
				npmpro_auth_request: "authentik",
				npmpro_auth_request_upstream: upstream,
			},
		],
	});
	const config = await configOf(host);
	assert.doesNotMatch(block(config, "location / {"), NO_GRPC_AUTHORIZATION);
	assert.doesNotMatch(block(config, 'location "/rpc" {'), NO_GRPC_AUTHORIZATION);
});

it("forward auth anubis on a gRPC host and location writes no grpc_set_header identity or Authorization line", async () => {
	const upstream = "http://auth.internal:9091";
	const host = await make({
		forward_scheme: "grpc",
		npmpro_auth_request: "anubis",
		npmpro_auth_request_upstream: upstream,
		locations: [
			{
				path: "/rpc",
				forward_scheme: "grpc",
				forward_host: "10.9.7.1",
				forward_port: 50052,
				npmpro_auth_request: "anubis",
				npmpro_auth_request_upstream: upstream,
			},
		],
	});
	const config = await configOf(host);
	assert.doesNotMatch(block(config, "location / {"), NO_GRPC_IDENTITY);
	assert.doesNotMatch(block(config, 'location "/rpc" {'), NO_GRPC_IDENTITY);
});

it("the template version is 40", async () => {
	const envs = await readFile(path.join(import.meta.dirname, "../../rootfs/usr/local/bin/envs.sh"), "utf8");
	assert.match(envs, TV_LINE);
});

it("forward auth: a host without a provider has no auth_request and no helper location", async () => {
	const config = await configOf(await make());
	assert.doesNotMatch(config, /auth_request \/|\.within\.website|\/oauth2\/|goauthentik|\/tinyauth|authelia\/authz/u);
});

it("forward auth: a client with a valid mTLS certificate skips the check when the host asks for it", async () => {
	const certificate = await addCertificate(ctx.api, { domain: "bypass.example.com" });
	const ca = await addCertificate(ctx.api, { provider: "mtls", domain: "bypass-ca.example.com" });
	const common = {
		certificate_id: certificate,
		npmpro_mtls_certificate_id: ca,
		npmpro_mtls_verify_client_optional: true,
		npmpro_auth_request: "authelia",
		npmpro_auth_request_upstream: "http://auth.internal:9091",
	};
	const bypass = await make({
		...common,
		domain_names: ["bypass.example.com"],
		npmpro_mtls_bypass_auth_request: true,
	});
	assert.equal(bypass.npmpro_mtls_bypass_auth_request, true);
	assert.match(
		block(await configOf(bypass), "location = /internal/authelia/authz {"),
		/if \(\$ssl_client_verify = "SUCCESS"\) \{ return 200; \}/u,
	);
	const plain = await make({ ...common, domain_names: ["nobypass.example.com"] });
	assert.doesNotMatch(await configOf(plain), /ssl_client_verify = "SUCCESS"/u);
	// without a provider the switch is dropped
	const none = await make({
		certificate_id: certificate,
		npmpro_mtls_certificate_id: ca,
		npmpro_mtls_verify_client_optional: true,
		npmpro_mtls_bypass_auth_request: true,
	});
	assert.equal(none.npmpro_mtls_bypass_auth_request, false);
});

it("forward auth: a custom location with its own provider gets the check, its helper and an upstream", async () => {
	const host = await make({
		locations: [
			{
				path: "/secure",
				forward_host: "10.9.8.7",
				forward_port: 80,
				npmpro_auth_request: "authelia",
				npmpro_auth_request_upstream: "http://auth.internal:9091",
			},
			{ path: "/open", forward_host: "10.9.8.6", forward_port: 80 },
		],
	});
	const config = await configOf(host);
	assert.match(
		block(config, 'location "/secure" {'),
		/auth_request \/internal\/authelia\/authz;\s+auth_request_set \$redirection_url/u,
	);
	assert.match(block(config, 'location "/secure" {'), /error_page 401 =302 \$redirection_url;/u);
	assert.doesNotMatch(block(config, 'location "/open" {'), /auth_request/u);
	assert.doesNotMatch(block(config, "location / {"), /auth_request/u);
	assert.ok(config.includes("location = /internal/authelia/authz {"));
	assert.match(
		config,
		new RegExp(`upstream auth_request_authelia_${host.id} \\{[\\s\\S]*server auth\\.internal:9091 resolve;`, "u"),
	);
});

it("forward auth: a location on Same as host gets the host's check, with the host on none it stays public", async () => {
	const host = await make({
		npmpro_auth_request: "authelia",
		npmpro_auth_request_upstream: "http://auth.internal:9091",
		locations: [
			{ path: "/same", forward_host: "10.9.8.5", forward_port: 80, npmpro_auth_request: "global" },
			{ path: "/open", forward_host: "10.9.8.4", forward_port: 80, npmpro_auth_request: "none" },
			{ path: "/default", forward_host: "10.9.8.3", forward_port: 80 },
		],
	});
	const config = await configOf(host);
	assert.match(block(config, 'location "/same" {'), AUTHELIA_CHECK);
	assert.match(block(config, 'location "/default" {'), AUTHELIA_CHECK);
	assert.doesNotMatch(block(config, 'location "/open" {'), ANY_AUTH_REQUEST);
	const stored = await ctx.api.db("npmpro_location").where({ proxy_host_id: host.id }).orderBy("id");
	assert.deepEqual(
		stored.map((row) => row.npmpro_auth_request),
		["global", "none", "global"],
	);

	const bare = await make({
		locations: [{ path: "/same", forward_host: "10.9.8.2", forward_port: 80, npmpro_auth_request: "global" }],
	});
	assert.doesNotMatch(await configOf(bare), NO_PROVIDER_CHECK);
});

it("forward auth: a global location never keeps the mTLS bypass on a host without a provider", async () => {
	const certificate = await addCertificate(ctx.api, { domain: "global-bypass.example.com" });
	const ca = await addCertificate(ctx.api, { provider: "mtls", domain: "global-bypass-ca.example.com" });
	const host = await make({
		domain_names: ["global-bypass.example.com"],
		certificate_id: certificate,
		npmpro_mtls_certificate_id: ca,
		npmpro_mtls_verify_client_optional: true,
		npmpro_mtls_bypass_auth_request: true,
		locations: [{ path: "/g", forward_host: "10.9.8.1", forward_port: 80, npmpro_auth_request: "global" }],
	});
	assert.equal(host.npmpro_mtls_bypass_auth_request, false);
});

it("forward auth: refuses two upstreams for one provider, keeps a stored pair", async () => {
	const pair = {
		npmpro_auth_request: "authelia",
		npmpro_auth_request_upstream: "http://a.internal:9091",
		locations: [
			{
				path: "/b",
				forward_host: "10.9.7.1",
				forward_port: 80,
				npmpro_auth_request: "authelia",
				npmpro_auth_request_upstream: "http://b.internal:9091",
			},
		],
	};
	const refused = await ctx.admin.post(URL, body(pair));
	assert.equal(refused.status, 400, refused.text);
	assert.equal(refused.body.error.message_i18n, "error.auth-request-upstream-conflict");
	assert.equal(refused.body.error.message_values.provider, "authelia");
	// a host stored before the rule keeps saving while its upstreams stay
	const host = await make({ ...pair, locations: [{ ...pair.locations[0], npmpro_auth_request_upstream: "" }] });
	await ctx.api
		.db("npmpro_location")
		.where({ proxy_host_id: host.id })
		.update({ npmpro_auth_request_upstream: "http://b.internal:9091" });
	const kept = await ctx.admin.put(`${URL}/${host.id}`, { forward_port: 8111 });
	assert.equal(kept.status, 200, kept.text);
	const changed = await ctx.admin.put(`${URL}/${host.id}`, {
		npmpro_auth_request_upstream: "http://c.internal:9091",
	});
	assert.equal(changed.status, 400, changed.text);
});

it("forward auth: a stored pair keeps saving when its locations change order", async () => {
	const location = (name, upstream) => ({
		path: `/${name}`,
		forward_host: "10.9.5.1",
		forward_port: 80,
		npmpro_auth_request: "authelia",
		npmpro_auth_request_upstream: upstream,
	});
	const host = await make({
		npmpro_auth_request: "authelia",
		npmpro_auth_request_upstream: "http://host.internal:9091",
		locations: [location("b", ""), location("c", "")],
	});
	for (const name of ["b", "c"]) {
		await ctx.api
			.db("npmpro_location")
			.where({ proxy_host_id: host.id, path: `/${name}` })
			.update({ npmpro_auth_request_upstream: `http://${name}.internal:9091` });
	}
	const reordered = await ctx.admin.put(`${URL}/${host.id}`, {
		locations: [location("c", "http://c.internal:9091"), location("b", "http://b.internal:9091")],
	});
	assert.equal(reordered.status, 200, reordered.text);
});

it("forward auth: a stored conflict on one provider does not hide a new conflict on another", async () => {
	const location = (provider, upstream) => ({
		path: `/${provider}`,
		forward_host: "10.9.6.1",
		forward_port: 80,
		npmpro_auth_request: provider,
		npmpro_auth_request_upstream: upstream,
	});
	const host = await make({
		npmpro_auth_request: "authelia",
		npmpro_auth_request_upstream: "http://a.internal:9091",
		locations: [location("authelia", "")],
	});
	await ctx.api
		.db("npmpro_location")
		.where({ proxy_host_id: host.id })
		.update({ npmpro_auth_request_upstream: "http://b.internal:9091" });
	const kept = await ctx.admin.put(`${URL}/${host.id}`, { forward_port: 8112 });
	assert.equal(kept.status, 200, kept.text);
	const second = await ctx.admin.put(`${URL}/${host.id}`, {
		locations: [
			location("authelia", "http://b.internal:9091"),
			location("authentik", "http://t1.internal:1"),
			{ ...location("authentik", "http://t2.internal:1"), path: "/authentik2" },
		],
	});
	assert.equal(second.status, 400, second.text);
	assert.equal(second.body.error.message_values.provider, "authentik");
});

it("forward auth: an upstream with a variable or a quote is refused", async () => {
	const rows = await countRows(ctx.api, "proxy_host");
	for (const npmpro_auth_request_upstream of [
		"http://a.b:80$x",
		"http://a.b:80;",
		'http://a"b:80',
		"ftp://a.b:80",
		"a.b:80",
	]) {
		const answer = await ctx.admin.post(
			URL,
			body({ npmpro_auth_request: "authelia", npmpro_auth_request_upstream }),
		);
		assert.equal(answer.status, 400, npmpro_auth_request_upstream);
	}
	assert.equal(await countRows(ctx.api, "proxy_host"), rows);
});

it("writes the defaults of a host created with only the required fields", async () => {
	const host = await make();
	const config = await configOf(host);
	const main = block(config, "location / {");
	assert.match(main, /more_set_headers "X-Frame-Options: SAMEORIGIN";/u);
	assert.match(main, /proxy_set_header Accept-Encoding "";/u);
	assert.doesNotMatch(config, /set \$crowdsec_disable_appsec/u);
	assert.equal(config.includes("crowdsec_disable_bot_detection"), false);
	assert.doesNotMatch(config, /noindex/u);
	assert.doesNotMatch(config, /proxy_buffering off/u);
	assert.doesNotMatch(config, /proxy_request_buffering off/u);
	assert.doesNotMatch(config, /fancyindex on/u);
	assert.doesNotMatch(config, /auth_basic\s+"/u);
});

it("writes the 404 page of a 404 host as an internal location", async () => {
	const dead = await created(
		await ctx.admin.post("/nginx/dead-hosts", { domain_names: ["dead-page.example.com"] }),
		"dead",
	);
	const config = await read(`data/nginx/dead_host/${dead.id}.conf`);
	assert.match(config, /error_page 404 \/\.npmpro-page\/not-found;\s+location \/ \{\s+return 404;\s+\}/u);
	assert.match(
		config,
		/location = \/\.npmpro-page\/not-found \{[^}]*internal;[^}]*alias \/data\/public\/pages\/global\/404\.html;/u,
	);
});

it("appends the request path to a redirection only when preserve_path is set", async () => {
	const keep = await created(
		await ctx.admin.post("/nginx/redirection-hosts", {
			domain_names: ["keep-path.example.com"],
			forward_domain_name: "t.example.org",
			forward_scheme: "https",
			preserve_path: true,
		}),
		"redirect",
	);
	assert.match(
		await read(`data/nginx/redirection_host/${keep.id}.conf`),
		/return 302 https:\/\/t\.example\.org\$request_uri;/u,
	);
	const drop = await created(
		await ctx.admin.post("/nginx/redirection-hosts", {
			domain_names: ["drop-path.example.com"],
			forward_domain_name: "t.example.org",
			forward_scheme: "https",
		}),
		"redirect",
	);
	const config = await read(`data/nginx/redirection_host/${drop.id}.conf`);
	assert.match(config, /return 302 https:\/\/t\.example\.org;/u);
	assert.doesNotMatch(config, /request_uri;\s+\}/u);
});

it("writes a UDP stream without TCP options and its upstream with the proxy_pass that uses it", async () => {
	const udp = await created(
		await ctx.admin.post("/nginx/streams", {
			incoming_port: "9800",
			forwarding_host: "10.0.6.1",
			forwarding_port: "53",
			udp_forwarding: true,
		}),
		"udp",
	);
	const config = await read(`data/nginx/stream/${udp.id}.conf`);
	assert.match(config, /# 9800 TCP: false UDP: true/u);
	assert.match(
		config,
		new RegExp(
			`upstream stream_upstream_${udp.id} \\{\\s+zone stream_upstream_${udp.id} 128k;\\s+server 10\\.0\\.6\\.1:53 resolve;`,
			"u",
		),
	);
	assert.match(config, /listen 0\.0\.0\.0:9800 udp reuseport;/u);
	assert.match(config, /listen \[::\]:9800 udp reuseport;/u);
	assert.match(config, new RegExp(`proxy_pass stream_upstream_${udp.id};`, "u"));
	assert.doesNotMatch(config, /deferred|so_keepalive|\sssl\s/u);
});

const streamGroup = async (fields) => {
	const stream = await created(await ctx.admin.post("/nginx/streams", { tcp_forwarding: true, ...fields }), "group");
	const config = await read(`data/nginx/stream/${stream.id}.conf`);
	const start = config.indexOf(`  upstream stream_upstream_${stream.id} {`);
	const group = start < 0 ? "" : config.slice(start, config.indexOf("\n  }\n", start) + 4);
	return { stream, config, group };
};

it("renders the whole server group of a TCP stream with least_conn", async () => {
	const { stream, config, group } = await streamGroup({
		incoming_port: "9810",
		forwarding_host: "10.0.7.1",
		forwarding_port: "80",
		npmpro_lb_method: "least_conn",
		npmpro_servers: [{ host: "10.0.7.2", port: 80, weight: 2 }],
	});
	assert.equal(
		group,
		`  upstream stream_upstream_${stream.id} {
    zone stream_upstream_${stream.id} 128k;
    least_conn;
    server 10.0.7.1:80 resolve;
    server 10.0.7.2:80 weight=2 resolve;
  }`,
	);
	assert.match(config, new RegExp(`proxy_pass stream_upstream_${stream.id};`, "u"));
});

it("renders the whole server group of a UDP stream with hash on the client", async () => {
	const { stream, config, group } = await streamGroup({
		incoming_port: "9811",
		forwarding_host: "10.0.7.3",
		forwarding_port: "53",
		tcp_forwarding: false,
		udp_forwarding: true,
		npmpro_lb_method: "hash",
		npmpro_servers: [{ host: "10.0.7.4", port: 53 }],
	});
	assert.equal(
		group,
		`  upstream stream_upstream_${stream.id} {
    zone stream_upstream_${stream.id} 128k;
    hash $remote_addr consistent;
    server 10.0.7.3:53 resolve;
    server 10.0.7.4:53 resolve;
  }`,
	);
	assert.ok(config.includes("listen 0.0.0.0:9811 udp reuseport;"));
	assert.match(config, new RegExp(`proxy_pass stream_upstream_${stream.id};`, "u"));
});

it("renders the whole server group of a stream with random two", async () => {
	const { stream, group } = await streamGroup({
		incoming_port: "9815",
		forwarding_host: "10.0.7.5",
		forwarding_port: "80",
		npmpro_lb_method: "random_two",
		npmpro_servers: [{ host: "10.0.7.6", port: 80 }],
	});
	assert.equal(
		group,
		`  upstream stream_upstream_${stream.id} {
    zone stream_upstream_${stream.id} 128k;
    random two least_conn;
    server 10.0.7.5:80 resolve;
    server 10.0.7.6:80 resolve;
  }`,
	);
});

it("sizes the zone of a stream group by its hostname servers and gives unix: servers no resolve (R9, R10)", async () => {
	const names = await streamGroup({
		incoming_port: "9813",
		forwarding_host: "a.example.com",
		forwarding_port: "80",
		npmpro_servers: [
			{ host: "b.example.com", port: 80 },
			{ host: "c.example.com", port: 80 },
			{ host: "10.0.7.7", port: 80 },
		],
	});
	assert.equal(
		names.group,
		`  upstream stream_upstream_${names.stream.id} {
    zone stream_upstream_${names.stream.id} 256k;
    server a.example.com:80 resolve;
    server b.example.com:80 resolve;
    server c.example.com:80 resolve;
    server 10.0.7.7:80 resolve;
  }`,
	);

	const unix = await streamGroup({
		incoming_port: "9814",
		forwarding_host: "10.0.7.8",
		forwarding_port: "80",
		npmpro_servers: [{ host: "unix:/run/backend.sock", port: 0 }],
	});
	assert.equal(
		unix.group,
		`  upstream stream_upstream_${unix.stream.id} {
    zone stream_upstream_${unix.stream.id} 128k;
    server 10.0.7.8:80 resolve;
    server unix:/run/backend.sock;
  }`,
	);
});

const limitedManager = () =>
	ctx.api.limited({ visibility: "user", proxy_hosts: "manage", access_lists: "view", certificates: "view" });

// forward_host values with a request variable, as a user with only the proxy hosts manage permission can send them
const VARIABLE_FORMS = [
	["a variable in the forward path", "app.internal/$http_x_foo"],
	[
		"a variable in a cu_ upstream name (nginx picks the upstream or the host to resolve per request)",
		"cu_$http_x_foo",
	],
	["a variable in a cu_ upstream name with a path", "cu_a$http_x_foo/p"],
];
for (const [label, forwardHost] of VARIABLE_FORMS) {
	it(`refuses ${label}, on the host`, async () => {
		const user = await limitedManager();
		const answer = await user.post(URL, body({ forward_host: forwardHost }));
		assert.equal(answer.status, 400, answer.text);
	});
	it(`refuses ${label}, in a custom location`, async () => {
		const user = await limitedManager();
		const answer = await user.post(URL, body({ locations: [{ path: "/p", forward_host: forwardHost }] }));
		assert.equal(answer.status, 400, answer.text);
	});
}

it("refuses a variable in the host part of the forward host", async () => {
	const user = await limitedManager();
	const answer = await user.post(URL, body({ forward_host: "$http_x_foo" }));
	assert.equal(answer.status, 400, answer.text);
});

it("lets an administrator save a request variable in the forward host, on the host and in a location", async () => {
	const host = await ctx.admin.post(URL, body({ forward_host: "cu_$http_x_foo" }));
	assert.equal(host.status, 201, host.text);
	const location = await ctx.admin.post(
		URL,
		body({ locations: [{ path: "/p", forward_host: "app.internal/$http_x_foo" }] }),
	);
	assert.equal(location.status, 201, location.text);
});

it("lets a limited user keep a request variable an administrator set, and refuses to change it", async () => {
	const user = await limitedManager();
	const own = await ctx.admin.post(URL, body({ forward_host: "cu_$http_x_foo" }));
	assert.equal(own.status, 201, own.text);
	const stored = await ctx.api.db("proxy_host").where({ id: own.body.id }).first();
	await ctx.api.db("proxy_host").where({ id: stored.id }).update({ owner_user_id: user.user.id });
	assert.equal((await user.put(`${URL}/${stored.id}`, { forward_host: "cu_$http_x_foo" })).status, 200);
	assert.equal((await user.put(`${URL}/${stored.id}`, { forward_host: "cu_$http_x_bar" })).status, 400);
});

const TWO_LOCATION_SERVERS = /server 10\.7\.8\.2:80 resolve;\n {2}server 10\.7\.8\.3:80 resolve;/u;
const TWO_GRPC_SERVERS = /server g1\.internal:50051 resolve;\n {2}server g2\.internal:50051 resolve;/u;
const WEIGHT_THREE = /server 10\.0\.3\.60:80 weight=3 resolve;/u;
const UNIX_SERVER = /server unix:\/run\/a\.sock;\n/u;

const upstreamOf = (config, name) => {
	const start = config.indexOf(`upstream ${name} {`);
	return start < 0 ? "" : config.slice(start, config.indexOf("\n}", start) + 2);
};

it("renders the upstream group of a balanced host", async () => {
	const host = await make({
		forward_host: "10.0.3.50",
		forward_port: 8080,
		npmpro_lb_method: "least_conn",
		npmpro_lb_weight: 2,
		npmpro_servers: [
			{ host: "10.0.3.51", port: 8080, max_fails: 3, fail_timeout: 30 },
			{ host: "app.internal", port: 8080, backup: true },
		],
	});
	const config = await configOf(host);
	const name = `upstream_${host.id}`;
	assert.equal(
		upstreamOf(config, name),
		[
			`upstream ${name} {`,
			`  zone ${name} 128k;`,
			"  least_conn;",
			"  server 10.0.3.50:8080 weight=2 resolve;",
			"  server 10.0.3.51:8080 max_fails=3 fail_timeout=30s resolve;",
			"  server app.internal:8080 backup resolve;",
			"}",
		].join("\n"),
	);
	assert.match(config, new RegExp(`proxy_pass http://${name};`, "u"));
});

const groupText = (name, zone, lines) =>
	[`upstream ${name} {`, `  zone ${name} ${zone};`, ...lines.map((line) => `  ${line}`), "}"].join("\n");

for (const [lb, line] of [
	[{ npmpro_lb_method: "hash", npmpro_lb_hash_key: "$http_host" }, "hash $http_host consistent;"],
	[{ npmpro_lb_method: "ip_hash" }, "ip_hash;"],
	[{ npmpro_lb_method: "random_two" }, "random two least_conn;"],
]) {
	it(`renders the whole block with the method line ${line}`, async () => {
		const host = await make({
			forward_host: "one.internal",
			forward_port: 80,
			npmpro_servers: [
				{ host: "two.internal", port: 80 },
				{ host: "three.internal", port: 80 },
			],
			...lb,
		});
		const name = `upstream_${host.id}`;
		assert.equal(
			upstreamOf(await configOf(host), name),
			groupText(name, "256k", [
				line,
				"server one.internal:80 resolve;",
				"server two.internal:80 resolve;",
				"server three.internal:80 resolve;",
			]),
		);
	});
}

it("renders a group for the host and today's block for a plain location", async () => {
	const host = await make({
		forward_host: "10.0.4.1",
		forward_port: 80,
		npmpro_servers: [{ host: "10.0.4.2", port: 80 }],
		locations: [{ path: "/plain", forward_host: "10.0.4.9", forward_port: 81 }],
	});
	const config = await configOf(host);
	const main = `upstream_${host.id}`;
	const loc = `${main}_location_0`;
	assert.equal(
		upstreamOf(config, main),
		groupText(main, "128k", ["server 10.0.4.1:80 resolve;", "server 10.0.4.2:80 resolve;"]),
	);
	assert.equal(upstreamOf(config, loc), groupText(loc, "128k", ["server 10.0.4.9:81 resolve;"]));
});

it("gives each location upstream its own servers", async () => {
	const host = await make({
		forward_host: "10.0.5.1",
		forward_port: 80,
		locations: [
			{
				path: "/a",
				forward_host: "10.0.5.10",
				forward_port: 80,
				npmpro_lb_method: "least_conn",
				npmpro_servers: [{ host: "10.0.5.11", port: 80 }],
			},
			{
				path: "/b",
				forward_host: "10.0.5.20",
				forward_port: 80,
				npmpro_servers: [
					{ host: "10.0.5.21", port: 80 },
					{ host: "10.0.5.22", port: 80 },
				],
			},
		],
	});
	const config = await configOf(host);
	const first = `upstream_${host.id}_location_0`;
	const second = `upstream_${host.id}_location_1`;
	assert.equal(
		upstreamOf(config, first),
		groupText(first, "128k", ["least_conn;", "server 10.0.5.10:80 resolve;", "server 10.0.5.11:80 resolve;"]),
	);
	assert.equal(
		upstreamOf(config, second),
		groupText(second, "128k", [
			"server 10.0.5.20:80 resolve;",
			"server 10.0.5.21:80 resolve;",
			"server 10.0.5.22:80 resolve;",
		]),
	);
});

it("renders the group of a location and no block for a disabled one", async () => {
	const host = await make({
		locations: [
			{ path: "/off", npmpro_enabled: false, forward_host: "10.7.8.1", forward_port: 80 },
			{
				path: "/on",
				forward_host: "10.7.8.2",
				forward_port: 80,
				npmpro_servers: [{ host: "10.7.8.3", port: 80 }],
			},
		],
	});
	const config = await configOf(host);
	assert.ok(!config.includes(`upstream_${host.id}_location_0`));
	const group = upstreamOf(config, `upstream_${host.id}_location_1`);
	assert.match(group, TWO_LOCATION_SERVERS);
});

it("renders the group of a gRPC host", async () => {
	const host = await make({
		forward_scheme: "grpcs",
		forward_host: "g1.internal",
		forward_port: 50051,
		npmpro_servers: [{ host: "g2.internal", port: 50051 }],
	});
	const config = await configOf(host);
	assert.match(config, new RegExp(`grpc_pass grpcs://upstream_${host.id};`, "u"));
	assert.match(upstreamOf(config, `upstream_${host.id}`), TWO_GRPC_SERVERS);
});

it("renders the group for a changed first-server weight and today's block again after reset", async () => {
	const host = await make({ forward_host: "10.0.3.60", forward_port: 80, npmpro_lb_weight: 3 });
	assert.match(upstreamOf(await configOf(host), `upstream_${host.id}`), WEIGHT_THREE);
	assert.equal((await ctx.admin.put(`${URL}/${host.id}`, { npmpro_lb_weight: 1 })).status, 200);
	const plain = await make({ forward_host: "10.0.3.60", forward_port: 80 });
	const normal = (id, config) => upstreamOf(config, `upstream_${id}`).replaceAll(`upstream_${id}`, "upstream_X");
	assert.equal(normal(host.id, await configOf(host)), normal(plain.id, await configOf(plain)));
});

it("renders an admin's unix server without resolve", async () => {
	const host = await make({
		forward_host: "10.0.3.70",
		forward_port: 80,
		npmpro_servers: [{ host: "unix:/run/a.sock" }],
	});
	const group = upstreamOf(await configOf(host), `upstream_${host.id}`);
	assert.match(group, UNIX_SERVER);
});

it("a full regeneration writes the whole server group of a stream", async () => {
	const { stream, group } = await streamGroup({
		incoming_port: "9820",
		forwarding_host: "10.0.7.5",
		forwarding_port: "80",
		npmpro_servers: [{ host: "10.0.7.6", port: 80 }],
	});
	assert.ok(group.includes("server 10.0.7.6:80 resolve;"));
	const file = `data/nginx/stream/${stream.id}.conf`;
	await rm(path.join(ctx.api.root, file));
	const { loadEnabledHosts, regenerateAllHostsNow } = await import("../internal/regenerate.js");
	await regenerateAllHostsNow(await loadEnabledHosts());
	const config = await read(file);
	assert.match(config, new RegExp(`upstream stream_upstream_${stream.id} \\{`, "u"));
	assert.ok(config.includes("server 10.0.7.6:80 resolve;"));
});

it("fetches the servers of a stream for the runtime settings re-render like the ones of a proxy host", async () => {
	const { HOST_TYPES } = await import("../internal/runtime-hosts.js");
	const graphOf = (type) => HOST_TYPES.find(([, name]) => name === type)[2];
	assert.ok(graphOf("stream").includes("npmpro_servers"));
	assert.ok(graphOf("proxy_host").includes("npmpro_servers"));
});

// The rate limit lines (templates/_rate_limit_zones.conf, _rate_limit.conf; lib/rate-limit.js builds the values). The
// helpers above take the host type from the API path, so the redirection and 404 host tests here post their own bodies.
const limitBody = (overrides = {}) => body({ npmpro_rate_limit_enabled: true, ...overrides });
const makeLimited = async (overrides) => created(await ctx.admin.post(URL, limitBody(overrides)), "create");
const PRIVATE_MAP_LINES = /"~\^1:" "";\s+"0:1" "";/u;
const DRY_RUN_LINE = /limit_req_dry_run/u;
const LIMIT_REQ_ZONE = /limit_req zone=/u;
const PHP_LOCATION = /location ~\* \[\^\/\]\\\.php/u;
const PRIVATE_EXEMPT_LINE = /"0:1" "";/u;
const INLINE_RETURN = /location \/ \{ return/u;
const RETURN_404 = /return 404;/u;
const ERROR_PAGE_404 = /error_page 404 \/\.npmpro-page\//u;
const ANY_LIMIT_REQ = /limit_req/u;
const LIMIT_REQ = /^\s*limit_req /gmu;
const beforeServer = (config) => config.slice(0, config.indexOf("server {"));
const insideServer = (config) => config.slice(config.indexOf("server {"));
const MAIN_LOCATION = /\n\s*location \/ \{/u;
const afterMainLocation = (config) => insideServer(config).slice(insideServer(config).search(MAIN_LOCATION));

it("a limited proxy host writes the zones before server and the limit lines only in location /", async () => {
	const host = await makeLimited({
		npmpro_rate_limit_exclude: ["203.0.113.7", "198.51.100.0/24"],
		npmpro_rate_limit_private: false,
	});
	const config = await configOf(host);
	const name = `npmpro_rl_proxy_${host.id}`;
	const zones = beforeServer(config);
	assert.match(
		zones,
		new RegExp(
			`geo \\$${name}_skip \\{\\s+default 0;\\s+203\\.0\\.113\\.7 1;\\s+198\\.51\\.100\\.0/24 1;\\s+\\}`,
			"u",
		),
	);
	assert.match(zones, new RegExp(`map "\\$${name}_skip:\\$npmpro_geo_private" \\$${name} \\{`, "u"));
	assert.match(zones, PRIVATE_MAP_LINES);
	assert.match(zones, new RegExp(`limit_req_zone \\$${name} zone=${name}:1m rate=10r/s;`, "u"));
	assert.doesNotMatch(insideServer(config).slice(0, insideServer(config).search(MAIN_LOCATION)), ANY_LIMIT_REQ);
	const main = block(config, "location / {");
	assert.match(main, new RegExp(`limit_req zone=${name} burst=20 nodelay;\\s+limit_req_status 429;`, "u"));
	assert.doesNotMatch(main, DRY_RUN_LINE);
	assert.doesNotMatch(block(config, "location ^~ /.well-known/acme-challenge/ {"), ANY_LIMIT_REQ);
	for (const match of config.matchAll(/location [^\n]*\.npmpro-page[^\n]*\{/gu)) {
		assert.doesNotMatch(block(config, match[0]), ANY_LIMIT_REQ);
	}
});

it("custom locations: inheriting, own, off, disabled and ACME-only", async () => {
	const host = await makeLimited({
		locations: [
			{ path: "/inherit", forward_host: "10.9.0.1", forward_port: 80 },
			{
				path: "/own",
				forward_host: "10.9.0.2",
				forward_port: 80,
				npmpro_rate_limit_mode: "own",
				npmpro_rate_limit_rate: 5,
				npmpro_rate_limit_unit: "m",
			},
			{ path: "/off", forward_host: "10.9.0.3", forward_port: 80, npmpro_rate_limit_mode: "off" },
			{
				path: "/disabled",
				forward_host: "10.9.0.4",
				forward_port: 80,
				npmpro_enabled: false,
				npmpro_rate_limit_mode: "own",
			},
			{
				path: "/last",
				forward_host: "10.9.0.5",
				forward_port: 80,
				npmpro_rate_limit_mode: "own",
				npmpro_rate_limit_rate: 2,
			},
			{ path: ACME_PATH, location_type: "^~ ", forward_host: "10.9.0.6", forward_port: 80 },
		],
	});
	const config = await configOf(host);
	const name = `npmpro_rl_proxy_${host.id}`;
	assert.match(block(config, 'location "/inherit" {'), new RegExp(`limit_req zone=${name} `, "u"));
	assert.match(config, new RegExp(`limit_req_zone \\$${name} zone=${name}_loc_1:1m rate=5r/m;`, "u"));
	assert.match(block(config, 'location "/own" {'), new RegExp(`limit_req zone=${name}_loc_1 `, "u"));
	assert.doesNotMatch(block(config, 'location "/off" {'), ANY_LIMIT_REQ);
	assert.doesNotMatch(config, new RegExp(`zone=${name}_loc_3:`, "u"));
	assert.ok(!config.includes('location "/disabled"'), "a disabled location is not rendered");
	assert.equal(count(config, LIMIT_REQ), 4, "limit_req only in location /, /inherit, /own and /last");
	assert.match(config, new RegExp(`limit_req_zone \\$${name} zone=${name}_loc_4:1m rate=2r/s;`, "u"));
	assert.match(block(config, 'location "/last" {'), new RegExp(`limit_req zone=${name}_loc_4 `, "u"));
	assert.doesNotMatch(block(config, `location ^~ "${ACME_PATH}" {`), ANY_LIMIT_REQ);
});

it("the path scheme with PHP writes one limit_req line, in location /", async () => {
	const host = await makeLimited({ forward_scheme: "path", forward_host: "/var/www/x", forward_port: 9000 });
	const config = await configOf(host);
	assert.equal(count(config, LIMIT_REQ), 1);
	assert.match(afterMainLocation(config), LIMIT_REQ_ZONE);
	assert.match(config, PHP_LOCATION);
});

it("writes burst, excess, status, dry run, private and exclusion variants", async () => {
	const forms = [
		[{ npmpro_rate_limit_burst: 0 }, (n) => `limit_req zone=${n} nodelay;`],
		[{ npmpro_rate_limit_burst: 0, npmpro_rate_limit_excess: "delay_all" }, (n) => `limit_req zone=${n};`],
		[
			{ npmpro_rate_limit_burst: 8, npmpro_rate_limit_excess: "delay", npmpro_rate_limit_delay: 5 },
			(n) => `limit_req zone=${n} burst=8 delay=5;`,
		],
		[
			{ npmpro_rate_limit_burst: 10, npmpro_rate_limit_excess: "delay_all" },
			(n) => `limit_req zone=${n} burst=10;`,
		],
		[{ npmpro_rate_limit_dry_run: true }, () => "limit_req_dry_run on;"],
		[{ npmpro_rate_limit_status: 503 }, () => "limit_req_status 503;"],
	];
	for (const [fields, line] of forms) {
		const host = await makeLimited(fields);
		const config = await configOf(host);
		assert.ok(config.includes(line(`npmpro_rl_proxy_${host.id}`)), JSON.stringify(fields));
	}
	const limited = await makeLimited({ npmpro_rate_limit_private: true });
	assert.doesNotMatch(await configOf(limited), PRIVATE_EXEMPT_LINE);
	const plain = await makeLimited();
	assert.match(
		await configOf(plain),
		new RegExp(`geo \\$npmpro_rl_proxy_${plain.id}_skip \\{\\s*default 0;\\s*\\}`, "u"),
	);
});

it("a redirection host with the limit answers from try_files and a named location", async () => {
	const makeRedirect = async (overrides) =>
		created(
			await ctx.admin.post("/nginx/redirection-hosts", {
				npmpro_rate_limit_enabled: true,
				forward_domain_name: "target.example.org",
				forward_http_code: 301,
				preserve_path: true,
				forward_scheme: "$scheme",
				...overrides,
			}),
			"redirection",
		);
	const keep = await makeRedirect({ domain_names: ["rl-keep.example.com"] });
	const config = await read(`data/nginx/redirection_host/${keep.id}.conf`);
	const name = `npmpro_rl_redirection_${keep.id}`;
	assert.match(beforeServer(config), new RegExp(`limit_req_zone \\$${name} zone=${name}:1m rate=10r/s;`, "u"));
	assert.match(
		block(config, "location / {"),
		new RegExp(
			`limit_req zone=${name} burst=20 nodelay;\\s+limit_req_status 429;\\s+(?:#[^\\n]*\\s+)?try_files /\\.npmpro-none @npmpro_redirect;`,
			"u",
		),
	);
	assert.ok(
		config.includes(
			"location @npmpro_redirect { return 301 $npmpro_forwarded_proto://target.example.org$request_uri; }",
		),
	);
	assert.doesNotMatch(config, INLINE_RETURN);
	const fixed = await makeRedirect({
		domain_names: ["rl-fixed.example.com"],
		forward_scheme: "https",
		forward_domain_name: "other.example.org",
		forward_http_code: 308,
		preserve_path: false,
	});
	assert.ok(
		(await read(`data/nginx/redirection_host/${fixed.id}.conf`)).includes(
			"location @npmpro_redirect { return 308 https://other.example.org; }",
		),
	);
});

it("a 404 host with the limit answers from try_files and keeps its error page", async () => {
	const host = await created(
		await ctx.admin.post("/nginx/dead-hosts", {
			domain_names: ["rl-dead.example.com"],
			npmpro_rate_limit_enabled: true,
		}),
		"dead",
	);
	const config = await read(`data/nginx/dead_host/${host.id}.conf`);
	const name = `npmpro_rl_dead_${host.id}`;
	assert.match(beforeServer(config), new RegExp(`limit_req_zone \\$${name} zone=${name}:1m rate=10r/s;`, "u"));
	assert.match(
		block(config, "location / {"),
		new RegExp(`limit_req zone=${name} burst=20 nodelay;[\\s\\S]*try_files /\\.npmpro-none =404;`, "u"),
	);
	assert.doesNotMatch(config, RETURN_404);
	assert.match(config, ERROR_PAGE_404);
});

it("keeps the limit lines after an update that sends only the description, and drops them with the limit off", async () => {
	const host = await makeLimited({ domain_names: ["rl-keep-update.example.com"], forward_host: "10.9.5.1" });
	const kept = await ctx.admin.put(`${URL}/${host.id}`, { npmpro_description: "x" });
	assert.equal(kept.status, 200, kept.text);
	assert.match(await configOf(host), LIMIT_REQ_ZONE);
	const off = await ctx.admin.put(`${URL}/${host.id}`, { npmpro_rate_limit_enabled: false });
	assert.equal(off.status, 200, off.text);
	const fresh = await created(
		await ctx.admin.post(URL, {
			domain_names: ["rl-fresh.example.com"],
			forward_scheme: "http",
			forward_host: "10.9.5.1",
			forward_port: host.forward_port,
			npmpro_description: "x",
		}),
		"fresh",
	);
	// only a whole number token is an id: digits next to a dot or another digit (10.9.5.1, a port) or a size (128k) stay
	const normalize = (config, id, domain) =>
		config.replace(new RegExp(`(?<![\\d.])${id}(?![\\d.k])`, "gu"), "ID").replaceAll(domain, "DOMAIN");
	assert.equal(
		normalize(await configOf(host), host.id, "rl-keep-update.example.com"),
		normalize(await configOf(fresh), fresh.id, "rl-fresh.example.com"),
	);
	// the comparison is not blind: a different address in the fresh host's file is a difference
	const other = await created(
		await ctx.admin.post(URL, {
			domain_names: ["rl-other.example.com"],
			forward_scheme: "http",
			forward_host: "10.9.5.2",
			forward_port: host.forward_port,
			npmpro_description: "x",
		}),
		"other",
	);
	assert.notEqual(
		normalize(await configOf(host), host.id, "rl-keep-update.example.com"),
		normalize(await configOf(other), other.id, "rl-other.example.com"),
	);
});

// The connection limit of a stream (templates/_rate_limit_conn.conf; lib/rate-limit.js renderStreamRateLimit)
const streamBody = (overrides = {}) => {
	counter += 1;
	return { incoming_port: String(7000 + counter), forwarding_host: "10.9.8.7", forwarding_port: "53", ...overrides };
};
const makeStream = async (overrides) =>
	created(await ctx.admin.post("/nginx/streams", streamBody(overrides)), "stream");
const streamConf = (stream) => read(`data/nginx/stream/${stream.id}.conf`);
const LIMIT_CONN = /^\s*limit_conn npmpro_rl_stream_\d+ \d+;/gmu;
const CONN_ZONE = /^limit_conn_zone \$protocol\$binary_remote_addr zone=npmpro_rl_stream_\d+:1m;/gmu;
const CONN_DRY_RUN = /limit_conn_dry_run on;/gu;
const PORT_COMMENT = /# \d+ TCP/u;
const PORT_SUFFIX = /:\d{4}(?!\d)/gu;
const ANY_CONN = /limit_conn/u;
const serverBlocks = (config) => config.split(/^\s*server \{/gmu).slice(1);

it("a limited stream with TCP and UDP writes one zone and a limit in each server", async () => {
	const stream = await makeStream({
		tcp_forwarding: true,
		udp_forwarding: true,
		npmpro_rate_limit_enabled: true,
		npmpro_rate_limit_connections: 20,
	});
	const config = await streamConf(stream);
	assert.equal(count(config, CONN_ZONE), 1);
	assert.equal(count(config, LIMIT_CONN), 2);
	assert.ok(config.includes(`limit_conn npmpro_rl_stream_${stream.id} 20;`));
	assert.ok(config.indexOf("limit_conn_zone") < config.indexOf("server {"));
	const blocks = serverBlocks(config);
	assert.equal(blocks.length, 2);
	for (const part of blocks) assert.equal(count(part, LIMIT_CONN), 1);
	assert.doesNotMatch(config, CONN_DRY_RUN);
});

it("a limited TCP only and a limited UDP only stream write one limit", async () => {
	const tcp = await makeStream({ tcp_forwarding: true, udp_forwarding: false, npmpro_rate_limit_enabled: true });
	const udp = await makeStream({ tcp_forwarding: false, udp_forwarding: true, npmpro_rate_limit_enabled: true });
	for (const one of [tcp, udp]) {
		const config = await streamConf(one);
		assert.equal(count(config, CONN_ZONE), 1);
		assert.equal(count(config, LIMIT_CONN), 1);
		assert.ok(config.includes(`limit_conn npmpro_rl_stream_${one.id} 10;`));
	}
});

it("a dry run stream writes limit_conn_dry_run in each server", async () => {
	const stream = await makeStream({
		tcp_forwarding: true,
		udp_forwarding: true,
		npmpro_rate_limit_enabled: true,
		npmpro_rate_limit_dry_run: true,
	});
	const config = await streamConf(stream);
	assert.equal(count(config, CONN_DRY_RUN), 2);
	for (const part of serverBlocks(config)) assert.equal(count(part, CONN_DRY_RUN), 1);
});

it("a stream forwarding to $server_port or to a custom upstream is limited too", async () => {
	const range = await makeStream({
		incoming_port: "7900-7910",
		forwarding_port: "$server_port",
		tcp_forwarding: true,
		npmpro_rate_limit_enabled: true,
	});
	assert.equal(count(await streamConf(range), LIMIT_CONN), 1);
	const custom = await makeStream({
		forwarding_host: "cu_limited_stream",
		forwarding_port: "",
		tcp_forwarding: true,
		udp_forwarding: true,
		npmpro_rate_limit_enabled: true,
	});
	assert.equal(count(await streamConf(custom), LIMIT_CONN), 2);
});

it("a stream with the limit switched off again writes the file of a never limited stream", async () => {
	const fields = { tcp_forwarding: true, udp_forwarding: true };
	const stream = await makeStream({ ...fields, npmpro_rate_limit_enabled: true });
	assert.match(await streamConf(stream), ANY_CONN);
	const off = await ctx.admin.put(`/nginx/streams/${stream.id}`, { npmpro_rate_limit_enabled: false });
	assert.equal(off.status, 200, off.text);
	const fresh = await makeStream(fields);
	const plainOf = (config, host) =>
		config
			.replaceAll(new RegExp(`(?<![\\d.])${host.id}(?![\\d.k])`, "gu"), "ID")
			.replace(PORT_COMMENT, "# PORT TCP")
			.replace(PORT_SUFFIX, ":PORT");
	const written = await streamConf(stream);
	assert.doesNotMatch(written, ANY_CONN);
	assert.equal(plainOf(written, stream), plainOf(await streamConf(fresh), fresh));
});
