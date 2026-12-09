import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, it, mock } from "node:test";
import { startApi } from "./support/api.js";
import { fileExists, reloads } from "./support/hosts.js";

// A forward-auth provider without an upstream (none of its own, no default) is refused on save and enable, a stored
// host in that state is marked offline before rendering, and the template never renders a block without a host.

let api;
let admin;
let counter = 0;
let internalNginx;
let proxyHostModel;
let utils;

before(async () => {
	api = await startApi();
	admin = await api.admin();
	({ default: internalNginx } = await import("../internal/nginx.js"));
	({ default: proxyHostModel } = await import("../models/proxy_host.js"));
	({ default: utils } = await import("../lib/utils.js"));
});
after(() => api?.stop());

const REFUSAL_AUTHELIA =
	"Forward authentication with Authelia has no upstream. Set one on this host or as the default in Settings, Forward authentication.";
const FORWARD_AUTH = "/settings/runtime/forward-auth";
const MARK = "Forward authentication: no upstream for Authelia (Settings, Forward authentication)";

const TINYAUTH_REFUSAL = /^Forward authentication with Tinyauth has no upstream\./u;
const ANUBIS_REFUSAL = /^Forward authentication with Anubis has no upstream\./u;
const TEMPLATE_VERSION = /^TV="34"$/mu;
const AUTH_LAN_SERVER = /server auth\.lan:9091 resolve;/u;
const CU_AUTH_PASS = /proxy_pass http:\/\/cu_auth\//u;
const EMPTY_SERVER = /server\s+resolve;/u;
const EMPTY_UPSTREAM = /upstream auth_request_authelia_/u;
const MISSING_LINE = /that were missing/u;

const body = (extra = {}) => {
	counter += 1;
	return {
		domain_names: [`fau${counter}.example.com`],
		forward_scheme: "http",
		forward_host: "10.0.9.1",
		forward_port: 80,
		...extra,
	};
};

/** A stored host that uses a provider with no upstream: a plain host whose row is changed directly */
const storeWithout = async (provider = "authelia", extra = {}) => {
	const made = await admin.post("/nginx/proxy-hosts", body());
	if (made.status !== 201) throw new Error(made.text);
	await api
		.db("proxy_host")
		.where({ id: made.body.id })
		.update({ npmpro_auth_request: provider, ...extra });
	return made.body;
};

it("refuses a create with a host provider that has no upstream", async () => {
	const answer = await admin.post("/nginx/proxy-hosts", body({ npmpro_auth_request: "authelia" }));
	assert.equal(answer.status, 400, answer.text);
	assert.equal(answer.body.error.message, REFUSAL_AUTHELIA);
	assert.equal(answer.body.error.message_i18n, "error.auth-request-no-upstream");
});

it("refuses a create with a location provider that has no upstream", async () => {
	const answer = await admin.post(
		"/nginx/proxy-hosts",
		body({
			locations: [
				{
					path: "/x",
					forward_scheme: "http",
					forward_host: "10.0.9.2",
					forward_port: 81,
					npmpro_auth_request: "tinyauth",
				},
			],
		}),
	);
	assert.equal(answer.status, 400, answer.text);
	assert.match(answer.body.error.message, TINYAUTH_REFUSAL);
});

it("accepts a create with an own upstream, a cu_ custom upstream or a default in the environment", async () => {
	const own = await admin.post(
		"/nginx/proxy-hosts",
		body({ npmpro_auth_request: "authelia", npmpro_auth_request_upstream: "http://own.lan:9091" }),
	);
	assert.equal(own.status, 201, own.text);
	const custom = await admin.post(
		"/nginx/proxy-hosts",
		body({ npmpro_auth_request: "authelia", npmpro_auth_request_upstream: "http://cu_custom" }),
	);
	assert.equal(custom.status, 201, custom.text);
	process.env.AUTH_REQUEST_AUTHELIA_UPSTREAM = "http://a:9091";
	try {
		const fromEnv = await admin.post("/nginx/proxy-hosts", body({ npmpro_auth_request: "authelia" }));
		assert.equal(fromEnv.status, 201, fromEnv.text);
	} finally {
		delete process.env.AUTH_REQUEST_AUTHELIA_UPSTREAM;
	}
});

it("accepts an update that leaves a stored missing upstream alone and refuses a new provider without one", async () => {
	const host = await storeWithout();
	const same = await admin.put(`/nginx/proxy-hosts/${host.id}`, { npmpro_description: "changed" });
	assert.equal(same.status, 200, same.text);
	const added = await admin.put(`/nginx/proxy-hosts/${host.id}`, {
		locations: [
			{
				path: "/anubis",
				forward_scheme: "http",
				forward_host: "10.0.9.3",
				forward_port: 82,
				npmpro_auth_request: "anubis",
			},
		],
	});
	assert.equal(added.status, 400, added.text);
	assert.match(added.body.error.message, ANUBIS_REFUSAL);
});

