import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";
import { countRows, created } from "./support/hosts.js";

// The extra servers and balancing fields of proxy hosts and their locations (schema upstream-server-object.json).

const ctx = {};
let counter = 0;
const URL = "/nginx/proxy-hosts";
const SEVEN = ["backup", "down", "fail_timeout", "host", "max_fails", "port", "weight"];
const body = (overrides = {}) => {
	counter += 1;
	return {
		domain_names: [`lb${counter}.example.com`],
		forward_scheme: "http",
		forward_host: `10.0.2.${counter}`,
		forward_port: 8000 + counter,
		...overrides,
	};
};
const SERVERS = [
	{ host: "10.0.0.6", port: 8080 },
	{ host: "app3.lan", port: 8080, weight: 3, backup: true },
];
const rows = (table) => countRows(ctx.api, table);
const rowsOf = async (table, column, id) =>
	Number((await ctx.api.db(table).where(column, id).count({ n: "*" }).first()).n);

before(async () => {
	ctx.api = await startApi();
	ctx.admin = await ctx.api.admin();
});
after(() => ctx.api?.stop());

it("creates a host with extra servers and balancing options", async () => {
	const host = await created(
		await ctx.admin.post(
			URL,
			body({ npmpro_servers: SERVERS, npmpro_lb_method: "least_conn", npmpro_lb_weight: 2 }),
		),
		"create",
	);
	assert.deepEqual(host.npmpro_servers, [
		{ host: "10.0.0.6", port: 8080, weight: 1, max_fails: 1, fail_timeout: 10, backup: false, down: false },
		{ host: "app3.lan", port: 8080, weight: 3, max_fails: 1, fail_timeout: 10, backup: true, down: false },
	]);
	assert.equal(host.npmpro_lb_method, "least_conn");
	assert.equal(host.npmpro_lb_weight, 2);
	const one = await ctx.admin.get(`${URL}/${host.id}`);
	assert.deepEqual(one.body.npmpro_servers, host.npmpro_servers);
	const list = await ctx.admin.get(URL);
	assert.deepEqual(list.body.find((item) => item.id === host.id).npmpro_servers, host.npmpro_servers);
});

it("returns a server as exactly the seven fields and takes the answer back unchanged", async () => {
	const host = await created(
		await ctx.admin.post(
			URL,
			body({
				npmpro_servers: SERVERS,
				locations: [{ path: "/a", forward_host: "10.9.9.9", npmpro_servers: SERVERS }],
			}),
		),
		"create",
	);
	const got = (await ctx.admin.get(`${URL}/${host.id}`)).body;
	for (const server of [...got.npmpro_servers, ...got.locations[0].npmpro_servers]) {
		assert.deepEqual(
			Object.keys(server).toSorted((a, b) => a.localeCompare(b)),
			SEVEN,
		);
	}
	const put = await ctx.admin.put(`${URL}/${host.id}`, {
		npmpro_servers: got.npmpro_servers,
		locations: got.locations.map(({ id, access_lists, proxy_host_id, ...location }) => location),
	});
	assert.equal(put.status, 200, put.text);
	assert.deepEqual(put.body.npmpro_servers, got.npmpro_servers);
	assert.deepEqual(put.body.locations[0].npmpro_servers, got.locations[0].npmpro_servers);
});

it("answers the defaults for a host without the new fields", async () => {
	const host = await created(await ctx.admin.post(URL, body()), "create");
	assert.deepEqual(
		[
			host.npmpro_lb_method,
			host.npmpro_lb_hash_key,
			host.npmpro_lb_weight,
			host.npmpro_lb_max_fails,
			host.npmpro_lb_fail_timeout,
			host.npmpro_lb_backup,
			host.npmpro_lb_down,
		],
		["round_robin", "", 1, 1, 10, false, false],
	);
	assert.deepEqual(host.npmpro_servers, []);
});

