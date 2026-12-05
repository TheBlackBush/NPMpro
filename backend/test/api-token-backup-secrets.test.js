import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { adminToken } from "./support/admin-token.js";
import { startApi } from "./support/api.js";

// D14: an API token cannot create or export a backup with secrets; without secrets it can, a session can do both

const PASSPHRASE = "a long passphrase 1";
const REFUSED = "API tokens cannot be used for this request";

let api;
let admin;
let token;

before(async () => {
	api = await startApi();
	admin = await api.admin();
	token = await adminToken(api);
});
after(() => api?.stop());

const stored = async () => (await admin.get("/backups")).body.map((row) => row.name);

it("refuses a token that creates a backup with secrets, and writes no file", async () => {
	const files = await stored();
	const done = await token.post("/backups", {
		types: ["proxy_hosts"],
		secrets: true,
		passphrase: PASSPHRASE,
		keep: true,
	});
	assert.equal(done.status, 403, done.text);
	assert.equal(done.body.error.message, REFUSED);
	assert.deepEqual(await stored(), files);
	const download = await token.post("/backups", {
		types: ["proxy_hosts"],
		secrets: true,
		passphrase: PASSPHRASE,
		keep: false,
	});
	assert.equal(download.status, 403, download.text);
});

it("lets a token create a backup without secrets, and a session one with secrets", async () => {
	const open = await token.post("/backups", { types: ["proxy_hosts"], secrets: false, keep: true });
	assert.equal(open.status, 200, open.text);
	const session = await admin.post("/backups", {
		types: ["proxy_hosts"],
		secrets: true,
		passphrase: PASSPHRASE,
		keep: true,
	});
	assert.equal(session.status, 200, session.text);
});

it("refuses a token that exports items with secrets, and allows it without", async () => {
	const host = await admin.post("/nginx/proxy-hosts", {
		domain_names: ["secrets-export.example.com"],
		forward_scheme: "http",
		forward_host: "127.0.0.1",
		forward_port: 8080,
	});
	assert.equal(host.status, 201, host.text);
	const body = { kind: "proxy_hosts", ids: [host.body.id], linked: {} };
	const refused = await token.post("/backups/export", { ...body, secrets: true, passphrase: PASSPHRASE });
	assert.equal(refused.status, 403, refused.text);
	assert.equal(refused.body.error.message, REFUSED);
	const open = await token.post("/backups/export", { ...body, secrets: false });
	assert.equal(open.status, 200, open.text);
	const session = await admin.post("/backups/export", { ...body, secrets: true, passphrase: PASSPHRASE });
	assert.equal(session.status, 200, session.text);
});
