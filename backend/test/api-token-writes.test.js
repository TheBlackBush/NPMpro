import assert from "node:assert/strict";
import http from "node:http";
import { after, before, it } from "node:test";
import { adminToken } from "./support/admin-token.js";
import { startApi } from "./support/api.js";

// API tokens and the writes that could send a stored secret or traffic somewhere new (item 44, spec "Session-only
// writes"): a token is refused when the body changes a marked value, and a refused write changes nothing

const BASE = "/backups";
const KEY = "fake-crowdsec-key-0123456789";
const LICENSE = "fake-license-key-0123456789";
const REFUSED = "API tokens cannot be used for this request";

let api;
let admin;
let token;
let evil;
let evilUrl;
const evilHits = [];

before(async () => {
	api = await startApi();
	admin = await api.admin();
	evil = http.createServer((req, res) => {
		evilHits.push(req.headers["x-api-key"]);
		res.writeHead(200, { "content-type": "application/json" });
		res.end("null");
	});
	await new Promise((resolve) => evil.listen(0, "127.0.0.1", resolve));
	evilUrl = `http://127.0.0.1:${evil.address().port}`;
	token = await adminToken(api);
	// the first use of a token is audited: do it before a test compares the audit rows
	await token.get("/users/me");
});
after(async () => {
	if (evil) await new Promise((resolve) => evil.close(resolve));
	await api?.stop();
});

// the GeoIP download keeps writing its progress into its row
const PROGRESS = ["last_check", "last_error", "last_update"];
const withoutProgress = (row) => {
	const { meta, ...rest } = row;
	const kept = Object.fromEntries(
		Object.entries(JSON.parse(meta ?? "{}")).filter(([key]) => !PROGRESS.includes(key)),
	);
	return { ...rest, meta: kept };
};
const rows = async () => ({
	settings: (await api.db("setting").orderBy("id")).map(withoutProgress),
	audit: await api.db("audit_log").count({ n: "id" }).first(),
});
const refused = async (call) => {
	const before = await rows();
	const res = await call();
	assert.equal(res.status, 403, res.text);
	assert.equal(res.body.error.message, REFUSED);
	assert.deepEqual(await rows(), before);
};

it("PUT /settings/geoip is a session write", async () => {
	await refused(() => token.put("/settings/geoip", { provider: "maxmind", account_id: "1", license_key: LICENSE }));
	const res = await admin.put("/settings/geoip", { provider: "dbip" });
	assert.equal(res.status, 200, res.text);
});

it("PUT /settings/acme is refused for a token only when it changes the server", async () => {
	await refused(() => token.put("/settings/acme", { server: "https://good.example/dir", email: "a@example.com" }));
	const current = (await admin.get("/settings/acme")).body.server;
	const same = await token.put("/settings/acme", { email: "ops@example.com" });
	assert.equal(same.status, 200, same.text);
	const again = await token.put("/settings/acme", { server: current, email: "ops2@example.com" });
	assert.equal(again.status, 200, again.text);
});

it("PUT /settings/runtime/ddns is refused for a token only when it changes a lookup destination", async () => {
	const ddns = (await admin.get("/settings/runtime/ddns")).body;
	assert.ok(Array.isArray(ddns.ipv4_services), "the answer lists the services in use");
	await refused(() =>
		token.put("/settings/runtime/ddns", { ipv4_services: ["https://ip.example.org/", "https://ip2.example.org/"] }),
	);
	await refused(() => token.put("/settings/runtime/ddns", { resolver: ["192.0.2.53"] }));
	const period = await token.put("/settings/runtime/ddns", { period: "10m" });
	assert.equal(period.status, 200, period.text);
	const repeated = await token.put("/settings/runtime/ddns", { ipv4_services: ddns.ipv4_services });
	assert.equal(repeated.status, 200, repeated.text);
});

it("PUT /settings/runtime/nginx is refused for a token only when it changes the resolver addresses", async () => {
	await refused(() => token.put("/settings/runtime/nginx", { resolver_addresses: ["192.0.2.53"] }));
	const other = await token.put("/settings/runtime/nginx", { worker_connections: 2048 });
	assert.equal(other.status, 200, other.text);
});

it("PUT /settings/runtime/forward-auth stays refused for a token", async () => {
	await refused(() => token.put("/settings/runtime/forward-auth", { enabled: false }));
});

const keepBackup = async (types) => {
	const made = await admin.post(BASE, { types, secrets: false, keep: true });
	assert.equal(made.status, 200, made.text);
	return made.body.entry.name;
};

// the body a token sends to restore or merge: the plan of a merge is read by the session, a token cannot plan
const restoreBody = async (name, mode, types) => {
	const { token: session } = (await admin.post(`${BASE}/${name}/inspect`, {})).body;
	const body = { mode, types, confirm: true };
	if (mode === "merge") {
		const plan = await admin.post(`${BASE}/restore/${session}/plan`, { mode, types });
		assert.equal(plan.status, 200, plan.text);
		body.plan_hash = plan.body.hash;
	}
	return [`${BASE}/restore/${session}`, body];
};

// the backup holds the URL (and the GeoIP account), never the key: a restore by token would send the stored key there
it("a token restore or merge of the CrowdSec settings cannot move the stored key to a new URL", async () => {
	assert.equal((await admin.put("/settings/crowdsec", { api_url: evilUrl, api_key: KEY })).status, 200);
	const name = await keepBackup(["settings_crowdsec"]);
	assert.equal((await admin.put("/settings/crowdsec", { api_url: "http://127.0.0.1:1" })).status, 200);
	await api.db("npmpro_api_token").update({ allow_delete: true });
	for (const mode of ["merge", "replace"]) {
		const before = await rows();
		const res = await token.post(...(await restoreBody(name, mode, ["settings_crowdsec"])));
		assert.equal(res.status, 403, `${mode}: ${res.text}`);
		assert.deepEqual(await rows(), before, mode);
	}
	assert.equal((await admin.get("/settings/crowdsec")).body.api_url, "http://127.0.0.1:1");
});

it("a token restore or merge of the monitoring settings cannot move the stored GeoIP account and key", async () => {
	assert.equal(
		(await admin.put("/settings/geoip", { provider: "maxmind", account_id: "111", license_key: LICENSE })).status,
		200,
	);
	const name = await keepBackup(["settings_monitoring"]);
	assert.equal((await admin.put("/settings/geoip", { account_id: "222" })).status, 200);
	for (const mode of ["merge", "replace"]) {
		const before = await rows();
		const res = await token.post(...(await restoreBody(name, mode, ["settings_monitoring"])));
		assert.equal(res.status, 403, `${mode}: ${res.text}`);
		assert.deepEqual(await rows(), before, mode);
	}
	assert.equal((await admin.get("/settings/geoip")).body.account_id, "222");
});