it("keeps the servers and options when an update leaves them out", async () => {
	const host = await created(
		await ctx.admin.post(
			URL,
			body({
				npmpro_servers: SERVERS,
				npmpro_lb_method: "least_conn",
				npmpro_lb_max_fails: 3,
				locations: [
					{
						path: "/keep",
						forward_host: "10.9.9.1",
						npmpro_servers: [{ host: "10.9.9.2" }],
						npmpro_lb_method: "least_conn",
						npmpro_lb_weight: 4,
					},
					{ path: "/clear", forward_host: "10.9.9.3", npmpro_servers: [{ host: "10.9.9.4" }] },
				],
			}),
		),
		"create",
	);
	const description = await ctx.admin.put(`${URL}/${host.id}`, { npmpro_description: "x" });
	assert.equal(description.status, 200, description.text);
	assert.deepEqual(description.body.npmpro_servers, host.npmpro_servers);
	assert.equal(description.body.npmpro_lb_method, "least_conn");
	assert.equal(description.body.npmpro_lb_max_fails, 3);
	assert.deepEqual(
		description.body.locations.map((location) => location.npmpro_servers.length),
		[1, 1],
	);

	const saved = await ctx.admin.put(`${URL}/${host.id}`, {
		locations: [
			{ path: "/keep", forward_host: "10.9.9.1" },
			{ path: "/new", forward_host: "10.9.9.5" },
			{ path: "/clear", forward_host: "10.9.9.3", npmpro_servers: [] },
		],
	});
	assert.equal(saved.status, 200, saved.text);
	const byPath = Object.fromEntries(saved.body.locations.map((location) => [location.path, location]));
	assert.deepEqual(byPath["/keep"].npmpro_servers, [
		{ host: "10.9.9.2", port: 0, weight: 1, max_fails: 1, fail_timeout: 10, backup: false, down: false },
	]);
	assert.equal(byPath["/keep"].npmpro_lb_method, "least_conn");
	assert.equal(byPath["/keep"].npmpro_lb_weight, 4);
	assert.deepEqual(byPath["/new"].npmpro_servers, []);
	assert.equal(byPath["/new"].npmpro_lb_method, "round_robin");
	assert.deepEqual(byPath["/clear"].npmpro_servers, []);
	assert.equal(saved.body.npmpro_servers.length, 2);
});

it("stores the hash key only for the hash method", async () => {
	const hashed = await created(
		await ctx.admin.post(
			URL,
			body({
				npmpro_servers: [{ host: "10.0.0.7" }],
				npmpro_lb_method: "hash",
				npmpro_lb_hash_key: "$request_uri",
			}),
		),
		"hash",
	);
	assert.equal(hashed.npmpro_lb_hash_key, "$request_uri");
	const other = await created(
		await ctx.admin.post(
			URL,
			body({
				npmpro_servers: [{ host: "10.0.0.7" }],
				npmpro_lb_method: "least_conn",
				npmpro_lb_hash_key: "$request_uri",
			}),
		),
		"least_conn",
	);
	assert.equal(other.npmpro_lb_hash_key, "");
});

it("refuses what the rules of a server group refuse", async () => {
	const many = Array.from({ length: 32 }, (_, i) => ({ host: `h${i}.lan` }));
	const location = {
		path: "/l",
		forward_host: "10.1.1.1",
		npmpro_lb_method: "ip_hash",
		npmpro_servers: [{ host: "a.lan", backup: true }],
	};
	const cases = [
		[
			"path scheme",
			{ forward_scheme: "path", forward_host: "/var/www", npmpro_servers: [{ host: "a.lan" }] },
			"error.upstream.not-for-scheme",
		],
		[
			"custom upstream",
			{ forward_host: "cu_x", forward_port: 0, npmpro_servers: [{ host: "a.lan" }] },
			"error.upstream.custom-upstream",
		],
		["32 extras", { npmpro_servers: many }, undefined],
		[
			"ip_hash with a backup",
			{ npmpro_lb_method: "ip_hash", npmpro_servers: [{ host: "a.lan", backup: true }] },
			"error.upstream.backup-method",
		],
		[
			"all down",
			{ npmpro_lb_down: true, npmpro_servers: [{ host: "a.lan", down: true }] },
			"error.upstream.no-active-server",
		],
		[
			"duplicate",
			{
				npmpro_servers: [
					{ host: "A.lan", port: 1 },
					{ host: "a.lan", port: 1 },
				],
			},
			"error.upstream.duplicate-server",
		],
		[
			"hash without a key",
			{ npmpro_lb_method: "hash", npmpro_servers: [{ host: "a.lan" }] },
			"error.upstream.hash-key-required",
		],
		["a path in a host", { npmpro_servers: [{ host: "a/b" }] }, undefined],
		["weight 0", { npmpro_servers: [{ host: "a.lan", weight: 0 }] }, undefined],
		[
			"method on a path host",
			{ forward_scheme: "path", forward_host: "/var/www", npmpro_lb_method: "least_conn" },
			"error.upstream.not-for-scheme",
		],
		["a broken location", { locations: [location] }, "error.upstream.backup-method"],
	];
	for (const [label, patch, key] of cases) {
		const answer = await ctx.admin.post(URL, body(patch));
		assert.deepEqual([label, answer.status, key ? answer.body.error.message_i18n : key], [label, 400, key]);
	}
});