it("refuses to enable a disabled host that has no upstream", async () => {
	const host = await storeWithout("authelia", { enabled: false });
	const answer = await admin.post(`/nginx/proxy-hosts/${host.id}/enable`);
	assert.equal(answer.status, 400, answer.text);
	assert.equal(answer.body.error.message, REFUSAL_AUTHELIA);
});

it("marks a stored host without an upstream offline before rendering, with no nginx -t", async () => {
	const host = await storeWithout();
	const configFile = `data/nginx/proxy_host/${host.id}.conf`;
	await api.outside.clearCalls();
	const row = await proxyHostModel.query().findById(host.id).withGraphFetched("[locations]");
	const status = await internalNginx.configureNow(proxyHostModel, "proxy_host", row);
	assert.deepEqual(status, { npmpro_nginx_online: false, npmpro_nginx_err: MARK });
	assert.deepEqual(
		(await api.outside.calls()).filter((line) => line.startsWith("nginx")),
		[],
	);
	const stored = await api.db("proxy_host").where({ id: host.id }).first();
	assert.equal(Boolean(stored.npmpro_nginx_online), false);
	assert.equal(stored.npmpro_nginx_err, MARK);
	assert.equal(await fileExists(api, configFile), false);
});

it("configureManyNow marks the host without an upstream and writes the others", async () => {
	const waiting = await storeWithout();
	const fine = await admin.post("/nginx/proxy-hosts", body());
	assert.equal(fine.status, 201, fine.text);
	const load = (id) => proxyHostModel.query().findById(id).withGraphFetched("[locations]");
	const entries = [
		{ model: proxyHostModel, hostType: "proxy_host", host: await load(waiting.id) },
		{ model: proxyHostModel, hostType: "proxy_host", host: await load(fine.body.id) },
	];
	await internalNginx.configureManyNow(entries, { keepPrevious: true });
	const waitingRow = await api.db("proxy_host").where({ id: waiting.id }).first();
	assert.equal(Boolean(waitingRow.npmpro_nginx_online), false);
	assert.equal(waitingRow.npmpro_nginx_err, MARK);
	assert.equal(await fileExists(api, `data/nginx/proxy_host/${waiting.id}.conf`), false);
	const fineRow = await api.db("proxy_host").where({ id: fine.body.id }).first();
	assert.equal(Boolean(fineRow.npmpro_nginx_online), true);
	assert.ok(await fileExists(api, `data/nginx/proxy_host/${fine.body.id}.conf`));
});

it("the template renders no upstream block for an empty authelia upstream", async () => {
	const text = await utils.renderTemplate("proxy_host.conf", {
		id: 7,
		npmpro_auth_request: "authelia",
		domain_names: ["t.example.com"],
		forward_scheme: "http",
		forward_host: "10.0.0.1",
		forward_port: 80,
		locations: [],
		env: { AUTH_REQUEST_AUTHELIA_UPSTREAM: "" },
		auth_request_authelia_upstream_host: "",
	});
	assert.doesNotMatch(text, EMPTY_SERVER);
	assert.doesNotMatch(text, EMPTY_UPSTREAM);
});

it("the template version is pinned by the envs file", async () => {
	const envs = await readFile(path.join(import.meta.dirname, "../../rootfs/usr/local/bin/envs.sh"), "utf8");
	assert.match(envs, TEMPLATE_VERSION);
});

const loadHost = (id) => proxyHostModel.query().findById(id).withGraphFetched("[locations]");

it("marks a host that already has a rendered config: the config becomes .err, no nginx -t, the state is reported", async () => {
	const made = await admin.post("/nginx/proxy-hosts", body());
	if (made.status !== 201) throw new Error(made.text);
	const configFile = `data/nginx/proxy_host/${made.body.id}.conf`;
	assert.ok(await fileExists(api, configFile));
	await api.db("proxy_host").where({ id: made.body.id }).update({ npmpro_auth_request: "authelia" });
	await api.outside.clearCalls();
	const status = await internalNginx.configureNow(proxyHostModel, "proxy_host", await loadHost(made.body.id));
	assert.deepEqual(status, { npmpro_nginx_online: false, npmpro_nginx_err: MARK });
	assert.equal(await fileExists(api, configFile), false);
	assert.ok(await fileExists(api, `${configFile}.err`));
	assert.deepEqual(
		(await api.outside.calls()).filter((line) => line.startsWith("nginx")),
		[],
	);
	await (await import("../internal/host-notify.js")).settledHostReports();
	const state = await api
		.db("npmpro_notification_state")
		.where({ event: "host.config_error" })
		.whereLike("object_id", `%:${made.body.id}`);
	assert.equal(state.length, 1);
});

