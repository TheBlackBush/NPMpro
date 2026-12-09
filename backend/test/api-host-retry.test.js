import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import path from "node:path";
import { after, before, it, mock } from "node:test";
import { startApi } from "./support/api.js";
import { fileExists, reloads } from "./support/hosts.js";

// Retry of failed hosts: a host whose config failed nginx -t gets its saved config written again, one by one and in
// bulk, with the same permissions and visibility as the lists.

let api;
let admin;
let counter = 0;
let retryForwardAuthHosts;
let effectiveEnv;
let runtimeExclusive;
before(async () => {
	api = await startApi();
	admin = await api.admin();
	({ retryForwardAuthHosts } = await import("../internal/host-retry-all.js"));
	({ effectiveEnv } = await import("../lib/runtime-config.js"));
	({ runtimeExclusive } = await import("../internal/runtime-queue.js"));
});
after(() => api?.stop());

const NGINX_BAD = "nginx: [emerg] bad";
const MARKER = "retry_marker_broken";
const STILL_BAD = /still bad/u;
const MARKER_ERROR = /marker/u;
const WARN_LINE = /warn.*forward authentication upstream failed/u;

const TYPES = [
	{
		url: "/nginx/proxy-hosts",
		section: "proxy_hosts",
		dir: "proxy_host",
		body: (n) => ({
			domain_names: [`retry${n}.example.com`],
			forward_scheme: "http",
			forward_host: "10.0.9.1",
			forward_port: 80,
		}),
		audit: "proxy-host",
	},
	{
		url: "/nginx/redirection-hosts",
		section: "redirection_hosts",
		dir: "redirection_host",
		body: (n) => ({
			domain_names: [`retry-r${n}.example.com`],
			forward_scheme: "https",
			forward_domain_name: "target.example.org",
			forward_http_code: 301,
		}),
		audit: "redirection-host",
	},
	{
		url: "/nginx/dead-hosts",
		section: "dead_hosts",
		dir: "dead_host",
		body: (n) => ({ domain_names: [`retry-d${n}.example.com`] }),
		audit: "dead-host",
	},
	{
		url: "/nginx/streams",
		section: "streams",
		dir: "stream",
		body: (n) => ({
			incoming_port: String(19800 + n),
			forwarding_host: "10.0.9.2",
			forwarding_port: "22",
			tcp_forwarding: true,
		}),
		audit: "stream",
	},
];

const conf = (type, id) => `data/nginx/${type.dir}/${id}.conf`;

/** A host whose first reload fails: it is saved with its config kept as .err and npmpro_nginx_online false */
const createBroken = async (type, session = admin, extra = {}) => {
	counter += 1;
	api.outside.control.failNext = NGINX_BAD;
	const made = await session.post(type.url, { ...type.body(counter), ...extra });
	if (made.status !== 201 || made.body.npmpro_nginx_online !== false) {
		throw new Error(`the host was not saved as failed: ${made.status} ${made.text}`);
	}
	return made.body;
};

const auditRows = (id, objectType) =>
	api.db("audit_log").where({ object_id: id, action: "retried", object_type: objectType });

const typeTests = (type) => {
	it(`${type.section}: retry writes the config again, one reload, one audit row`, async () => {
		const host = await createBroken(type);
		assert.ok(await fileExists(api, `${conf(type, host.id)}.err`));
		const reloadsBefore = reloads(api);
		const answer = await admin.post(`${type.url}/${host.id}/retry`);
		assert.equal(answer.status, 200, answer.text);
		assert.equal(answer.body.npmpro_nginx_online, true);
		assert.equal(answer.body.npmpro_nginx_err, "");
		assert.ok(await fileExists(api, conf(type, host.id)));
		assert.equal(await fileExists(api, `${conf(type, host.id)}.err`), false);
		assert.equal(reloads(api), reloadsBefore + 1);
		assert.equal((await auditRows(host.id, type.audit)).length, 1);
	});

	it(`${type.section}: a host nginx still refuses stays failed with the nginx text`, async () => {
		const host = await createBroken(type);
		await api.outside.failCommand("nginx", "nginx: [emerg] still bad");
		try {
			const answer = await admin.post(`${type.url}/${host.id}/retry`);
			assert.equal(answer.status, 200, answer.text);
			assert.equal(answer.body.npmpro_nginx_online, false);
			assert.match(answer.body.npmpro_nginx_err, STILL_BAD);
		} finally {
			await api.outside.passCommand("nginx");
		}
		assert.ok(await fileExists(api, `${conf(type, host.id)}.err`));
	});

	it(`${type.section}: a disabled host is refused with a 400`, async () => {
		const host = await createBroken(type);
		assert.equal((await admin.post(`${type.url}/${host.id}/disable`)).status, 200);
		const answer = await admin.post(`${type.url}/${host.id}/retry`);
		assert.equal(answer.status, 400, answer.text);
		assert.equal(answer.body.error.message, "The host is disabled");
		assert.equal(answer.body.error.message_i18n, "error.host-disabled");
	});
};
for (const type of TYPES) typeTests(type);

