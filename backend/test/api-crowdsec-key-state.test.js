import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, before, it, mock } from "node:test";
import { startApi } from "./support/api.js";

const KEY = "k-secret-123";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T/u;
let api;
let admin;
let lapi;
let appsec;
let lapiUrl;
let appsecUrl;
let appsecStatus = 401;
let lapiStatus = 200;
const OFF = { lapi: false, appsec: false, confirmed: false, since: null, status: null };
const flagSet = () => existsSync(path.join(api.root, "run/npmpro/crowdsec-key-refused"));

const listen = async (server) => {
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return `http://127.0.0.1:${server.address().port}`;
};

before(async () => {
	api = await startApi();
	admin = await api.admin();
	// the LAPI takes the key until lapiStatus is 401 or 403
	lapi = http.createServer((_req, res) => {
		res.writeHead(lapiStatus, { "content-type": "application/json" });
		res.end(lapiStatus === 200 ? "null" : '{"message":"access forbidden"}');
	});
	// AppSec refuses every key until appsecStatus is 200
	appsec = http.createServer((_req, res) => {
		res.writeHead(appsecStatus);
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
	assert.deepEqual(await refused(), OFF);
	assert.equal((await admin.get("/monitoring/summary")).body.crowdsec_key_refused, false);
	assert.equal(flagSet(), false);
});

it("a save with a key AppSec refuses and the LAPI takes sets the AppSec part only: not confirmed, no flag", async () => {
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
	assert.deepEqual(state, { ...OFF, appsec: true });
	assert.equal((await admin.get("/monitoring/summary")).body.crowdsec_key_refused, false);
	assert.equal(flagSet(), false);
});

it("a LAPI that refuses the same key confirms the refusal: the flag file is written and the summary says so", async () => {
	lapiStatus = 403;
	const saved = await admin.put("/settings/crowdsec", { captcha_expiration: 7200, force: true });
	assert.equal(saved.status, 200, saved.text);
	const state = await waitFor(async () => ((await refused()).confirmed ? await refused() : null));
	assert.equal(state.lapi, true);
	assert.equal(state.appsec, true);
	assert.equal(state.status, 403);
	assert.match(state.since, ISO_DATE);
	assert.equal(flagSet(), true);
	assert.equal((await admin.get("/monitoring/summary")).body.crowdsec_key_refused, true);
});

it("Test connection with the saved key feeds the LAPI part: a LAPI that takes the key again removes the flag", async () => {
	lapiStatus = 200;
	const tested = await admin.post("/settings/crowdsec/test", {});
	assert.equal(tested.status, 200, tested.text);
	assert.deepEqual(await refused(), { ...OFF, appsec: true });
	assert.equal(flagSet(), false);
	lapiStatus = 401;
	assert.equal((await admin.post("/settings/crowdsec/test", {})).status, 200);
	assert.equal((await refused()).confirmed, true);
	assert.equal(flagSet(), true);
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

it("turning the bouncer off clears it and removes the flag", async () => {
	assert.equal(flagSet(), true);
	const saved = await admin.put("/settings/crowdsec", { enabled: false });
	assert.equal(saved.status, 200, saved.text);
	assert.deepEqual(await refused(), OFF);
	assert.equal(flagSet(), false);
	lapiStatus = 200;
	assert.equal((await admin.get("/monitoring/summary")).body.crowdsec_key_refused, false);
	assert.equal(JSON.stringify(await admin.get("/settings/crowdsec")).includes(KEY), false);
});

it("a save with a key AppSec accepts clears an earlier AppSec refusal and logs it once", async () => {
	const body = {
		enabled: true,
		api_url: lapiUrl,
		api_key: KEY,
		appsec_url: appsecUrl,
		appsec_failure_action: "passthrough",
		force: true,
	};
	appsecStatus = 401;
	assert.equal((await admin.put("/settings/crowdsec", body)).status, 200);
	assert.equal((await waitFor(async () => ((await refused()).appsec ? await refused() : null))).appsec, true);

	const logged = mock.method(console, "log");
	try {
		appsecStatus = 200;
		const saved = await admin.put("/settings/crowdsec", { ...body, captcha_expiration: 7300 });
		assert.equal(saved.status, 200, saved.text);
		const cleared = await waitFor(async () => ((await refused()).appsec ? null : await refused()));
		assert.deepEqual(cleared, OFF);
		const again = logged.mock.calls.filter((call) =>
			call.arguments.join(" ").includes("accepts the API key again"),
		);
		assert.equal(again.length, 1);
	} finally {
		logged.mock.restore();
	}
});
