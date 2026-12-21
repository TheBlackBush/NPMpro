import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";
import { countRows, created } from "./support/hosts.js";

// The extra servers and balancing fields of streams (schema stream-object.json, upstream-server-object.json).

const ctx = {};
let counter = 0;
const URL = "/nginx/streams";
const body = (overrides = {}) => {
	counter += 1;
	return {
		incoming_port: String(9300 + counter),
		forwarding_host: `10.0.4.${counter}`,
		forwarding_port: "8000",
		tcp_forwarding: true,
		...overrides,
	};
};
const SERVERS = [
	{ host: "10.0.9.7", port: 8000 },
	{ host: "db2.lan", port: 8001, weight: 3 },
];
const rows = (table) => countRows(ctx.api, table);

before(async () => {
	ctx.api = await startApi();
	ctx.admin = await ctx.api.admin();
});
after(() => ctx.api?.stop());

it("creates a stream with two servers and the hash method, and GET and the list carry them", async () => {
	const stream = await created(
		await ctx.admin.post(URL, body({ npmpro_servers: SERVERS, npmpro_lb_method: "hash" })),
		"create",
	);
	assert.equal(stream.npmpro_lb_method, "hash");
	assert.equal(stream.npmpro_lb_hash_key, "$remote_addr");
	assert.deepEqual(stream.npmpro_servers, [
		{ host: "10.0.9.7", port: 8000, weight: 1, max_fails: 1, fail_timeout: 10, backup: false, down: false },
		{ host: "db2.lan", port: 8001, weight: 3, max_fails: 1, fail_timeout: 10, backup: false, down: false },
	]);
	const one = await ctx.admin.get(`${URL}/${stream.id}`);
	assert.deepEqual(one.body.npmpro_servers, stream.npmpro_servers);
	assert.equal(one.body.npmpro_lb_hash_key, "$remote_addr");
	const list = await ctx.admin.get(URL);
	assert.deepEqual(list.body.find((item) => item.id === stream.id).npmpro_servers, stream.npmpro_servers);
});

it("takes its own answer back in a PUT, and a PUT without the fields keeps them", async () => {
	const stream = await created(
		await ctx.admin.post(
			URL,
			body({
				npmpro_servers: SERVERS,
				npmpro_lb_method: "least_conn",
				npmpro_lb_weight: 2,
				npmpro_lb_down: false,
			}),
		),
		"create",
	);
	const got = (await ctx.admin.get(`${URL}/${stream.id}`)).body;
	const put = await ctx.admin.put(`${URL}/${stream.id}`, {
		npmpro_servers: got.npmpro_servers,
		npmpro_lb_method: got.npmpro_lb_method,
		npmpro_lb_hash_key: got.npmpro_lb_hash_key,
	});
	assert.equal(put.status, 200, put.text);
	assert.deepEqual(put.body.npmpro_servers, got.npmpro_servers);
	const kept = await ctx.admin.put(`${URL}/${stream.id}`, { npmpro_description: "kept" });
	assert.equal(kept.status, 200, kept.text);
	assert.deepEqual(kept.body.npmpro_servers, got.npmpro_servers);
	assert.equal(kept.body.npmpro_lb_method, "least_conn");
	assert.equal(kept.body.npmpro_lb_weight, 2);
	const again = (await ctx.admin.get(`${URL}/${stream.id}`)).body;
	assert.deepEqual(again.npmpro_servers, got.npmpro_servers);
	const cleared = await ctx.admin.put(`${URL}/${stream.id}`, { npmpro_servers: [] });
	assert.deepEqual(cleared.body.npmpro_servers, []);
});

it("refuses ip_hash in the schema and other broken groups with their keys", async () => {
	const ipHash = await ctx.admin.post(URL, body({ npmpro_lb_method: "ip_hash" }));
	assert.equal(ipHash.status, 400);
	const backupHash = await ctx.admin.post(
		URL,
		body({ npmpro_lb_method: "hash", npmpro_servers: [{ host: "10.0.9.8", port: 8000, backup: true }] }),
	);
	assert.equal(backupHash.body.error.message_i18n, "error.upstream.backup-method");
	const port = await ctx.admin.post(URL, body({ npmpro_servers: [{ host: "10.0.9.8", port: "80-90" }] }));
	assert.equal(port.status, 400);
});