it("retry follows the manage permission and the visibility of the user", async () => {
	const type = TYPES[0];
	const own = await api.limited({
		proxy_hosts: "manage",
		access_lists: "view",
		certificates: "view",
		visibility: "user",
	});
	const viewer = await api.limited({
		proxy_hosts: "view",
		access_lists: "view",
		certificates: "view",
		visibility: "all",
	});
	const foreign = await createBroken(type);
	const mine = await createBroken(type, own);
	assert.equal((await own.post(`${type.url}/${foreign.id}/retry`)).status, 404);
	const done = await own.post(`${type.url}/${mine.id}/retry`);
	assert.equal(done.status, 200, done.text);
	assert.equal(done.body.npmpro_nginx_online, true);
	assert.equal((await viewer.post(`${type.url}/${foreign.id}/retry`)).status, 403);
});

it("bulk retry splits fixed and failed, with one reload", async () => {
	const type = TYPES[0];
	// nothing else may wait for a retry in this test
	await admin.post("/nginx/retry-failed", {});
	const a = await createBroken(type);
	const b = await createBroken(type);
	await api.outside.hookCommand(
		"nginx",
		`#!/bin/sh\nif grep -rl --include='*.conf' ${MARKER} "${path.join(api.root, "data/nginx")}" >/dev/null 2>&1; then echo "nginx: [emerg] marker" >&2; exit 1; fi\n`,
	);
	try {
		const c = await createBroken(type, admin, { advanced_config: `# ${MARKER}` });
		const reloadsBefore = reloads(api);
		const answer = await admin.post("/nginx/retry-failed", {});
		assert.equal(answer.status, 200, answer.text);
		assert.deepEqual(answer.body.fixed, [
			{ type: "proxy_hosts", id: a.id },
			{ type: "proxy_hosts", id: b.id },
		]);
		assert.equal(answer.body.failed.length, 1);
		assert.equal(answer.body.failed[0].type, "proxy_hosts");
		assert.equal(answer.body.failed[0].id, c.id);
		assert.match(answer.body.failed[0].error, MARKER_ERROR);
		assert.equal(reloads(api), reloadsBefore + 1);
		assert.equal((await auditRows(a.id, type.audit)).length, 1);
		assert.equal((await auditRows(c.id, type.audit)).length, 1);
		// only the broken one stays .err
		assert.ok(await fileExists(api, `${conf(type, c.id)}.err`));
		assert.equal(await fileExists(api, conf(type, c.id)), false);
		for (const fixed of [a, b]) {
			assert.ok(await fileExists(api, conf(type, fixed.id)));
			assert.equal(await fileExists(api, `${conf(type, fixed.id)}.err`), false);
		}
	} finally {
		await rm(path.join(api.root, "fake/nginx.hook"), { force: true });
	}
	await admin.post("/nginx/retry-failed", {});
});

it("bulk retry with types touches only those types", async () => {
	const proxy = await createBroken(TYPES[0]);
	const stream = await createBroken(TYPES[3]);
	const answer = await admin.post("/nginx/retry-failed", { types: ["streams"] });
	assert.equal(answer.status, 200, answer.text);
	assert.deepEqual(answer.body.fixed, [{ type: "streams", id: stream.id }]);
	assert.equal((await api.db("proxy_host").where({ id: proxy.id }).first()).npmpro_nginx_online, 0);
	assert.equal((await admin.post("/nginx/retry-failed", { types: [] })).status, 400);
	assert.equal((await admin.post("/nginx/retry-failed", { types: ["streams", "streams"] })).status, 400);
	await admin.post("/nginx/retry-failed", {});
});

