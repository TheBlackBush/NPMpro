import assert from "node:assert/strict";
import { appendFile, stat as fsStat, mkdtemp, rename, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { createTailerPool } from "../lib/logs/tailer.js";
import { createLogReader } from "../lib/traffic/log-reader.js";

const ESC = "\u001b";
const NOPE = /nope/u;
let dir;
let n = 0;
let pool;

/** Timers by hand: intervals run only when the test calls `tick()`, timeouts only through `advance(ms)`. */
const fakeTimers = () => {
	let now = 0;
	let id = 0;
	const intervals = new Map();
	const timeouts = new Map();
	return {
		intervals,
		timeouts,
		setInterval: (fn, ms) => {
			id += 1;
			intervals.set(id, { fn, ms });
			return id;
		},
		clearInterval: (h) => intervals.delete(h),
		setTimeout: (fn, ms) => {
			id += 1;
			timeouts.set(id, { fn, at: now + ms });
			return id;
		},
		clearTimeout: (h) => timeouts.delete(h),
		tick: async () => {
			for (const { fn } of [...intervals.values()]) {
				await fn();
			}
		},
		advance: (ms) => {
			now += ms;
			for (const [h, t] of [...timeouts]) {
				if (t.at <= now) {
					timeouts.delete(h);
					t.fn();
				}
			}
		},
	};
};

const setup = (content, options = {}) => {
	const timers = fakeTimers();
	const file = path.join(dir, `f${n++}.log`);
	const made = [];
	const createReader = (args) => {
		made.push(args);
		return createLogReader(args);
	};
	const ready = content === undefined ? Promise.resolve() : writeFile(file, content);
	pool = createTailerPool({ files: { access: file }, timers, createReader, ...options });
	const events = [];
	return { file, timers, made, events, ready, listener: (e) => events.push(e) };
};

const linesOf = (events) => events.filter((e) => e.type === "lines").flatMap((e) => e.entries.map((x) => x.raw));
const states = (events) => events.filter((e) => e.type === "state").map((e) => e.state);

describe("createTailerPool", () => {
	before(async () => {
		dir = await mkdtemp(path.join(tmpdir(), "tailer-"));
	});
	afterEach(() => {
		pool?.stopAll();
		pool = null;
	});
	after(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	it("starts at the end of the file and sends appended lines in one event", async () => {
		const t = setup("old 1\nold 2\n");
		await t.ready;
		await pool.subscribe("access", t.listener);
		await t.timers.tick();
		assert.deepEqual(linesOf(t.events), []);
		await appendFile(t.file, "a\nb\nc\n");
		await t.timers.tick();
		const batches = t.events.filter((e) => e.type === "lines");
		assert.equal(batches.length, 1);
		assert.deepEqual(
			batches[0].entries.map((e) => e.raw),
			["a", "b", "c"],
		);
		assert.deepEqual(
			pool
				.ring("access")
				.last(10)
				.map((e) => e.raw),
			["a", "b", "c"],
		);
		assert.equal(pool.state("access"), "live");
		assert.equal(t.timers.intervals.size, 1);
		assert.equal([...t.timers.intervals.values()][0].ms, 500);
	});

	it("currentOffset gives the position after the last completed poll, null without a reader", async () => {
		const t = setup("old 1\nold 2\n");
		await t.ready;
		assert.equal(pool.currentOffset("access"), null);
		await pool.subscribe("access", t.listener);
		const st = await fsStat(t.file);
		assert.deepEqual(pool.currentOffset("access"), { inode: Number(st.ino), offset: 12 });
		await appendFile(t.file, "more\n");
		assert.deepEqual(pool.currentOffset("access"), { inode: Number(st.ino), offset: 12 });
		await t.timers.tick();
		assert.deepEqual(pool.currentOffset("access"), { inode: Number(st.ino), offset: 17 });
	});

	it("currentOffset is null for a missing file and follows the reader once it appears", async () => {
		const t = setup();
		await pool.subscribe("access", t.listener);
		assert.equal(pool.currentOffset("access"), null);
		await writeFile(t.file, "x\n");
		await t.timers.tick();
		const st = await fsStat(t.file);
		assert.deepEqual(pool.currentOffset("access"), { inode: Number(st.ino), offset: 2 });
	});

	it("holds a partial last line until its newline arrives", async () => {
		const t = setup("");
		await t.ready;
		await pool.subscribe("access", t.listener);
		await t.timers.tick();
		await appendFile(t.file, "one\ntw");
		await t.timers.tick();
		assert.deepEqual(linesOf(t.events), ["one"]);
		await appendFile(t.file, "o\n");
		await t.timers.tick();
		assert.deepEqual(linesOf(t.events), ["one", "two"]);
	});

	it("cleans lines before they enter the ring", async () => {
		const t = setup("");
		await t.ready;
		await pool.subscribe("access", t.listener);
		await t.timers.tick();
		await appendFile(t.file, `a${ESC}[31mred${ESC}[0m\n`);
		await t.timers.tick();
		assert.deepEqual(linesOf(t.events), ["ared"]);
	});

	it("reports rotated and reads the new lines after copytruncate", async () => {
		const t = setup("");
		await t.ready;
		await pool.subscribe("access", t.listener);
		await t.timers.tick();
		await appendFile(t.file, "before 1\nbefore 2\nbefore 3\n");
		await t.timers.tick();
		await truncate(t.file, 0);
		await appendFile(t.file, "after\n");
		await t.timers.tick();
		assert.deepEqual(linesOf(t.events), ["before 1", "before 2", "before 3", "after"]);
		assert.deepEqual(states(t.events), ["live", "rotated"]);
		const kinds = t.events.map((e) => e.type);
		assert.ok(kinds.lastIndexOf("state") < kinds.lastIndexOf("lines"));
		await t.timers.tick();
		assert.equal(pool.state("access"), "live");
		assert.deepEqual(states(t.events), ["live", "rotated", "live"]);
	});

	it("reports rotated when the file is truncated between its stat and the read", async () => {
		// the pool's own stat still sees the old file: only the reader notices the truncation
		let stale = null;
		const t = setup("", {
			stat: async (file) => {
				const st = await fsStat(file);
				return stale ?? st;
			},
		});
		await t.ready;
		await pool.subscribe("access", t.listener);
		await t.timers.tick();
		await appendFile(t.file, "before 1\nbefore 2\n");
		await t.timers.tick();
		stale = await fsStat(t.file);
		await truncate(t.file, 0);
		await appendFile(t.file, "after\n");
		await t.timers.tick();
		assert.deepEqual(linesOf(t.events), ["before 1", "before 2", "after"]);
		assert.deepEqual(states(t.events), ["live", "rotated"]);
	});

	it("reports rotated and reads the new file after a rename and create", async () => {
		const t = setup("");
		await t.ready;
		await pool.subscribe("access", t.listener);
		await t.timers.tick();
		await appendFile(t.file, "x\n");
		await t.timers.tick();
		await rename(t.file, `${t.file}.1`);
		await writeFile(t.file, "fresh 1\nfresh 2\nfresh 3\nfresh 4\n");
		await t.timers.tick();
		assert.deepEqual(linesOf(t.events), ["x", "fresh 1", "fresh 2", "fresh 3", "fresh 4"]);
		assert.ok(states(t.events).includes("rotated"));
	});

	it("waits for a missing file and picks it up when it appears", async () => {
		const t = setup(undefined);
		await pool.subscribe("access", t.listener);
		await t.timers.tick();
		assert.equal(pool.state("access"), "waiting");
		assert.deepEqual(states(t.events), ["waiting"]);
		await t.timers.tick();
		assert.deepEqual(states(t.events), ["waiting"]);
		await writeFile(t.file, "first\nsecond\n");
		await t.timers.tick();
		assert.deepEqual(states(t.events), ["waiting", "live"]);
		assert.deepEqual(linesOf(t.events), ["first", "second"]);
	});

	it("goes back to waiting when the file disappears and reads it from the start when it returns", async () => {
		const t = setup("");
		await t.ready;
		await pool.subscribe("access", t.listener);
		await t.timers.tick();
		await appendFile(t.file, "one\n");
		await t.timers.tick();
		await rm(t.file);
		await t.timers.tick();
		assert.equal(pool.state("access"), "waiting");
		await writeFile(t.file, "back 1\nback 2\n");
		await t.timers.tick();
		assert.equal(pool.state("access"), "live");
		assert.deepEqual(linesOf(t.events), ["one", "back 1", "back 2"]);
	});

	it("reads at most maxChunk per tick and goes on in the next tick, not in a loop", async () => {
		const t = setup("", { maxChunk: 100 });
		await t.ready;
		await pool.subscribe("access", t.listener);
		await t.timers.tick();
		const rows = Array.from({ length: 30 }, (_, i) => `row ${String(i).padStart(2, "0")}`);
		await appendFile(t.file, `${rows.join("\n")}\n`);
		await t.timers.tick();
		const first = linesOf(t.events).length;
		assert.ok(first > 0 && first < 30);
		await t.timers.tick();
		assert.ok(linesOf(t.events).length > first);
		for (let i = 0; i < 10; i++) {
			await t.timers.tick();
		}
		assert.deepEqual(linesOf(t.events), rows);
		assert.equal(t.events.filter((e) => e.type === "lines").length > 2, true);
	});

	it("shares one reader and one timer between subscribers", async () => {
		const t = setup("");
		await t.ready;
		const other = [];
		await pool.subscribe("access", t.listener);
		await pool.subscribe("access", (e) => other.push(e));
		await t.timers.tick();
		await appendFile(t.file, "shared\n");
		await t.timers.tick();
		assert.equal(t.made.length, 1);
		assert.equal(t.timers.intervals.size, 1);
		assert.deepEqual(linesOf(t.events), ["shared"]);
		assert.deepEqual(linesOf(other), ["shared"]);
	});

	it("stops notifying a listener that unsubscribed, and survives a throwing listener", async () => {
		const t = setup("");
		await t.ready;
		const logged = [];
		pool.stopAll();
		pool = createTailerPool({
			files: { access: t.file },
			timers: t.timers,
			log: { warn: (m) => logged.push(m) },
		});
		const off = await pool.subscribe("access", t.listener);
		await pool.subscribe("access", () => {
			throw new Error("listener broke");
		});
		await t.timers.tick();
		off();
		await appendFile(t.file, "x\n");
		await t.timers.tick();
		assert.deepEqual(linesOf(t.events), []);
		assert.equal(pool.ring("access").last(5).length, 1);
		assert.ok(logged.length > 0);
	});

	it("keeps the ring through the linger and a returning subscriber cancels the stop", async () => {
		const t = setup("");
		await t.ready;
		const off = await pool.subscribe("access", t.listener);
		await t.timers.tick();
		await appendFile(t.file, "kept\n");
		await t.timers.tick();
		const epoch = pool.ring("access").epoch;
		off();
		t.timers.advance(29999);
		assert.equal(t.timers.intervals.size, 1);
		await pool.subscribe("access", t.listener);
		t.timers.advance(10);
		assert.equal(t.timers.intervals.size, 1);
		assert.equal(pool.ring("access").epoch, epoch);
		assert.equal(t.made.length, 1);
		await appendFile(t.file, "still\n");
		await t.timers.tick();
		assert.deepEqual(linesOf(t.events), ["kept", "still"]);
	});

	it("releases the timer and the reader after the linger and starts a new epoch next time", async () => {
		const t = setup("");
		await t.ready;
		const off = await pool.subscribe("access", t.listener);
		await t.timers.tick();
		const epoch = pool.ring("access").epoch;
		off();
		t.timers.advance(30000);
		assert.equal(t.timers.intervals.size, 0);
		assert.equal(t.timers.timeouts.size, 0);
		assert.equal(t.made.length, 1);
		await pool.subscribe("access", t.listener);
		assert.equal(t.made.length, 2);
		assert.notEqual(pool.ring("access").epoch, epoch);
		assert.equal(t.timers.intervals.size, 1);
	});

	it("never overlaps two ticks", async () => {
		const t = setup("");
		await t.ready;
		let active = 0;
		let peak = 0;
		const createReader = (args) => {
			const reader = createLogReader(args);
			return {
				read: async () => {
					active += 1;
					peak = Math.max(peak, active);
					await new Promise((resolve) => setImmediate(resolve));
					const result = await reader.read();
					active -= 1;
					return result;
				},
			};
		};
		pool.stopAll();
		pool = createTailerPool({ files: { access: t.file }, timers: t.timers, createReader });
		await pool.subscribe("access", t.listener);
		await t.timers.tick();
		await Promise.all([t.timers.tick(), t.timers.tick(), t.timers.tick()]);
		assert.equal(peak, 1);
	});

	it("rejects a source it has no file for", async () => {
		const t = setup("");
		await assert.rejects(pool.subscribe("nope", t.listener), NOPE);
		assert.throws(() => pool.ring("nope"), NOPE);
	});

	it("delivers a line written right after subscribe resolves", async () => {
		const t = setup("old\n");
		await t.ready;
		await pool.subscribe("access", t.listener);
		await appendFile(t.file, "right after\n");
		await t.timers.tick();
		assert.deepEqual(linesOf(t.events), ["right after"]);
	});

	it("subscribes to a missing file as waiting and reads it from the start when it appears", async () => {
		const t = setup(undefined);
		await pool.subscribe("access", t.listener);
		assert.equal(pool.state("access"), "waiting");
		await writeFile(t.file, "a\nb\n");
		await t.timers.tick();
		assert.deepEqual(linesOf(t.events), ["a", "b"]);
	});

	it("applies maxChunk to the reader created after a missing file returns", async () => {
		const t = setup(undefined, { maxChunk: 64 });
		await pool.subscribe("access", t.listener);
		await writeFile(t.file, "x\n");
		await t.timers.tick();
		assert.deepEqual(
			t.made.map((m) => m.maxChunk),
			[64],
		);
	});

	it("warns once per error streak and once when it recovers, keeping the state", async () => {
		const t = setup("");
		await t.ready;
		const logged = [];
		let failing = false;
		const stat = (p) => {
			if (failing) {
				return Promise.reject(Object.assign(new Error("denied"), { code: "EACCES" }));
			}
			return fsStat(p);
		};
		pool.stopAll();
		pool = createTailerPool({
			files: { access: t.file },
			timers: t.timers,
			stat,
			log: { warn: (m) => logged.push(m) },
		});
		await pool.subscribe("access", t.listener);
		failing = true;
		for (let i = 0; i < 4; i++) {
			await t.timers.tick();
		}
		assert.equal(logged.length, 1);
		assert.equal(pool.state("access"), "live");
		failing = false;
		await t.timers.tick();
		await t.timers.tick();
		assert.equal(logged.length, 2);
		failing = true;
		await t.timers.tick();
		assert.equal(logged.length, 3);
	});

	it("stopAll during the linger clears the pending timeout", async () => {
		const t = setup("");
		await t.ready;
		const off = await pool.subscribe("access", t.listener);
		off();
		assert.equal(t.timers.timeouts.size, 1);
		pool.stopAll();
		assert.equal(t.timers.timeouts.size, 0);
		assert.equal(t.timers.intervals.size, 0);
	});

	it("polls on real timers and stops them on stopAll", async () => {
		const file = path.join(dir, `real${n++}.log`);
		await writeFile(file, "");
		const real = createTailerPool({ files: { access: file }, pollMs: 20, lingerMs: 20 });
		const events = [];
		await real.subscribe("access", (e) => events.push(e));
		await new Promise((resolve) => setTimeout(resolve, 60));
		await appendFile(file, "live line\n");
		await new Promise((resolve) => setTimeout(resolve, 120));
		real.stopAll();
		assert.deepEqual(linesOf(events), ["live line"]);
	});
});
