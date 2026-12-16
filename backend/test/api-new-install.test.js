import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";
import { newInstallTests } from "./support/new-install.js";

// The first administrator comes from the environment: the install is new all the same.
const ctx = {};
let restartGoaccess;

before(async () => {
	ctx.api = await startApi({
		env: { INITIAL_ADMIN_EMAIL: "first@example.com", INITIAL_ADMIN_PASSWORD: "correct-horse-battery-9" },
	});
	await ctx.api.db("user").update({ npmpro_token_valid_after: 0 });
	ctx.admin = ctx.api.client();
	const login = await ctx.admin.post("/tokens", {
		identity: "first@example.com",
		secret: "correct-horse-battery-9",
	});
	if (login.status !== 200) throw new Error(`login: ${login.status} ${login.text}`);
	({ restartGoaccess } = await import("../internal/new-install.js"));
});
after(() => ctx.api?.stop());

newInstallTests(ctx);

it("restarts GoAccess through dinit only when it runs, and a failure is one warning", async () => {
	const calls = [];
	const warnings = [];
	const log = { warn: (line) => warnings.push(line) };
	const execFile = (...args) => {
		calls.push(args);
		return Promise.resolve();
	};
	await restartGoaccess({ env: { GOA: "false" }, execFile, log });
	assert.deepEqual(calls, []);
	await restartGoaccess({ env: { GOA: "true" }, execFile, log });
	assert.deepEqual(calls, [["dinitctl", ["--system", "--no-wait", "restart", "goaccess"]]]);
	assert.deepEqual(warnings, []);
	await restartGoaccess({ env: { GOA: "true" }, execFile: () => Promise.reject(new Error("no dinit")), log });
	assert.deepEqual(warnings, [
		"Could not restart GoAccess, it reads the JSON log after the next container start: no dinit",
	]);
});
