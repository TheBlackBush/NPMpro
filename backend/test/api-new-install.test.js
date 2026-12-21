import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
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
	assert.deepEqual(calls, [["dinitctl", ["--system", "--no-wait", "restart", "goaccess"], { timeout: 5000 }]]);
	assert.deepEqual(warnings, []);
	await restartGoaccess({ env: { GOA: "true" }, execFile: () => Promise.reject(new Error("no dinit")), log });
	assert.deepEqual(warnings, [
		"Could not restart GoAccess, it reads the new log format after the next container start: no dinit",
	]);
});

// the boot of a container: log-includes.sh writes the includes GoAccess reads at its start, then the backend starts
const LOG_INCLUDES = path.join(import.meta.dirname, "../../rootfs/usr/local/bin/log-includes.sh");
const boot = async () => {
	const { root, outside, read } = ctx.api;
	execFileSync("sh", [
		LOG_INCLUDES,
		path.join(root, "data/npmpro/nginx"),
		path.join(root, "data/npmpro/crowdsec.conf"),
	]);
	const atBoot = await read("data/npmpro/nginx/access-log.conf");
	await outside.clearCalls();
	const { prepareApp } = await import("../startup.js");
	await prepareApp({ background: false });
	return {
		atBoot,
		afterStart: await read("data/npmpro/nginx/access-log.conf"),
		restarts: (await outside.calls()).filter((line) => line.startsWith("dinitctl ")),
	};
};

it("a start that changes the format of the access log restarts GoAccess once, the next start does not", async () => {
	const off = "access_log off;\n";
	const classic = "access_log /data/nginx/logs/access.log alog;\n";
	const json = "access_log /data/nginx/logs/access.log ajson;\n";
	assert.equal((await ctx.admin.put("/settings/runtime/logs", { log_format: "json" })).status, 200);
	assert.deepEqual(await boot(), { atBoot: off, afterStart: off, restarts: [] });
	try {
		// GoAccess turned on later: the includes name no format yet, so the boot script falls back to classic
		process.env.GOA = "true";
		process.env.LOGROTATE = "true";
		assert.deepEqual(await boot(), {
			atBoot: classic,
			afterStart: json,
			restarts: ["dinitctl --system --no-wait restart goaccess"],
		});
		assert.deepEqual(await boot(), { atBoot: json, afterStart: json, restarts: [] });
	} finally {
		delete process.env.GOA;
		delete process.env.LOGROTATE;
	}
});
