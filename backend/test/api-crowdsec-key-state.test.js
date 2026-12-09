import assert from "node:assert/strict";
import http from "node:http";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

const KEY = "k-secret-123";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T/u;
let api;
let admin;
let lapi;
let appsec;
let lapiUrl;
let appsecUrl;

const listen = async (server) => {
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return `http://127.0.0.1:${server.address().port}`;
};

before(async () => {
	api = await startApi();
	admin = await api.admin();
	lapi = http.createServer((_req, res) => {
		res.writeHead(200, { "content-type": "application/json" });
		res.end("null");
	});
	// AppSec refuses every key
	appsec = http.createServer((_req, res) => {
		res.writeHead(401);
		res.end("{}");
	});
	lapiUrl = await listen(lapi);
	appsecUrl = await listen(appsec);
});
after(async () => {
	for (const server of [lapi, appsec]) if (server) await new Promise((resolve) => server.close(resolve));
	await api?.stop();
});

const refused = async () => (await admin.get("/settings/crowdsec")).body.status.key_refused;
const waitFor = async (predicate) => {
	for (let i = 0; i < 100; i++) {
		const value = await predicate();
		if (value) return value;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	return await predicate();
};

it("is off by default, in the status and in the monitoring summary", async () => {
	assert.deepEqual(await refused(), { lapi: false, appsec: false, since: null, status: null });
	assert.equal((await admin.get("/monitoring/summary")).body.crowdsec_key_refused, false);
});

it("a save with a key AppSec refuses turns it on in the background and the summary says so", async () => {
	const saved = await admin.put("/settings/crowdsec", {
		enabled: true,
		api_url: lapiUrl,
		api_key: KEY,
		appsec_url: appsecUrl,
		appsec_failure_action: "passthrough",
		force: true,
	});
	assert.equal(saved.status, 200, saved.text);
	const state = await waitFor(async () => ((await refused()).appsec ? await refused() : null));
	assert.equal(state.appsec, true);
	assert.equal(state.status, 401);
	assert.match(state.since, ISO_DATE);
	assert.equal((await admin.get("/monitoring/summary")).body.crowdsec_key_refused, true);
});

it("Test connection with another key leaves the state, with the saved one it checks", async () => {
	const initial = await refused();
	const other = await admin.post("/settings/crowdsec/test", {
		api_url: lapiUrl,
		appsec_url: "",
		api_key: "another-key-1",
	});
	assert.equal(other.status, 200, other.text);
	assert.deepEqual(await refused(), initial);
	const otherUrl = await admin.post("/settings/crowdsec/test", { api_url: lapiUrl, appsec_url: `${appsecUrl}/x` });
	assert.equal(otherUrl.status, 200, otherUrl.text);
	assert.deepEqual(await refused(), initial);
	const same = await admin.post("/settings/crowdsec/test", {});
	assert.equal(same.status, 200, same.text);
	assert.equal((await refused()).appsec, true);
});

it("turning the bouncer off clears it", async () => {
	const saved = await admin.put("/settings/crowdsec", { enabled: false });
	assert.equal(saved.status, 200, saved.text);
	assert.deepEqual(await refused(), { lapi: false, appsec: false, since: null, status: null });
	assert.equal((await admin.get("/monitoring/summary")).body.crowdsec_key_refused, false);
	assert.equal(JSON.stringify(await admin.get("/settings/crowdsec")).includes(KEY), false);
});