it("keeps the server rows in step with the hosts and locations", async () => {
	const baseHost = await rows("npmpro_proxy_host_server");
	const baseLocation = await rows("npmpro_location_server");
	const host = await created(
		await ctx.admin.post(
			URL,
			body({
				npmpro_servers: SERVERS,
				locations: [
					{ path: "/one", forward_host: "10.8.8.1", npmpro_servers: [{ host: "10.8.8.2" }] },
					{
						path: "/two",
						forward_host: "10.8.8.3",
						npmpro_servers: [{ host: "10.8.8.4" }, { host: "10.8.8.5" }],
					},
				],
			}),
		),
		"create",
	);
	assert.equal(await rows("npmpro_proxy_host_server"), baseHost + 2);
	assert.equal(await rows("npmpro_location_server"), baseLocation + 3);

	const dropped = await ctx.admin.put(`${URL}/${host.id}`, {
		locations: [{ path: "/two", forward_host: "10.8.8.3" }],
	});
	assert.equal(dropped.status, 200, dropped.text);
	assert.equal(await rows("npmpro_location_server"), baseLocation + 2);

	const replaced = await ctx.admin.put(`${URL}/${host.id}`, { npmpro_servers: [{ host: "10.0.0.9" }] });
	assert.equal(replaced.status, 200, replaced.text);
	assert.equal(await rows("npmpro_proxy_host_server"), baseHost + 1);

	assert.equal((await ctx.admin.delete(`${URL}/${host.id}`)).status, 200);
	assert.equal(await rows("npmpro_proxy_host_server"), baseHost);
	assert.equal(await rows("npmpro_location_server"), baseLocation);
});

it("gives a new host no servers of a deleted one", async () => {
	const first = await created(
		await ctx.admin.post(
			URL,
			body({ locations: [{ path: "/a", forward_host: "10.7.7.1", npmpro_servers: [{ host: "10.7.7.2" }] }] }),
		),
		"create",
	);
	assert.equal((await ctx.admin.delete(`${URL}/${first.id}`)).status, 200);
	const next = await created(
		await ctx.admin.post(
			URL,
			body({
				locations: [
					{ path: "/a", forward_host: "10.7.7.1" },
					{ path: "/b", forward_host: "10.7.7.3" },
				],
			}),
		),
		"create",
	);
	assert.deepEqual(
		next.locations.map((location) => location.npmpro_servers),
		[[], []],
	);
	assert.equal(await rowsOf("npmpro_proxy_host_server", "proxy_host_id", next.id), 0);
});

it("keepLocationServers copies the servers and options of the stored location with the same type and path", async () => {
	const { keepLocationServers } = await import("../internal/proxy-host.js");
	const stored = [
		{
			path: "/y",
			location_type: "",
			npmpro_servers: [{ host: "a" }],
			npmpro_lb_method: "hash",
			npmpro_lb_weight: 4,
		},
		{ path: "/y", location_type: "= ", npmpro_servers: [{ host: "b" }] },
	];
	const locations = [
		{ path: "/y", npmpro_lb_weight: 2 },
		{ path: "/y", location_type: "= " },
		{ path: "/z" },
		{ path: "/y", npmpro_servers: [] },
	];
	keepLocationServers(locations, stored);
	assert.deepEqual(locations[0], {
		path: "/y",
		npmpro_lb_weight: 2,
		npmpro_servers: [{ host: "a" }],
		npmpro_lb_method: "hash",
	});
	assert.deepEqual(locations[1].npmpro_servers, [{ host: "b" }]);
	assert.deepEqual(locations[2], { path: "/z" });
	// sending the servers keeps each option left out, and the other way round
	assert.deepEqual(locations[3], { path: "/y", npmpro_servers: [], npmpro_lb_method: "hash", npmpro_lb_weight: 4 });
});

