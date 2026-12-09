import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";
import { fileExists } from "./support/hosts.js";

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
const MARK = "Forward authentication: no upstream for Authelia (Settings, Forward authentication)";

const TINYAUTH_REFUSAL = /^Forward authentication with Tinyauth has no upstream\./u;
const ANUBIS_REFUSAL = /^Forward authentication with Anubis has no upstream\./u;
const TEMPLATE_VERSION = /^TV="34"$/mu;
const EMPTY_SERVER = /server\s+resolve;/u;
const EMPTY_UPSTREAM = /upstream auth_request_authelia_/u;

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
