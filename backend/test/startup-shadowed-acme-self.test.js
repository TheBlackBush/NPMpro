import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

// Two parts of the start-up line of saved settings an environment variable hides: the instance CA saved in Settings
// against ACME_SERVER, and a lock the settings themselves cause (GoAccess turned on by its report setting, GOA exported
// by envs.sh but not set by the user), which is never listed.

const ENV_CA = "https://env-ca.example.test/dir";
const SAVED_CA = "https://saved-ca.example.test/dir";
const PREFIX = "Saved settings hidden by environment variables (they apply again when the variable is removed): ";
let api;
let shadowed;
let setStoredAcmeServer;
let invalidate;

const lineNow = async () => {
	invalidate();
	return shadowed.shadowedLine(await shadowed.shadowedEntries());
};

before(async () => {
	api = await startApi({ env: { GOA: "true", ACME_SERVER: ENV_CA, NPMPRO_USER_ENV: "PATH ACME_SERVER" } });
	shadowed = await import("../internal/shadowed-all.js");
	({ setStoredAcmeServer } = await import("../lib/acme-server.js"));
	({ invalidate } = await import("../lib/runtime-config.js"));
});
after(() => api?.stop());

it("a lock the settings cause is not listed", async () => {
	await api.db("setting").where({ id: "logs" }).delete();
	await api.db("setting").insert({
		id: "logs",
		name: "logs",
		description: "logs",
		value: "logs",
		meta: JSON.stringify({ write_log_files: false }),
	});
	setStoredAcmeServer(null);
	const logs = await (await import("../lib/runtime-config.js")).getRuntimeConfig("logs");
	assert.equal(logs.locked_reason.write_log_files, "goaccess-setting");
	assert.equal(logs.values.write_log_files, true);
	assert.equal(await lineNow(), null);
});

it("a saved CA that differs from ACME_SERVER is listed, by name only", async () => {
	setStoredAcmeServer(SAVED_CA);
	assert.equal(await lineNow(), `${PREFIX}ACME_SERVER (acme.server)`);
});

it("a saved CA equal to ACME_SERVER is not listed", async () => {
	setStoredAcmeServer(ENV_CA);
	assert.equal(await lineNow(), null);
});
