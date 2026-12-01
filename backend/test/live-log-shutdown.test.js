import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

// the modules behind the internal layer read the JWT keys at import: give them a temporary root
const root = await mkdtemp(path.join(tmpdir(), "live-log-shutdown-"));
await mkdir(path.join(root, "data", "npmpro"), { recursive: true });
process.env.NPMPRO_TEST_ROOT = root;
const { resetLiveLog, sharedHub } = await import("../internal/live-log.js");
const { stopMonitoringServices } = await import("../internal/monitoring-services.js");

const settle = async () => {
	for (let i = 0; i < 10; i++) {
		await new Promise((resolve) => setImmediate(resolve));
	}
};

const fakeRes = () => {
	const res = new EventEmitter();
	res.chunks = [];
	res.destroyed = false;
	res.ended = false;
	res.writeHead = () => {};
	res.write = (chunk) => {
		res.chunks.push(chunk);
		return true;
	};
	res.end = () => {
		res.ended = true;
	};
	return res;
};

const open = (res) =>
	sharedHub().open({
		res,
		userId: 1,
		source: "error",
		filter: () => true,
		transform: (raw) => ({ raw }),
		history: null,
		recheck: () => Promise.resolve({ ok: true }),
	});

describe("stopping the backend", () => {
	it("closes an open live log stream with shutdown and reconnect, and leaves no timer", async () => {
		const res = fakeRes();
		open(res);
		await settle();
		assert.equal(sharedHub().count(), 1);
		await stopMonitoringServices();
		assert.equal(
			res.chunks.at(-1),
			`event: closed\ndata: ${JSON.stringify({ reason: "shutdown", reconnect: true })}\n\n`,
		);
		assert.equal(res.ended, true);
		assert.equal(sharedHub().count(), 0);
		const handles = process.getActiveResourcesInfo().filter((name) => name === "Timeout");
		assert.deepEqual(handles, []);
	});

	it("is safe when no stream was ever opened", async () => {
		resetLiveLog();
		await assert.doesNotReject(stopMonitoringServices());
	});
});

after(async () => {
	resetLiveLog();
	await rm(root, { recursive: true, force: true });
});