it("refuses a stream server without a port, the first one too when the stream has a group", async () => {
	const count = await rows("npmpro_stream_server");
	const refused = [
		body({ npmpro_servers: [{ host: "10.0.0.6", port: 0 }] }),
		body({ npmpro_servers: [{ host: "10.0.0.6" }] }),
		body({ forwarding_port: "", npmpro_servers: [{ host: "10.0.0.6", port: 22 }] }),
		body({ forwarding_port: "", npmpro_lb_method: "least_conn" }),
	];
	for (const request of refused) {
		const answer = await ctx.admin.post(URL, request);
		assert.equal(answer.status, 400, answer.text);
		assert.equal(answer.body.error.message_i18n, "error.upstream.stream-port");
	}
	assert.equal(await rows("npmpro_stream_server"), count);
	const stream = await created(await ctx.admin.post(URL, body({ npmpro_servers: SERVERS })), "create");
	const put = await ctx.admin.put(`${URL}/${stream.id}`, { npmpro_servers: [...SERVERS, { host: "10.0.0.6" }] });
	assert.equal(put.status, 400, put.text);
	assert.equal(put.body.error.message_i18n, "error.upstream.stream-port");
	const emptied = await ctx.admin.put(`${URL}/${stream.id}`, { forwarding_port: "" });
	assert.equal(emptied.status, 400, emptied.text);
	assert.equal(emptied.body.error.message_i18n, "error.upstream.stream-port");
	// a socket takes no port, and a stream of one plain server keeps saving without one
	const socket = await ctx.admin.post(URL, body({ npmpro_servers: [{ host: "unix:/run/b.sock", port: 0 }] }));
	assert.equal(socket.status, 201, socket.text);
	const single = await ctx.admin.post(URL, body({ forwarding_port: "" }));
	assert.equal(single.status, 201, single.text);
});

it("refuses a server for a stream on $server_port or a cu_ host", async () => {
	const variable = await ctx.admin.post(
		URL,
		body({ forwarding_port: "$server_port", npmpro_servers: [{ host: "10.0.9.8" }] }),
	);
	assert.equal(variable.status, 400);
	assert.equal(variable.body.error.message_i18n, "error.upstream.server-port-variable");
	const custom = await ctx.admin.post(
		URL,
		body({ forwarding_host: "cu_pool", npmpro_servers: [{ host: "10.0.9.8" }] }),
	);
	assert.equal(custom.status, 400);
	assert.equal(custom.body.error.message_i18n, "error.upstream.custom-upstream");
	const plain = await ctx.admin.post(URL, body({ forwarding_port: "$server_port", incoming_port: "9400-9402" }));
	assert.equal(plain.status, 201, plain.text);
	assert.deepEqual(plain.body.npmpro_servers, []);
});

it("compares ports as numbers, and a range is no forwarding port at all", async () => {
	const same = await ctx.admin.post(
		URL,
		body({
			forwarding_host: "ranged.lan",
			forwarding_port: "8000",
			npmpro_servers: [{ host: "ranged.lan", port: 8000 }],
		}),
	);
	assert.equal(same.status, 400);
	assert.equal(same.body.error.message_i18n, "error.upstream.duplicate-server");
	const other = await ctx.admin.post(
		URL,
		body({
			forwarding_host: "ranged.lan",
			forwarding_port: "8000",
			npmpro_servers: [{ host: "ranged.lan", port: 8001 }],
		}),
	);
	assert.equal(other.status, 201, other.text);
	// the range 8000-8010 is an incoming port; the forwarding port takes digits, empty or $server_port
	const range = await ctx.admin.post(URL, body({ forwarding_port: "8000-8010" }));
	assert.equal(range.status, 400);
});

it("finds a stream by an extra server's host and not another stream", async () => {
	const withServer = await created(
		await ctx.admin.post(URL, body({ npmpro_servers: [{ host: "search-me-10.0.9.77", port: 80 }] })),
		"create",
	);
	const other = await created(await ctx.admin.post(URL, body()), "create");
	const found = await ctx.admin.get(`${URL}?query=10.0.9.77`);
	assert.equal(found.status, 200, found.text);
	const ids = found.body.map((item) => item.id);
	assert.ok(ids.includes(withServer.id));
	assert.ok(!ids.includes(other.id));
	assert.equal(found.body.find((item) => item.id === withServer.id).npmpro_servers.length, 1);
});

it("deletes the server rows with the stream on SQLite", async () => {
	const base = await rows("npmpro_stream_server");
	const stream = await created(await ctx.admin.post(URL, body({ npmpro_servers: SERVERS })), "create");
	assert.equal(await rows("npmpro_stream_server"), base + 2);
	assert.equal((await ctx.admin.delete(`${URL}/${stream.id}`)).status, 200);
	assert.equal(await rows("npmpro_stream_server"), base);
});