it("bulk retry is refused without manage and never reaches another owner's host", async () => {
	const none = await api.limited({
		proxy_hosts: "view",
		access_lists: "view",
		certificates: "view",
		visibility: "all",
	});
	assert.equal((await none.post("/nginx/retry-failed", {})).status, 403);
	const own = await api.limited({
		proxy_hosts: "manage",
		access_lists: "view",
		certificates: "view",
		visibility: "user",
	});
	const foreign = await createBroken(TYPES[0]);
	const mine = await createBroken(TYPES[0], own);
	const answer = await own.post("/nginx/retry-failed", {});
	assert.equal(answer.status, 200, answer.text);
	assert.deepEqual(answer.body.fixed, [{ type: "proxy_hosts", id: mine.id }]);
	assert.deepEqual(answer.body.failed, []);
	assert.equal((await api.db("proxy_host").where({ id: foreign.id }).first()).npmpro_nginx_online, 0);
	// a limited user with manage of only some types gets the types it may manage
	const streamsOnly = await api.limited({
		streams: "manage",
		access_lists: "view",
		certificates: "view",
		visibility: "all",
	});
	assert.equal((await streamsOnly.post("/nginx/retry-failed", { types: ["proxy_hosts"] })).status, 403);
	await admin.post("/nginx/retry-failed", {});
});

it("bulk retry leaves online hosts and disabled hosts alone", async () => {
	const type = TYPES[2];
	counter += 1;
	const online = await admin.post(type.url, type.body(counter));
	assert.equal(online.body.npmpro_nginx_online, true);
	const off = await createBroken(type);
	assert.equal((await admin.post(`${type.url}/${off.id}/disable`)).status, 200);
	await api.db("dead_host").where({ id: off.id }).update({ npmpro_nginx_online: 0 });
	const reloadsBefore = reloads(api);
	const answer = await admin.post("/nginx/retry-failed", { types: ["dead_hosts"] });
	assert.equal(answer.status, 200, answer.text);
	assert.deepEqual(answer.body, { fixed: [], failed: [] });
	assert.equal(reloads(api), reloadsBefore);
});

it("retryForwardAuthHosts retries the failed hosts that follow a default upstream, and never throws", async () => {
	const type = TYPES[0];
	const withAuth = await createBroken(type);
	await api.db("proxy_host").where({ id: withAuth.id }).update({ npmpro_auth_request: "tinyauth" });
	const plain = await createBroken(type);
	const own = await createBroken(type, admin, {
		npmpro_auth_request: "tinyauth",
		npmpro_auth_request_upstream: "http://own.lan:1",
	});
	const access = { level: () => "manage", visibility: "all", token: { getUserId: () => 1 } };
	// no default upstream yet: nothing is retried
	assert.deepEqual(await retryForwardAuthHosts(access), { fixed: 0, failed: 0 });
	process.env.AUTH_REQUEST_TINYAUTH_UPSTREAM = "http://tinyauth.lan:3000";
	try {
		assert.equal(effectiveEnv().AUTH_REQUEST_TINYAUTH_UPSTREAM, "http://tinyauth.lan:3000");
		assert.deepEqual(await retryForwardAuthHosts(access), { fixed: 1, failed: 0 });
	} finally {
		delete process.env.AUTH_REQUEST_TINYAUTH_UPSTREAM;
	}
	const online = async (id) => Boolean((await api.db("proxy_host").where({ id }).first()).npmpro_nginx_online);
	assert.equal(await online(withAuth.id), true);
	assert.equal(await online(plain.id), false);
	assert.equal(await online(own.id), false);
	// a failure inside (the access has no token, so the audit row cannot be written) is answered, not thrown
	const waiting = await createBroken(type);
	await api.db("proxy_host").where({ id: waiting.id }).update({ npmpro_auth_request: "tinyauth" });
	process.env.AUTH_REQUEST_TINYAUTH_UPSTREAM = "http://tinyauth.lan:3000";
	const logged = mock.method(console, "log", () => {});
	let result;
	try {
		result = await retryForwardAuthHosts({ level: () => "manage", visibility: "all" });
	} finally {
		logged.mock.restore();
		delete process.env.AUTH_REQUEST_TINYAUTH_UPSTREAM;
	}
	// the config was written and the row is online: the answer says what the rows say
	assert.deepEqual(result, { fixed: 1, failed: 0 });
	const warned = logged.mock.calls.map((call) => call.arguments.join(" ")).filter((line) => WARN_LINE.test(line));
	assert.equal(warned.length, 1);
	assert.ok(waiting.id);
	await admin.post("/nginx/retry-failed", {});
});

