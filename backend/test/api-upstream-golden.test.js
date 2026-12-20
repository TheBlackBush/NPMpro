import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";
import { created, readConfig } from "./support/hosts.js";

// The nginx output of hosts, locations and streams with their defaults (one server, no rate limit), pinned byte for
// byte. The fixtures in fixtures/upstream-golden/ are the current output: a change that is meant to keep it must not
// regenerate them.
// UPDATE_UPSTREAM_GOLDEN=1 writes them.

const PROXY = [
	["proxy-ip", { forward_scheme: "http", forward_host: "10.0.7.1", forward_port: 8080 }],
	["proxy-https-path", { forward_scheme: "https", forward_host: "app.golden.internal/base/", forward_port: 8443 }],
	["proxy-grpc", { forward_scheme: "grpc", forward_host: "10.0.7.3", forward_port: 50051 }],
	["proxy-no-port", { forward_scheme: "http", forward_host: "noport.golden.internal", forward_port: 0 }],
	[
		"proxy-locations",
		{
			forward_scheme: "http",
			forward_host: "10.0.7.5",
			forward_port: 80,
			locations: [
				{
					path: "/c",
					forward_scheme: "http",
					forward_host: "10.0.7.7",
					forward_port: 83,
					npmpro_enabled: false,
				},
				{ path: "/a", forward_scheme: "http", forward_host: "10.0.7.5", forward_port: 81 },
				{ path: "/b", forward_scheme: "https", forward_host: "loc.golden.internal", forward_port: 443 },
			],
		},
	],
	["proxy-custom-upstream", { forward_scheme: "http", forward_host: "cu_golden", forward_port: 0 }],
	["proxy-path", { forward_scheme: "path", forward_host: "/var/www/golden", forward_port: 0 }],
];
const STREAMS = [
	["stream-tcp", { incoming_port: "9001", forwarding_host: "10.0.7.9", forwarding_port: "22", tcp_forwarding: true }],
	[
		"stream-udp",
		{ incoming_port: "9002", forwarding_host: "dns.golden.internal", forwarding_port: "53", udp_forwarding: true },
	],
	[
		"stream-both-no-port",
		{
			incoming_port: "9003",
			forwarding_host: "10.0.7.10",
			forwarding_port: "",
			tcp_forwarding: true,
			udp_forwarding: true,
		},
	],
	[
		"stream-range",
		{
			incoming_port: "9100-9105",
			forwarding_host: "10.0.7.11",
			forwarding_port: "$server_port",
			tcp_forwarding: true,
		},
	],
	[
		"stream-custom-upstream",
		{ incoming_port: "9004", forwarding_host: "cu_golden_stream", forwarding_port: "", tcp_forwarding: true },
	],
];
const REDIRECTION = [
	[
		"redirection-keep-scheme",
		{
			forward_scheme: "$scheme",
			forward_domain_name: "target.golden.example.org",
			forward_http_code: 301,
			preserve_path: true,
		},
	],
	[
		"redirection-https",
		{
			forward_scheme: "https",
			forward_domain_name: "other.golden.example.org",
			forward_http_code: 308,
			preserve_path: false,
		},
	],
];
const DEAD = [["dead-plain", {}]];
const GOLDEN = new URL("./fixtures/upstream-golden/", import.meta.url);
const UPDATE = process.env.UPDATE_UPSTREAM_GOLDEN === "1";

const ctx = {};
const cases = [];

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
	for (const [name, fields] of PROXY) {
		const host = await created(
			await ctx.admin.post("/nginx/proxy-hosts", { domain_names: [`${name}.golden.example.com`], ...fields }),
			name,
		);
		cases.push({ name, id: host.id, file: `data/nginx/proxy_host/${host.id}.conf`, kind: "proxy" });
	}
	for (const [name, fields] of STREAMS) {
		const stream = await created(await ctx.admin.post("/nginx/streams", fields), name);
		cases.push({ name, id: stream.id, file: `data/nginx/stream/${stream.id}.conf`, kind: "stream" });
	}
	for (const [name, fields] of REDIRECTION) {
		const host = await created(
			await ctx.admin.post("/nginx/redirection-hosts", {
				domain_names: [`${name}.golden.example.com`],
				...fields,
			}),
			name,
		);
		cases.push({ name, id: host.id, file: `data/nginx/redirection_host/${host.id}.conf`, kind: "redirection" });
	}
	for (const [name, fields] of DEAD) {
		const host = await created(
			await ctx.admin.post("/nginx/dead-hosts", { domain_names: [`${name}.golden.example.com`], ...fields }),
			name,
		);
		cases.push({ name, id: host.id, file: `data/nginx/dead_host/${host.id}.conf`, kind: "dead" });
	}
});
after(() => ctx.api?.stop());

it("creates the hosts under the ids of a fresh instance", () => {
	const ids = (kind) => cases.filter((entry) => entry.kind === kind).map((entry) => entry.id);
	assert.deepEqual(ids("proxy"), [1, 2, 3, 4, 5, 6, 7]);
	assert.deepEqual(ids("stream"), [1, 2, 3, 4, 5]);
	assert.deepEqual(ids("redirection"), [1, 2]);
	assert.deepEqual(ids("dead"), [1]);
});

it("renders every host, location and stream with one server as the fixtures", async () => {
	if (UPDATE) await mkdir(GOLDEN, { recursive: true });
	for (const { name, file } of cases) {
		const actual = await readConfig(ctx.api, file);
		const fixture = new URL(`${name}.conf`, GOLDEN);
		await (UPDATE ? writeFile(fixture, actual) : Promise.resolve());
		assert.equal(actual, await readFile(fixture, "utf8"), name);
	}
});
