import assert from "node:assert/strict";
import http from "node:http";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

const URL_PATH = "/settings/crowdsec/bot-detection";
const KEY = "k-secret-123";
const CHALLENGE = JSON.stringify({ action: "challenge", http_status: 200, user_body_content: "<html></html>" });
const ALLOW = JSON.stringify({ action: "allow", http_status: 200 });
let api;
let admin;
let server;
let base;
let answer = { status: 200, body: ALLOW };
const seen = [];

before(async () => {
	api = await startApi();
	admin = await api.admin();
	server = http.createServer((req, res) => {
		if (req.url.startsWith("/v1/")) {
			res.writeHead(200, { "content-type": "application/json" });
			res.end("null");
			return;
		}
		seen.push(req.headers);
		res.writeHead(answer.status, { "content-type": "application/json" });
		res.end(answer.body);
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
	if (server) await new Promise((resolve) => server.close(resolve));
	await api?.stop();
});

const stateOf = async () => {
	const res = await admin.get(URL_PATH);
	assert.equal(res.status, 200, res.text);
	assert.deepEqual(Object.keys(res.body), ["state"]);
	return res.body.state;
};
const save = async (values) => {
	const res = await admin.put("/settings/crowdsec", { force: true, ...values });
	assert.equal(res.status, 200, res.text);
};

it("is for administrators only", async () => {
	assert.equal((await api.client().get(URL_PATH)).status, 401);
	const user = await api.limited({ visibility: "all" });
	assert.equal((await user.get(URL_PATH)).status, 403);
});

it("says that CrowdSec or AppSec is not set up, without a request", async () => {
	assert.equal(await stateOf(), "crowdsec_off");
	await save({ enabled: true, api_url: base, api_key: KEY, appsec_url: "" });
	assert.equal(await stateOf(), "appsec_off");
	assert.equal(seen.length, 0);
});

it("reads the state from AppSec's answer, whatever its HTTP status", async () => {
	await save({ appsec_url: `${base}/appsec`, appsec_failure_action: "passthrough" });
	answer = { status: 403, body: CHALLENGE };
	assert.equal(await stateOf(), "active");
	answer = { status: 200, body: CHALLENGE };
	assert.equal(await stateOf(), "active");
	answer = { status: 200, body: ALLOW };
	assert.equal(await stateOf(), "inactive");
	const last = seen.at(-1);
	assert.equal(last["x-crowdsec-appsec-api-key"], KEY);
	assert.equal(last["x-crowdsec-appsec-uri"], "/");
	assert.match(last["x-crowdsec-appsec-user-agent"], /^Mozilla\//u);
});

it("is unknown when AppSec refuses the key, blocks the request, or gives no usable answer", async () => {
	for (const next of [
		{ status: 401, body: CHALLENGE },
		{ status: 403, body: '{"action":"ban","http_status":403}' },
		{ status: 200, body: "not json" },
		{ status: 200, body: "null" },
		{ status: 500, body: "" },
	]) {
		answer = next;
		// biome-ignore lint/performance/noAwaitInLoops: the fake AppSec has one answer at a time
		assert.equal(await stateOf(), "unknown", JSON.stringify(next));
	}
	await save({ appsec_url: "http://127.0.0.1:1" });
	assert.equal(await stateOf(), "unknown");
});