const AUTH_MARKER = "retry_marker_forward_auth";
const FORWARD_AUTH = "/settings/runtime/forward-auth";

/** A failed proxy host that uses authelia, so it waits for a default upstream */
const createWaiting = async (extra = {}) => {
	const host = await createBroken(TYPES[0], admin, extra);
	await api.db("proxy_host").where({ id: host.id }).update({ npmpro_auth_request: "authelia" });
	return host;
};

it("saving a forward authentication default retries the failed hosts that wait for it", async () => {
	await admin.put(FORWARD_AUTH, { authelia_upstream: "" });
	const host = await createWaiting();
	const answer = await admin.put(FORWARD_AUTH, { authelia_upstream: "http://auth.lan:9091" });
	assert.equal(answer.status, 200, answer.text);
	assert.deepEqual(answer.body.retried, { fixed: 1, failed: 0 });
	assert.equal((await api.db("proxy_host").where({ id: host.id }).first()).npmpro_nginx_online, 1);
	assert.equal((await auditRows(host.id, "proxy-host")).length, 1);
	const again = await admin.put(FORWARD_AUTH, { authelia_upstream: "http://auth.lan:9091" });
	assert.deepEqual(again.body.retried, { fixed: 0, failed: 0 });
	await admin.put(FORWARD_AUTH, { authelia_upstream: "" });
	await admin.delete(`/nginx/proxy-hosts/${host.id}`);
});

it("a host that still fails after the default is saved is counted as failed, the save stays 200", async () => {
	await admin.put(FORWARD_AUTH, { authelia_upstream: "" });
	const good = await createWaiting();
	await api.outside.hookCommand(
		"nginx",
		`#!/bin/sh\nif grep -rl --include='*.conf' ${AUTH_MARKER} "${path.join(api.root, "data/nginx")}" >/dev/null 2>&1; then echo "nginx: [emerg] marker" >&2; exit 1; fi\n`,
	);
	let bad;
	try {
		bad = await createWaiting({ advanced_config: `# ${AUTH_MARKER}` });
		const answer = await admin.put(FORWARD_AUTH, { authelia_upstream: "http://auth.lan:9091" });
		assert.equal(answer.status, 200, answer.text);
		assert.deepEqual(answer.body.retried, { fixed: 1, failed: 1 });
		assert.equal((await api.db("proxy_host").where({ id: good.id }).first()).npmpro_nginx_online, 1);
		assert.equal((await api.db("proxy_host").where({ id: bad.id }).first()).npmpro_nginx_online, 0);
	} finally {
		await rm(path.join(api.root, "fake/nginx.hook"), { force: true });
	}
	await admin.put(FORWARD_AUTH, { authelia_upstream: "" });
	await admin.delete(`/nginx/proxy-hosts/${good.id}`);
	await admin.delete(`/nginx/proxy-hosts/${bad.id}`);
});

it("a save of another runtime group has no retried field", async () => {
	const answer = await admin.put("/settings/runtime/logs", { log_rotations: 9 });
	assert.equal(answer.status, 200, answer.text);
	assert.equal("retried" in answer.body, false);
});

/**
 * Holds the runtime queue while a retry request reads its rows and queues its job, changes the rows meanwhile (a
 * delete or disable whose render already ran), then lets the queue go
 */
const raceRetry = async (request, change) => {
	let release;
	const gate = new Promise((resolve) => {
		release = resolve;
	});
	const held = runtimeExclusive(() => gate);
	const answer = request();
	await new Promise((resolve) => setTimeout(resolve, 300));
	await change();
	release();
	await held;
	return answer;
};

