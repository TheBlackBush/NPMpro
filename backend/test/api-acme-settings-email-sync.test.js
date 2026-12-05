import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, beforeEach, it } from "node:test";
import { adminToken } from "./support/admin-token.js";
import { startApi } from "./support/api.js";
import { acmeDirectory, certbotSucceeds, makeCertificate, normalizedCalls } from "./support/certbot.js";

// ACME_EMAIL set: the card tells when the instance account still has its previous email (email_sync), what a failed
// start update left on the row is shown without any email address, and a removed ACME_EMAIL changes nothing

const CA = "https://ca.lan/dir";
const SETTINGS = "/settings/acme";
const ENV_EMAIL = "env@example.com";
const OLD_EMAIL = "old@example.com";
let api;
let admin;
let model;
let syncEnvEmail;

const updateCalls = async () => (await normalizedCalls(api)).filter((line) => line.includes("update_account"));

before(async () => {
	api = await startApi({ env: { ACME_SERVER: CA, ACME_EMAIL: ENV_EMAIL, NPMPRO_TEST_OUTBOUND: "mock" } });
	await certbotSucceeds(api, await makeCertificate(api.root, "a.example.com"));
	api.outside.dns.set("ca.lan", "192.168.1.10");
	acmeDirectory(api, CA);
	admin = await api.admin();
	model = (await import("../models/acme_account.js")).default;
	({ syncEnvEmail } = await import("../internal/acme-account.js"));
	const res = await admin.post(`${SETTINGS}/register`, {});
	assert.equal(res.status, 200, res.text);
});
beforeEach(async () => {
	await rm(path.join(api.root, "fake/update_account.fail"), { force: true });
	process.env.ACME_EMAIL = ENV_EMAIL;
});
after(() => {
	process.env.ACME_EMAIL = ENV_EMAIL;
	return api.stop();
});

it("has no email_sync value while the account has the ACME_EMAIL address", async () => {
	await model.query().where("server", CA).patch({ email: ENV_EMAIL, error: null });
	const res = await admin.get(SETTINGS);
	assert.equal(res.status, 200, res.text);
	assert.equal(res.body.email_sync, null);
});

it("reports a pending sync with the CA's refusal, without any email address in it", async () => {
	await model.query().where("server", CA).patch({ email: OLD_EMAIL, error: null });
	await writeFile(
		path.join(api.root, "fake/update_account.fail"),
		`The CA refused the contact ${OLD_EMAIL} and ${ENV_EMAIL.toUpperCase()} (mailto:${ENV_EMAIL})`,
	);
	await syncEnvEmail({ retries: 0, delayMs: 0 });
	const stored = await model.query().where("server", CA).first();
	assert.equal(stored.email, OLD_EMAIL);
	assert.ok(stored.error);
	const res = await admin.get(SETTINGS);
	assert.equal(res.body.email_sync.pending, true);
	const { error } = res.body.email_sync;
	assert.match(error, /refused/u);
	assert.match(error, /\[email\]/u);
	assert.ok(!error.toLowerCase().includes(OLD_EMAIL), error);
	assert.ok(!error.toLowerCase().includes(ENV_EMAIL), error);
});

it("reports pending with a null error before the first try, and null after a success", async () => {
	await model.query().where("server", CA).patch({ email: OLD_EMAIL, error: null });
	assert.deepEqual((await admin.get(SETTINGS)).body.email_sync, { pending: true, error: null });
	await syncEnvEmail({ retries: 0, delayMs: 0 });
	assert.equal((await model.query().where("server", CA).first()).email, ENV_EMAIL);
	assert.equal((await admin.get(SETTINGS)).body.email_sync, null);
});

it("keeps email_sync for an API token and its token_hidden list", async () => {
	await model.query().where("server", CA).patch({ email: OLD_EMAIL, error: null });
	const token = await adminToken(api);
	const res = await token.get(SETTINGS);
	assert.equal(res.status, 200, res.text);
	assert.deepEqual(res.body.email_sync, { pending: true, error: null });
	assert.deepEqual(res.body.token_hidden, ["account.email", "accounts[].email", "email"]);
});

it("a removed ACME_EMAIL sends nothing: the row keeps its email and the field is unlocked", async () => {
	await model.query().where("server", CA).patch({ email: OLD_EMAIL, error: null });
	await api.outside.clearCalls();
	delete process.env.ACME_EMAIL;
	await syncEnvEmail({ retries: 0, delayMs: 0 });
	assert.deepEqual(await updateCalls(), []);
	assert.deepEqual(await normalizedCalls(api), []);
	const res = await admin.get(SETTINGS);
	assert.equal(res.body.email, OLD_EMAIL);
	assert.ok(!res.body.locked.includes("email"));
	assert.equal(res.body.email_sync, null);
	assert.equal((await model.query().where("server", CA).first()).email, OLD_EMAIL);
});
