import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, it, mock } from "node:test";

// The sweep is a module-level timer: startup runs it once per start, a retry must not add a second one

let root;
let sweep;
let internalApiToken;

before(async () => {
	root = await mkdtemp(path.join(os.tmpdir(), "npmpro-sweep-"));
	await mkdir(path.join(root, "data/npmpro"), { recursive: true });
	process.env.NPMPRO_TEST_ROOT = root;
	sweep = await import("../internal/api-token.js");
	internalApiToken = sweep.default;
});

afterEach(() => {
	mock.restoreAll();
	sweep.testResetExpirySweep();
});

after(async () => {
	delete process.env.NPMPRO_TEST_ROOT;
	await rm(root, { recursive: true, force: true });
});

it("registers the expiry sweep interval once however often the start runs", () => {
	mock.method(internalApiToken, "auditExpired", async () => 0);
	const setIntervalSpy = mock.method(globalThis, "setInterval", () => ({ unref() {} }));
	sweep.startExpirySweep();
	sweep.startExpirySweep();
	assert.equal(setIntervalSpy.mock.callCount(), 1);
});