it("retry of one host reads its row in the runtime queue: a delete or disable in between is not undone", async () => {
	const type = TYPES[0];
	const gone = await createBroken(type);
	const deleted = await raceRetry(
		() => admin.post(`${type.url}/${gone.id}/retry`),
		() => api.db("proxy_host").where({ id: gone.id }).delete(),
	);
	assert.equal(deleted.status, 404, deleted.text);
	assert.equal(await fileExists(api, conf(type, gone.id)), false);
	assert.equal((await auditRows(gone.id, type.audit)).length, 0);

	const off = await createBroken(type);
	const disabled = await raceRetry(
		() => admin.post(`${type.url}/${off.id}/retry`),
		() => api.db("proxy_host").where({ id: off.id }).update({ enabled: 0 }),
	);
	assert.equal(disabled.status, 400, disabled.text);
	assert.equal(disabled.body.error.message_i18n, "error.host-disabled");
	assert.equal(await fileExists(api, conf(type, off.id)), false);
	assert.equal((await auditRows(off.id, type.audit)).length, 0);
	await api.db("proxy_host").where({ id: off.id }).delete();
});

it("bulk retry reads the failed rows in the runtime queue: a delete or disable in between is not undone", async () => {
	const type = TYPES[0];
	await admin.post("/nginx/retry-failed", {});
	const gone = await createBroken(type);
	const off = await createBroken(type);
	const kept = await createBroken(type);
	const answer = await raceRetry(
		() => admin.post("/nginx/retry-failed", { types: ["proxy_hosts"] }),
		async () => {
			await api.db("proxy_host").where({ id: gone.id }).delete();
			await api.db("proxy_host").where({ id: off.id }).update({ enabled: 0 });
		},
	);
	assert.equal(answer.status, 200, answer.text);
	assert.deepEqual(answer.body, { fixed: [{ type: "proxy_hosts", id: kept.id }], failed: [] });
	assert.equal(await fileExists(api, conf(type, gone.id)), false);
	assert.equal(await fileExists(api, conf(type, off.id)), false);
	assert.ok(await fileExists(api, conf(type, kept.id)));
	await api.db("proxy_host").where({ id: off.id }).delete();
});

it("bulk retry writes its audit rows also when the reload fails", async () => {
	const type = TYPES[0];
	await admin.post("/nginx/retry-failed", {});
	const a = await createBroken(type);
	const b = await createBroken(type);
	api.outside.control.failNext = "nginx: [emerg] reload broke";
	const answer = await admin.post("/nginx/retry-failed", { types: ["proxy_hosts"] });
	assert.equal(answer.status, 500, answer.text);
	assert.equal(answer.body.error.message_i18n, "error.nginx-reload-after-change");
	assert.equal((await auditRows(a.id, type.audit)).length, 1);
	assert.equal((await auditRows(b.id, type.audit)).length, 1);
	await admin.post("/nginx/retry-failed", {});
});

it("retryForwardAuthHosts answers what the rows say when the reload fails", async () => {
	const type = TYPES[0];
	await admin.post("/nginx/retry-failed", {});
	const host = await createBroken(type);
	await api.db("proxy_host").where({ id: host.id }).update({ npmpro_auth_request: "tinyauth" });
	process.env.AUTH_REQUEST_TINYAUTH_UPSTREAM = "http://tinyauth.lan:3000";
	api.outside.control.failNext = "nginx: [emerg] reload broke";
	const logged = mock.method(console, "log", () => {});
	let result;
	try {
		result = await retryForwardAuthHosts({
			level: () => "manage",
			visibility: "all",
			token: { getUserId: () => 1 },
		});
	} finally {
		logged.mock.restore();
		delete process.env.AUTH_REQUEST_TINYAUTH_UPSTREAM;
	}
	// configureManyNow stored the row online before the reload failed
	assert.equal((await api.db("proxy_host").where({ id: host.id }).first()).npmpro_nginx_online, 1);
	assert.deepEqual(result, { fixed: 1, failed: 0 });
	assert.equal((await auditRows(host.id, type.audit)).length, 1);
	const warned = logged.mock.calls.map((call) => call.arguments.join(" ")).filter((line) => WARN_LINE.test(line));
	assert.equal(warned.length, 1);
	await api.db("proxy_host").where({ id: host.id }).delete();
});