it("a limited user keeps an admin-set unix: server and cannot add one", async () => {
	const limited = await ctx.api.limited({ visibility: "all", streams: "manage", certificates: "view" });
	const stream = await created(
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
	const kept = await limited.put(`${URL}/${stream.id}`, { npmpro_servers: stream.npmpro_servers });
	assert.equal(kept.status, 200, kept.text);
	assert.deepEqual(kept.body.npmpro_servers, stream.npmpro_servers);
	assert.deepEqual((await ctx.admin.get(`${URL}/${stream.id}`)).body.npmpro_servers, stream.npmpro_servers);
	const added = await limited.put(`${URL}/${stream.id}`, {
		npmpro_servers: [...stream.npmpro_servers, { host: "unix:/run/b.sock", port: 0 }],
	});
	assert.equal(added.status, 400);
	assert.equal(added.body.error.message_i18n, "error.unix-upstream-admin-only");
	const fresh = await limited.post(URL, body({ npmpro_servers: [{ host: "unix:/run/c.sock", port: 0 }] }));
	assert.equal(fresh.status, 400);
});

it("refuses switching a stream with servers to $server_port or a cu_ host, and keeps row, servers and config", async () => {
	const stream = await created(
		await ctx.admin.post(URL, body({ npmpro_servers: SERVERS, npmpro_lb_method: "least_conn" })),
		"create",
	);
	const config = await ctx.api.read(`data/nginx/stream/${stream.id}.conf`);
	const stored = (await ctx.admin.get(`${URL}/${stream.id}`)).body;
	const refusals = [
		[{ forwarding_port: "$server_port" }, "error.upstream.server-port-variable"],
		[{ forwarding_host: "cu_pool" }, "error.upstream.custom-upstream"],
	];
	for (const [change, key] of refusals) {
		const put = await ctx.admin.put(`${URL}/${stream.id}`, change);
		assert.equal(put.status, 400, put.text);
		assert.equal(put.body.error.message_i18n, key);
		assert.deepEqual((await ctx.admin.get(`${URL}/${stream.id}`)).body, stored);
		assert.equal(await ctx.api.read(`data/nginx/stream/${stream.id}.conf`), config);
	}
});

it("refuses a non-default method or first-server option on a $server_port or cu_ stream", async () => {
	const targets = [
		[{ forwarding_port: "$server_port" }, "error.upstream.server-port-variable"],
		[{ forwarding_host: "cu_pool" }, "error.upstream.custom-upstream"],
	];
	const options = [{ npmpro_lb_method: "least_conn" }, { npmpro_lb_weight: 5 }, { npmpro_lb_down: true }];
	for (const [target, key] of targets) {
		for (const option of options) {
			const answer = await ctx.admin.post(URL, body({ ...target, ...option }));
			assert.equal(answer.status, 400, answer.text);
			assert.equal(answer.body.error.message_i18n, key);
		}
	}
});

it("returns a stream once when two of its servers match, with expand and the owner's list", async () => {
	const stream = await created(
		await ctx.admin.post(
			URL,
			body({
				npmpro_servers: [
					{ host: "twin-a.lan", port: 80 },
					{ host: "twin-b.lan", port: 80 },
				],
			}),
		),
		"create",
	);
	const found = await ctx.admin.get(`${URL}?query=twin-&expand=owner,certificate`);
	assert.equal(found.status, 200, found.text);
	assert.deepEqual(
		found.body.map((item) => item.id),
		[stream.id],
	);
	assert.equal(found.body[0].npmpro_servers.length, 2);
	const limited = await ctx.api.limited({ visibility: "user", streams: "manage", certificates: "view" });
	assert.deepEqual((await limited.get(`${URL}?query=twin-`)).body, []);
});

it("writes the server group again when a disabled stream is enabled", async () => {
	const stream = await created(
		await ctx.admin.post(URL, body({ npmpro_servers: SERVERS, npmpro_lb_method: "least_conn" })),
		"create",
	);
	const file = `data/nginx/stream/${stream.id}.conf`;
	const lines = ["least_conn;", "server 10.0.9.7:8000 resolve;", "server db2.lan:8001 weight=3 resolve;"];
	assert.equal((await ctx.admin.post(`${URL}/${stream.id}/disable`)).status, 200);
	await assert.rejects(ctx.api.read(file));
	assert.equal((await ctx.admin.post(`${URL}/${stream.id}/enable`)).status, 200);
	const config = await ctx.api.read(file);
	for (const line of lines) assert.ok(config.includes(line), `${line}\n${config}`);
});