const location = (extra) => ({
	path: "/loc",
	forward_scheme: "http",
	forward_host: "10.0.9.5",
	forward_port: 83,
	...extra,
});

it("ignores a disabled location that uses a provider with no upstream", async () => {
	const answer = await admin.post(
		"/nginx/proxy-hosts",
		body({ locations: [location({ npmpro_auth_request: "tinyauth", npmpro_enabled: false })] }),
	);
	assert.equal(answer.status, 201, answer.text);
	assert.equal(answer.body.npmpro_nginx_online, true);
	assert.ok(await fileExists(api, `data/nginx/proxy_host/${answer.body.id}.conf`));
});

it("counts a cu_ custom upstream on a location as its own", async () => {
	const answer = await admin.post(
		"/nginx/proxy-hosts",
		body({
			locations: [location({ npmpro_auth_request: "tinyauth", npmpro_auth_request_upstream: "http://cu_tiny" })],
		}),
	);
	assert.equal(answer.status, 201, answer.text);
});

it("counts a default set in Settings, and refuses again once it is cleared", async () => {
	const set = await admin.put(FORWARD_AUTH, { authelia_upstream: "http://auth.lan:9091" });
	assert.equal(set.status, 200, set.text);
	const accepted = await admin.post("/nginx/proxy-hosts", body({ npmpro_auth_request: "authelia" }));
	assert.equal(accepted.status, 201, accepted.text);
	assert.equal(accepted.body.npmpro_nginx_online, true);
	assert.match(await api.read(`data/nginx/proxy_host/${accepted.body.id}.conf`), AUTH_LAN_SERVER);
	// the clear is refused while a host uses the default, so the hosts that use authelia go first
	await api.db("proxy_host").where({ npmpro_auth_request: "authelia" }).delete();
	const cleared = await admin.put(FORWARD_AUTH, { authelia_upstream: "" });
	assert.equal(cleared.status, 200, cleared.text);
	const refused = await admin.post("/nginx/proxy-hosts", body({ npmpro_auth_request: "authelia" }));
	assert.equal(refused.status, 400, refused.text);
});

it("renders the generated config of a host with a cu_ upstream and none for an empty default", async () => {
	const custom = await storeWithout("authelia", { npmpro_auth_request_upstream: "http://cu_auth" });
	await internalNginx.configureNow(proxyHostModel, "proxy_host", await loadHost(custom.id));
	const config = await api.read(`data/nginx/proxy_host/${custom.id}.conf`);
	assert.doesNotMatch(config, EMPTY_UPSTREAM);
	assert.match(config, CU_AUTH_PASS);
	const empty = await storeWithout();
	await internalNginx.configureNow(proxyHostModel, "proxy_host", await loadHost(empty.id));
	assert.equal(await fileExists(api, `data/nginx/proxy_host/${empty.id}.conf`), false);
});

// last: the full regeneration renders every host of this file
it("a host marked for a missing upstream is not regenerated again on the next starts", async () => {
	const { default: setup } = await import("../setup.js");
	const host = await storeWithout();
	assert.ok(await fileExists(api, `data/nginx/proxy_host/${host.id}.conf`));
	const start = async (env = {}) => {
		Object.assign(process.env, env);
		const logged = mock.method(console, "log", () => {});
		try {
			await setup();
		} finally {
			logged.mock.restore();
			for (const name of Object.keys(env)) delete process.env[name];
		}
		return logged.mock.calls.map((call) => call.arguments.join(" "));
	};
	// a start with a changed template version: the host is marked and its config (renamed .err) is a leftover
	await start({ REGENERATE_ALL: "true", ENV_SHA512SUM: "changed" });
	assert.equal(await fileExists(api, `data/nginx/proxy_host/${host.id}.conf`), false);
	for (const round of [1, 2]) {
		// a row stored online (an upstream that went away without a full regeneration) is marked again, still no reload
		if (round === 2) await api.db("proxy_host").where({ id: host.id }).update({ npmpro_nginx_online: 1 });
		const reloadsBefore = reloads(api);
		const lines = await start();
		assert.deepEqual(
			lines.filter((line) => MISSING_LINE.test(line)),
			[],
			`start ${round} regenerated a config`,
		);
		assert.equal(reloads(api), reloadsBefore, `start ${round} reloaded nginx`);
		assert.equal(await fileExists(api, `data/nginx/proxy_host/${host.id}.conf`), false);
		const row = await api.db("proxy_host").where({ id: host.id }).first();
		assert.equal(row.npmpro_nginx_online, 0);
		assert.equal(row.npmpro_nginx_err, MARK);
	}
});
