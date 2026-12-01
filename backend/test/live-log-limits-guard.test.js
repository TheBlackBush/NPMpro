import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, it } from "node:test";

// NPMPRO_TEST_LOG_LIMITS (hub limits for the tests) counts only together with the tests' temporary root, which the
// image never sets.

const root = await mkdtemp(path.join(tmpdir(), "live-log-guard-"));
await mkdir(path.join(root, "data", "npmpro"), { recursive: true });
process.env.NPMPRO_TEST_ROOT = root;
const { resetLiveLog, sharedHub } = await import("../internal/live-log.js");
after(async () => {
	resetLiveLog();
	await rm(root, { recursive: true, force: true });
});

const fakeRes = () => {
	const res = new EventEmitter();
	res.chunks = [];
	res.destroyed = false;
	res.writeHead = () => {};
	res.write = (chunk) => {
		res.chunks.push(chunk);
		return true;
	};
	res.end = () => {};
	return res;
};
const secondIsRefused = () => {
	const hub = sharedHub();
	const spec = (res) => ({
		res,
		userId: 1,
		source: "access",
		filter: () => true,
		transform: (raw) => ({ raw }),
		history: null,
		recheck: async () => ({ ok: true }),
	});
	const first = fakeRes();
	const second = fakeRes();
	hub.open(spec(first));
	hub.open(spec(second));
	return second.chunks.join("").includes("limit-user");
};

it("applies the limits with the test root", () => {
	process.env.NPMPRO_TEST_LOG_LIMITS = JSON.stringify({ perUser: 1 });
	resetLiveLog();
	assert.equal(secondIsRefused(), true);
});

it("ignores the limits without the test root", () => {
	resetLiveLog();
	delete process.env.NPMPRO_TEST_ROOT;
	try {
		assert.equal(secondIsRefused(), false);
	} finally {
		process.env.NPMPRO_TEST_ROOT = root;
	}
});