it("a location that sends only its servers keeps its stored method and first server options", async () => {
	const host = await created(
		await ctx.admin.post(
			URL,
			body({
				locations: [
					{
						path: "/api",
						forward_host: "10.6.6.1",
						npmpro_servers: [{ host: "10.6.6.2" }],
						npmpro_lb_method: "least_conn",
						npmpro_lb_down: true,
					},
				],
			}),
		),
		"create",
	);
	const put = await ctx.admin.put(`${URL}/${host.id}`, {
		locations: [{ path: "/api", forward_host: "10.6.6.1", npmpro_servers: [{ host: "10.6.6.3" }] }],
	});
	assert.equal(put.status, 200, put.text);
	const location = (await ctx.admin.get(`${URL}/${host.id}`)).body.locations[0];
	assert.equal(location.npmpro_lb_method, "least_conn");
	assert.equal(location.npmpro_lb_down, true);
	assert.deepEqual(
		location.npmpro_servers.map((server) => server.host),
		["10.6.6.3"],
	);
});

it("a limited user keeps a stored unix: server, cannot add another, and may change a kept server's port (R8)", async () => {
	const limited = await ctx.api.limited({
		visibility: "all",
		proxy_hosts: "manage",
		access_lists: "view",
		certificates: "view",
	});
	const host = await created(
		await ctx.admin.post(
			URL,
			body({
				npmpro_servers: [
					{ host: "unix:/run/a.sock", port: 0 },
					{ host: "b.lan", port: 8080 },
				],
			}),
		),
		"create",
	);
	const kept = await limited.put(`${URL}/${host.id}`, { npmpro_servers: host.npmpro_servers, advanced_config: "" });
	assert.equal(kept.status, 200, kept.text);
	const described = await limited.put(`${URL}/${host.id}`, {
		npmpro_servers: host.npmpro_servers,
		domain_names: host.domain_names,
	});
	assert.equal(described.status, 200, described.text);
	const added = await limited.put(`${URL}/${host.id}`, {
		npmpro_servers: [...host.npmpro_servers, { host: "unix:/run/b.sock", port: 0 }],
	});
	assert.equal(added.status, 400);
	assert.equal(added.body.error.message_i18n, "error.unix-upstream-admin-only");
	const moved = await limited.put(`${URL}/${host.id}`, {
		npmpro_servers: [
			{ host: "b.lan", port: 9090 },
			{ host: "unix:/run/a.sock", port: 0 },
		],
	});
	assert.equal(moved.status, 200, moved.text);
});

it("refuses a $ extra server for an admin and a limited user with the same answer", async () => {
	const limited = await ctx.api.limited({
		visibility: "all",
		proxy_hosts: "manage",
		access_lists: "view",
		certificates: "view",
	});
	const answers = [];
	for (const client of [ctx.admin, limited]) {
		const answer = await client.post(URL, body({ npmpro_servers: [{ host: "$backend" }] }));
		assert.equal(answer.status, 400, answer.text);
		answers.push(answer.body.error.message_i18n);
	}
	assert.equal(answers[0], answers[1]);
	assert.notEqual(answers[1], "error.forward-host-variable-admin-only");
});

it("keeps an extra server without a port for a proxy host: nginx takes port 80 for it", async () => {
	const host = await created(
		await ctx.admin.post(URL, body({ npmpro_servers: [{ host: "10.0.0.9", port: 0 }] })),
		"create",
	);
	assert.equal(host.npmpro_servers[0].port, 0);
	const config = await ctx.api.read(`data/nginx/proxy_host/${host.id}.conf`);
	assert.ok(config.includes("server 10.0.0.9 resolve;"), config);
});
