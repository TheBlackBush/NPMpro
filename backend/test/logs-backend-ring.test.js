import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createBackendRing } from "../lib/logs/backend-ring.js";
import { global as globalLog, oidc, remoteVersion } from "../logger.js";

const fakeTimers = () => {
	const pending = [];
	return {
		pending,
		setTimeout: (fn, ms) => {
			const handle = { fn, ms, unref: mock.fn(), cleared: false };
			pending.push(handle);
			return handle;
		},
		clearTimeout: (handle) => {
			handle.cleared = true;
		},
		fire() {
			for (const handle of pending.splice(0)) {
				if (!handle.cleared) {
					handle.fn();
				}
			}
		},
	};
};

const STACK_LINE = /info x \{ a: 1 \} Error: boom/u;
const AT = /at /u;
const OIDC_LINE = / \[OIDC\] error client_secret=\[hidden\]$/u;
const ABC = /abc/u;

const at = new Date("2026-12-02T10:00:00.000Z");

describe("createBackendRing", () => {
	it("stores scrubbed lines as time, scope, type and message", () => {
		const backend = createBackendRing({ size: 10, timers: fakeTimers() });
		backend.push({ time: at, scope: "OIDC", type: "error", args: ["client_secret=abc"] });
		const [entry] = backend.ring().last(1);
		assert.ok(entry.raw.endsWith(" [OIDC] error client_secret=[hidden]"), entry.raw);
	});

	it("writes the time in the container's time zone with its offset, like the nginx logs", () => {
		const before = process.env.TZ;
		const timeIn = (zone, time) => {
			process.env.TZ = zone;
			const backend = createBackendRing({ size: 10, timers: fakeTimers() });
			return backend.push({ time, scope: "Global", type: "info", args: ["x"] }).raw.split(" ")[0];
		};
		const summer = new Date("2026-07-02T10:00:00.000Z");
		try {
			assert.equal(timeIn("UTC", at), "2026-12-02T10:00:00.000Z");
			assert.equal(timeIn("Asia/Jerusalem", at), "2026-12-02T12:00:00.000+02:00");
			assert.equal(timeIn("Asia/Jerusalem", summer), "2026-07-02T13:00:00.000+03:00");
			assert.equal(timeIn("America/St_Johns", at), "2026-12-02T06:30:00.000-03:30");
		} finally {
			if (before === undefined) delete process.env.TZ;
			else process.env.TZ = before;
		}
	});

	it("formats arguments like console.log and keeps an error stack", () => {
		const backend = createBackendRing({ size: 10, timers: fakeTimers() });
		const err = new Error("boom");
		backend.push({ time: at, scope: "Global", type: "info", args: ["x", { a: 1 }, err] });
		const [entry] = backend.ring().last(1);
		assert.match(entry.raw, STACK_LINE);
		assert.match(entry.raw, AT);
	});

	it("hides a Map value", () => {
		const backend = createBackendRing({ size: 10, timers: fakeTimers() });
		backend.push({ time: at, scope: "Global", type: "info", args: [new Map([["password", "m1"]])] });
		const [entry] = backend.ring().last(1);
		assert.ok(!entry.raw.includes("m1"), entry.raw);
		assert.ok(entry.raw.endsWith("'password' => '[hidden]' }"), entry.raw);
	});

	it("hides an array, an object and a continued string value of a secret key", () => {
		const backend = createBackendRing({ size: 10, timers: fakeTimers() });
		const rows = [
			[{ client_secret: ["S1a", "S1b"] }, ["S1a", "S1b"]],
			[{ password: { value: "S2", nested: { deep: ["S3"] } }, user: "kept" }, ["S2", "S3"]],
			[{ credentials: `${"dns_other_api_key = S4\n".repeat(6)}`, after: "kept" }, ["S4"]],
			[["x", { token: "Q7\n".repeat(30) }], ["Q7"]],
		];
		for (const [value, secrets] of rows) {
			backend.push({ time: at, scope: "Global", type: "info", args: ["got", value] });
			const [entry] = backend.ring().last(1);
			for (const secret of secrets) {
				assert.ok(!entry.raw.includes(secret), entry.raw);
			}
			assert.ok(entry.raw.includes("[hidden]"), entry.raw);
		}
		backend.push({ time: at, scope: "Global", type: "info", args: [{ password: ["S5"], user: "kept" }] });
		assert.ok(backend.ring().last(1)[0].raw.endsWith("{ password: [hidden], user: 'kept' }"));
	});

	it("hides the rest of a credentials line in a multi-line message", () => {
		const backend = createBackendRing({ size: 10, timers: fakeTimers() });
		const err = new Error("Command failed\ndns_he_pass = my HE password\nnext");
		backend.push({ time: at, scope: "SSL", type: "error", args: [err.message] });
		const [entry] = backend.ring().last(1);
		assert.ok(!entry.raw.includes("HE password"), entry.raw);
		assert.ok(entry.raw.includes("next"), entry.raw);
	});

	it("cuts a long message", () => {
		const backend = createBackendRing({ size: 10, timers: fakeTimers() });
		backend.push({ time: at, scope: "Global", type: "info", args: ["a".repeat(20000)] });
		const [entry] = backend.ring().last(1);
		assert.ok(entry.raw.length < 16384 + 100);
		assert.ok(entry.raw.endsWith("[cut]"));
	});

	it("keeps 2000 of 2100 lines by default", () => {
		const backend = createBackendRing({ size: 2000, timers: fakeTimers() });
		for (let i = 0; i < 2100; i++) {
			backend.push({ time: at, scope: "Global", type: "info", args: [`n${i}`] });
		}
		const kept = backend.ring().last(5000);
		assert.equal(kept.length, 2000);
		assert.ok(kept[0].raw.endsWith("n100"));
	});

	it("batches lines per tick for the listeners and unref's the timer", () => {
		const timers = fakeTimers();
		const backend = createBackendRing({ size: 10, timers });
		const events = [];
		backend.subscribe((event) => events.push(event));
		backend.push({ time: at, scope: "A", type: "info", args: ["one"] });
		backend.push({ time: at, scope: "A", type: "info", args: ["two"] });
		assert.equal(events.length, 0);
		assert.equal(timers.pending.length, 1);
		assert.equal(timers.pending[0].ms, 500);
		assert.equal(timers.pending[0].unref.mock.callCount(), 1);
		timers.fire();
		assert.equal(events.length, 1);
		assert.equal(events[0].type, "lines");
		assert.deepEqual(
			events[0].entries.map((e) => e.raw.slice(-3)),
			["one", "two"],
		);
		assert.deepEqual(
			Object.keys(events[0].entries[0]).toSorted((a, b) => a.localeCompare(b)),
			["id", "raw", "seq"],
		);
		backend.push({ time: at, scope: "A", type: "info", args: ["three"] });
		timers.fire();
		assert.equal(events.length, 2);
	});

	it("starts no timer without a listener and stops delivering after unsubscribe", () => {
		const timers = fakeTimers();
		const backend = createBackendRing({ size: 10, timers });
		backend.push({ time: at, scope: "A", type: "info", args: ["x"] });
		assert.equal(timers.pending.length, 0);
		const events = [];
		const off = backend.subscribe((event) => events.push(event));
		backend.push({ time: at, scope: "A", type: "info", args: ["y"] });
		off();
		timers.fire();
		assert.equal(events.length, 0);
	});

	it("a throwing listener does not stop the others or the push", () => {
		const timers = fakeTimers();
		const backend = createBackendRing({ size: 10, timers });
		const events = [];
		backend.subscribe(() => {
			throw new Error("bad listener");
		});
		backend.subscribe((event) => events.push(event));
		backend.push({ time: at, scope: "A", type: "info", args: ["x"] });
		timers.fire();
		assert.equal(events.length, 1);
		backend.push({ time: at, scope: "A", type: "info", args: ["y"] });
		timers.fire();
		assert.equal(events.length, 2);
	});
});

describe("logger tap", () => {
	let spy;
	beforeEach(() => {
		spy = mock.method(console, "log", () => {});
	});
	afterEach(() => {
		spy.mock.restore();
	});

	it("keeps the console output as it was", () => {
		globalLog.info("x", { a: 1 });
		assert.deepEqual(spy.mock.calls[0].arguments, ["[Global        ] › info     ", "x", { a: 1 }]);
		remoteVersion.warn("w");
		assert.equal(spy.mock.calls[1].arguments[0], "[Remote Version] › warn     ");
	});

	it("feeds the backend ring scrubbed, with the scope trimmed", async () => {
		const { backendRing } = await import("../lib/logs/backend-ring.js");
		oidc.error("client_secret=abc");
		const last = backendRing.ring().last(1)[0];
		assert.match(last.raw, OIDC_LINE);
		assert.doesNotMatch(last.raw, ABC);
	});

	it("keeps logging when the ring throws", async () => {
		const { backendRing } = await import("../lib/logs/backend-ring.js");
		const broken = mock.method(backendRing, "push", () => {
			throw new Error("ring down");
		});
		try {
			globalLog.info("still here");
			assert.equal(spy.mock.calls.length, 1);
		} finally {
			broken.mock.restore();
		}
	});
});
