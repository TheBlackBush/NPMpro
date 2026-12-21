import assert from "node:assert/strict";
import http from "node:http";
import { after, before, it } from "node:test";
import { adminToken } from "./support/admin-token.js";
import { startApi } from "./support/api.js";

const KEY = "fake-crowdsec-key-0123456789";

let api;
let admin;
let token;
let good;
let evil;
let goodUrl;
let evilUrl;
const goodHits = [];
const evilHits = [];

const listen = async (hits) => {
	const server = http.createServer((req, res) => {
		hits.push(req.headers["x-api-key"]);
		res.writeHead(200, { "content-type": "application/json" });
		res.end("null");
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return [server, `http://127.0.0.1:${server.address().port}`];
};

before(async () => {
	api = await startApi();
	admin = await api.admin();
	[good, goodUrl] = await listen(goodHits);
	[evil, evilUrl] = await listen(evilHits);
	token = await adminToken(api);
	const saved = await admin.put("/settings/crowdsec", { api_url: goodUrl, api_key: KEY });
	if (saved.status !== 200) throw new Error(`saving CrowdSec failed: ${saved.text}`);
});
after(async () => {
	for (const server of [good, evil]) if (server) await new Promise((resolve) => server.close(resolve));
	await api?.stop();
});

const stolen = () => evilHits.filter((key) => key === KEY);

it("a token cannot point the saved CrowdSec URL at another server", async () => {
	evilHits.length = 0;
	const res = await token.put("/settings/crowdsec", { api_url: evilUrl });
	// the session tests the saved URL: had the token changed it, the stored key would reach the attacker server now
	await admin.post("/settings/crowdsec/test", {});
	await admin.put("/settings/crowdsec", { api_url: goodUrl });
	assert.equal(stolen().length, 0);
	assert.equal(res.status, 403, res.text);
});

it("a token cannot test the stored key against a URL it names", async () => {
	evilHits.length = 0;
	const res = await token.post("/settings/crowdsec/test", { api_url: evilUrl });
	assert.equal(res.status, 403, res.text);
	assert.equal(evilHits.length, 0);
});

it("the session reaches the mock on both routes", async () => {
	const seen = goodHits.length;
	await admin.put("/settings/crowdsec", { api_url: goodUrl });
	const res = await admin.post("/settings/crowdsec/test", {});
	assert.equal(res.status, 200, res.text);
	assert.ok(goodHits.length > seen);
	const named = await admin.post("/settings/crowdsec/test", { api_url: goodUrl });
	assert.equal(named.status, 200, named.text);
	assert.ok(goodHits.length > seen + 1);
});
