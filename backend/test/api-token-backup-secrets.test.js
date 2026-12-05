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

// a schedule passphrase the token chooses would open every file the schedule writes
const SCHEDULES = "/backups/schedules";
let scheduleCount = 0;
const schedule = (overrides = {}) => {
	scheduleCount += 1;
	return {
		name: `Token schedule ${scheduleCount}`,
		frequency: "daily",
		time: "03:00",
		types: ["proxy_hosts"],
		protection: "none",
		keep: 3,
		...overrides,
	};
};
const rows = async () => await api.db("npmpro_backup_schedule").select();

it("refuses a token that creates a schedule with a passphrase, and stores no row", async () => {
	const count = (await rows()).length;
	const done = await token.post(SCHEDULES, schedule({ protection: "passphrase", passphrase: PASSPHRASE }));
	assert.equal(done.status, 403, done.text);
	assert.equal(done.body.error.message, REFUSED);
	assert.equal((await rows()).length, count);
});

it("lets a token create a schedule without a passphrase, and a session one with", async () => {
	const open = await token.post(SCHEDULES, schedule());
	assert.equal(open.status, 200, open.text);
	const session = await admin.post(SCHEDULES, schedule({ protection: "passphrase", passphrase: PASSPHRASE }));
	assert.equal(session.status, 200, session.text);
});

it("refuses a token that adds a passphrase to a schedule, and leaves the row", async () => {
	const made = await admin.post(SCHEDULES, schedule());
	const prior = (await rows()).find((row) => row.id === made.body.id);
	const done = await token.put(`${SCHEDULES}/${made.body.id}`, { protection: "passphrase", passphrase: PASSPHRASE });
	assert.equal(done.status, 403, done.text);
	assert.deepEqual(
		(await rows()).find((row) => row.id === made.body.id),
		prior,
	);
});

it("lets a token edit another field of a passphrase schedule, keeping the stored passphrase", async () => {
	const made = await admin.post(SCHEDULES, schedule({ protection: "passphrase", passphrase: PASSPHRASE }));
	const prior = (await rows()).find((row) => row.id === made.body.id);
	const done = await token.put(`${SCHEDULES}/${made.body.id}`, { keep: 5 });
	assert.equal(done.status, 200, done.text);
	const changed = (await rows()).find((row) => row.id === made.body.id);
	assert.equal(changed.keep, 5);
	assert.equal(changed.passphrase, prior.passphrase);
});
