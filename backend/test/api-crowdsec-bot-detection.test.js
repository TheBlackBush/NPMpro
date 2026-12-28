import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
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
// what the stand-in answers to a request with the header of a host with bot detection off; null: as without it
let exemptAnswer = null;
const seen = [];
const BROWSER = /^Mozilla\//u;
// the questions about the check, without the connection tests a save makes
const questions = () => seen.filter((headers) => BROWSER.test(headers["x-crowdsec-appsec-user-agent"]));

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
		const given = req.headers["x-npmpro-bot-detection"] === "off" ? (exemptAnswer ?? answer) : answer;
		res.writeHead(given.status, { "content-type": "application/json" });
		res.end(given.body);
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
	return res.status === 200 ? res.body.state : `HTTP ${res.status}`;
};
const save = async (values) => {
	const res = await admin.put("/settings/crowdsec", { force: true, ...values });
	if (res.status !== 200) throw new Error(res.text);
};
// an answer is kept for a while per AppSec address, so each new answer gets an address of its own
let addresses = 0;
const answerWith = async (next, exempt = null) => {
	answer = next;
	exemptAnswer = exempt;
	addresses += 1;
	await save({ appsec_url: `${base}/appsec-${addresses}` });
};

it("is for administrators only", async () => {
	assert.equal((await api.client().get(URL_PATH)).status, 401);
	const user = await api.limited({ visibility: "all" });
	assert.equal((await user.get(URL_PATH)).status, 403);
});

it("says that CrowdSec or AppSec is not set up, without a request", async () => {
	assert.deepEqual((await admin.get(URL_PATH)).body, { state: "crowdsec_off", exemption: "unknown" });
	await save({ enabled: true, api_url: base, api_key: KEY, appsec_url: "" });
	assert.deepEqual((await admin.get(URL_PATH)).body, { state: "appsec_off", exemption: "unknown" });
	assert.equal(seen.length, 0);
});

it("reads the state from AppSec's answer, whatever its HTTP status", async () => {
	await save({ appsec_failure_action: "passthrough" });
	await answerWith({ status: 403, body: CHALLENGE });
	assert.equal(await stateOf(), "active");
	await answerWith({ status: 200, body: CHALLENGE });
	assert.equal(await stateOf(), "active");
	await answerWith({ status: 200, body: ALLOW });
	assert.deepEqual((await admin.get(URL_PATH)).body, { state: "inactive", exemption: "unknown" });
	const last = questions().at(-1);
	assert.equal(last["x-crowdsec-appsec-api-key"], KEY);
	assert.equal(last["x-crowdsec-appsec-uri"], "/");
});

it("asks AppSec once for many requests: CrowdSec bans an address that leaves many checks unsolved", async () => {
	await answerWith({ status: 403, body: CHALLENGE });
	const asked = questions().length;
	assert.deepEqual(await Promise.all([stateOf(), stateOf(), stateOf()]), ["active", "active", "active"]);
	assert.equal(await stateOf(), "active");
	// one question per address: the check itself and the exemption
	const ips = questions()
		.slice(asked)
		.map((headers) => headers["x-crowdsec-appsec-ip"]);
	assert.deepEqual(ips, ["192.0.2.1", "198.51.100.1"]);
});

it("says whether CrowdSec has the rule for hosts with bot detection off, asked only while the check is on", async () => {
	const body = async () => (await admin.get(URL_PATH)).body;
	const results = [];
	for (const exempt of [
		{ status: 200, body: ALLOW },
		{ status: 200, body: CHALLENGE },
		{ status: 403, body: '{"action":"ban","http_status":403}' },
		{ status: 401, body: ALLOW },
		{ status: 500, body: "" },
	]) {
		await answerWith({ status: 403, body: CHALLENGE }, exempt);
		results.push(await body());
	}
	assert.deepEqual(
		results,
		["ready", "missing", "unknown", "unknown", "unknown"].map((exemption) => ({ state: "active", exemption })),
	);
	// an unknown exemption is kept with its state, so the first question is not asked again early
	const asked = questions().length;
	assert.deepEqual(await body(), { state: "active", exemption: "unknown" });
	assert.equal(questions().length, asked);
	// only the second question has the header
	assert.deepEqual(
		questions()
			.slice(-2)
			.map((headers) => headers["x-npmpro-bot-detection"]),
		[undefined, "off"],
	);
	await answerWith({ status: 200, body: ALLOW }, { status: 200, body: ALLOW });
	const askedActive = questions().length;
	assert.deepEqual(await body(), { state: "inactive", exemption: "unknown" });
	assert.equal(questions().length - askedActive, 1);
});

it("is unknown when AppSec refuses the key, blocks the request, or gives no usable answer", async () => {
	const states = [];
	for (const next of [
		{ status: 401, body: CHALLENGE },
		{ status: 403, body: '{"action":"ban","http_status":403}' },
		{ status: 200, body: "not json" },
		{ status: 200, body: "null" },
		{ status: 500, body: "" },
	]) {
		await answerWith(next);
		states.push(await stateOf());
	}
	assert.deepEqual(states, ["unknown", "unknown", "unknown", "unknown", "unknown"]);
	// not kept: the next request asks again
	answer = { status: 200, body: ALLOW };
	assert.equal(await stateOf(), "inactive");
	await save({ appsec_url: "http://127.0.0.1:1" });
	assert.equal(await stateOf(), "unknown");
});

it("nobody gets the check while nginx has not loaded the bouncer", async () => {
	await answerWith({ status: 403, body: CHALLENGE });
	assert.equal(await stateOf(), "active");
	const include = path.join(api.root, "data/npmpro/nginx/crowdsec.conf");
	const loaded = readFileSync(include, "utf8");
	writeFileSync(include, "");
	assert.equal(await stateOf(), "crowdsec_off");
	writeFileSync(include, loaded);
	assert.equal(await stateOf(), "active");
});
