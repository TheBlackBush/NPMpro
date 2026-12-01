import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import { createLogHub } from "../lib/logs/hub.js";
import { createRing, RING_SIZE } from "../lib/logs/ring.js";

const BOOM = new Error("boom");
const BOOM_TEXT = /boom/u;
const EVENT_ID = /^[0-9a-f]{8}-1$/u;
const HEADERS = {
	"Content-Type": "text/event-stream; charset=utf-8",
	"Cache-Control": "no-store",
	"X-Accel-Buffering": "no",
	Connection: "keep-alive",
};
const OPENING = ["retry: 3000\n\n", ": open\n\n"];

const settle = async () => {
	for (let i = 0; i < 10; i++) {
		await new Promise((resolve) => setImmediate(resolve));
	}
};

/** A clock by hand: timers fire only through `advance(ms)`, in time order. */
const fakeTimers = () => {
	let now = 0;
	let id = 0;
	const list = new Map();
	const add = (fn, ms, every) => {
		id += 1;
		list.set(id, { fn, at: now + ms, every, ms });
		return id;
	};
	return {
		now: () => now,
		list,
		setInterval: (fn, ms) => add(fn, ms, true),
		setTimeout: (fn, ms) => add(fn, ms, false),
		clearInterval: (h) => list.delete(h),
		clearTimeout: (h) => list.delete(h),
		advance: async (ms) => {
			const target = now + ms;
			while (true) {
				const due = [...list.entries()]
					.filter(([, timer]) => timer.at <= target)
					.sort((a, b) => a[1].at - b[1].at)[0];
				if (!due) {
					break;
				}
				const [h, t] = due;
				now = t.at;
				if (t.every) {
					t.at += t.ms;
				} else {
					list.delete(h);
				}
				t.fn();
				await settle();
			}
			now = target;
		},
	};
};

const fakeRes = () => {
	const res = new EventEmitter();
	res.chunks = [];
	res.head = null;
	res.ended = false;
	res.destroyed = false;
	res.writeResult = true;
	res.writeAfterEnd = 0;
	res.writeHead = (code, headers) => {
		res.head = { code, headers };
	};
	res.write = (chunk) => {
		if (res.ended || res.destroyed) {
			res.writeAfterEnd += 1;
		}
		res.chunks.push(chunk);
		return res.writeResult;
	};
	res.end = () => {
		res.ended = true;
	};
	res.hangUp = () => {
		res.destroyed = true;
		res.emit("close");
	};
	return res;
};

const parse = (res) =>
	res.chunks
		.join("")
		.split("\n\n")
		.filter(Boolean)
		.map((block) => {
			if (block.startsWith(":") || block.startsWith("retry:")) {
				return { comment: block };
			}
			const out = {};
			for (const line of block.split("\n")) {
				const at = line.indexOf(": ");
				const key = line.slice(0, at);
				const value = line.slice(at + 2);
				out[key] = key === "data" ? JSON.parse(value) : value;
			}
			return out;
		});
const names = (res) =>
	parse(res)
		.filter((e) => e.event)
		.map((e) => e.event);
const of = (res, event) => parse(res).filter((e) => e.event === event);

/** A pool whose subscribe can be held back and whose ring is a real one. */
const fakePool = ({ ringSize, hold = false } = {}) => {
	const ring = createRing(ringSize);
	const pool = {
		file: [],
		currentOffset: () => ({ inode: 1, offset: pool.file.length }),
		ring: () => ring,
		current: null,
		listener: null,
		subscribed: 0,
		unsubscribed: 0,
		release: null,
		state: () => pool.current,
		subscribe: (_source, listener) => {
			pool.listener = listener;
			pool.subscribed += 1;
			const unsub = () => {
				pool.unsubscribed += 1;
			};
			if (!hold) {
				return Promise.resolve(unsub);
			}
			return new Promise((resolve) => {
				pool.release = () => resolve(unsub);
			});
		},
		push: (...raws) => {
			const entries = raws.map((raw) => ring.push(raw));
			pool.file.push(...raws);
			pool.listener?.({ type: "lines", entries });
			return entries;
		},
		emitState: (state) => {
			pool.current = state;
			pool.listener({ type: "state", state });
		},
	};
	return pool;
};

const setup = ({ pool = fakePool(), limits, log = { warn: () => {} } } = {}) => {
	const timers = fakeTimers();
	const warned = [];
	const hub = createLogHub({
		pool,
		timers,
		now: timers.now,
		limits,
		log: { warn: (m) => warned.push(m) },
	});
	void log;
	const spec = (res, extra = {}) => ({
		res,
		userId: 1,
		source: "access",
		filter: () => true,
		transform: (raw) => ({ raw }),
		history: null,
		recheck: () => Promise.resolve({ ok: true }),
		...extra,
	});
	return { pool, timers, hub, spec, warned };
};

describe("createLogHub", () => {
	it("writes the headers and the opening bytes first, in order", async () => {
		const { hub, spec } = setup();
		const res = fakeRes();
		hub.open(spec(res));
		await settle();
		assert.deepEqual(res.head, { code: 200, headers: HEADERS });
		assert.deepEqual(res.chunks.slice(0, 2), OPENING);
	});

	it("sends the history lines without ids and with their fields, then live", async () => {
		const { hub, spec } = setup();
		const res = fakeRes();
		hub.open(
			spec(res, { history: () => Promise.resolve([{ raw: "h1" }, { raw: "h2", fields: { status: 200 } }]) }),
		);
		await settle();
		const events = parse(res).filter((e) => e.event);
		assert.deepEqual(
			events.map((e) => e.event),
			["line", "line", "live"],
		);
		assert.deepEqual(events[0].data, { raw: "h1", history: true });
		assert.equal(events[0].id, undefined);
		assert.deepEqual(events[1].data, { raw: "h2", fields: { status: 200 }, history: true });
		assert.deepEqual(events[2].data, {});
	});

	it("subscribes before it reads the history", async () => {
		const pool = fakePool();
		const { hub, spec } = setup({ pool });
		let seenSubscribed = -1;
		hub.open(
			spec(fakeRes(), {
				history: () => {
					seenSubscribed = pool.subscribed;
					return Promise.resolve([]);
				},
			}),
		);
		await settle();
		assert.equal(seenSubscribed, 1);
	});

	it("writes a line delivered while history is pending exactly once, after live", async () => {
		const pool = fakePool();
		const { hub, spec } = setup({ pool });
		const res = fakeRes();
		let finish;
		hub.open(
			spec(res, {
				history: () =>
					new Promise((resolve) => {
						finish = resolve;
					}),
			}),
		);
		await settle();
		pool.push("fresh");
		await settle();
		assert.deepEqual(names(res), []);
		finish([{ raw: "old" }]);
		await settle();
		const events = parse(res).filter((e) => e.event);
		assert.deepEqual(
			events.map((e) => `${e.event}:${e.data.raw ?? ""}`),
			["line:old", "live:", "line:fresh"],
		);
		assert.match(events[2].id, EVENT_ID);
		assert.equal(events[2].data.history, undefined);
	});

	it("writes a line delivered while subscribe is pending exactly once", async () => {
		const pool = fakePool({ hold: true });
		const { hub, spec } = setup({ pool });
		const res = fakeRes();
		hub.open(
			spec(res, { history: (end) => Promise.resolve(pool.file.slice(0, end.offset).map((raw) => ({ raw }))) }),
		);
		await settle();
		pool.push("early");
		pool.release();
		await settle();
		pool.push("late");
		await settle();
		const lines = parse(res)
			.filter((e) => e.event)
			.map((e) => `${e.event}:${e.data.raw ?? ""}${e.data.history ? ":h" : ""}`);
		assert.equal(lines.filter((l) => l.includes("early")).length, 1);
		assert.deepEqual(lines.at(-1), "line:late");
	});

	it("gives a second viewer of a warm reader the lines through history, nothing twice", async () => {
		const pool = fakePool();
		const { hub, spec } = setup({ pool });
		const first = fakeRes();
		hub.open(spec(first));
		await settle();
		pool.push("w1", "w2");
		await settle();
		const second = fakeRes();
		let seen;
		hub.open(
			spec(second, {
				history: (end) => {
					seen = end;
					return Promise.resolve(pool.file.slice(0, end.offset).map((raw) => ({ raw })));
				},
			}),
		);
		await settle();
		pool.push("w3");
		await settle();
		assert.deepEqual(seen, { inode: 1, offset: 2 });
		assert.deepEqual(
			parse(second)
				.filter((e) => e.event)
				.map((e) => `${e.event}:${e.data.raw ?? ""}${e.data.history ? ":h" : ""}`),
			["line:w1:h", "line:w2:h", "live:", "line:w3"],
		);
	});

	it("takes the offset and the ring position in the same step", async () => {
		const pool = fakePool({ hold: true });
		const { hub, spec } = setup({ pool });
		const res = fakeRes();
		let seen;
		hub.open(
			spec(res, {
				history: (end) => {
					seen = end;
					return Promise.resolve(pool.file.slice(0, end.offset).map((raw) => ({ raw })));
				},
			}),
		);
		await settle();
		pool.push("a");
		pool.release();
		await settle();
		assert.deepEqual(seen, { inode: 1, offset: 1 });
		assert.deepEqual(
			of(res, "line").map((e) => `${e.data.raw}${e.data.history ? ":h" : ""}`),
			["a:h"],
		);
	});

	it("resumes from the ring with ids, no history and no live", async () => {
		const pool = fakePool();
		const [first] = [pool.ring().push("a"), pool.ring().push("b"), pool.ring().push("c")];
		const { hub, spec } = setup({ pool });
		const res = fakeRes();
		let asked = 0;
		hub.open(
			spec(res, {
				lastEventId: first.id,
				history: () => {
					asked += 1;
					return Promise.resolve([{ raw: "x" }]);
				},
			}),
		);
		await settle();
		pool.push("d");
		await settle();
		const lines = of(res, "line");
		assert.deepEqual(
			lines.map((e) => e.data.raw),
			["b", "c", "d"],
		);
		assert.deepEqual(
			lines.map((e) => e.id),
			["b", "c", "d"].map((_, i) => `${first.id.split("-")[0]}-${i + 2}`),
		);
		assert.equal(asked, 0);
		assert.ok(!names(res).includes("live"));
		assert.ok(!names(res).includes("gap"));
	});

	it("applies filter and transform to resumed lines", async () => {
		const pool = fakePool();
		const first = pool.ring().push("a");
		pool.ring().push("keep b");
		pool.ring().push("drop c");
		const { hub, spec } = setup({ pool });
		const res = fakeRes();
		hub.open(
			spec(res, {
				lastEventId: first.id,
				filter: (e) => e.raw.startsWith("KEEP"),
				transform: (raw) => ({ raw: raw.toUpperCase(), fields: { n: 1 } }),
			}),
		);
		await settle();
		assert.deepEqual(
			of(res, "line").map((e) => e.data),
			[{ raw: "KEEP B", fields: { n: 1 } }],
		);
	});

	for (const [title, make] of [
		["another epoch", () => "deadbeef-1"],
		["a malformed id", () => "not an id"],
		["an id from the future", (ring) => `${ring.epoch}-99`],
		["an id older than the ring", (ring) => `${ring.epoch}-1`],
	]) {
		it(`sends gap then live without history for ${title}`, async () => {
			const pool = fakePool({ ringSize: 3 });
			const ring = pool.ring();
			for (const raw of ["a", "b", "c", "d", "e", "f"]) {
				ring.push(raw);
			}
			const { hub, spec } = setup({ pool });
			const res = fakeRes();
			let asked = 0;
			hub.open(
				spec(res, {
					lastEventId: make(ring),
					history: () => {
						asked += 1;
						return Promise.resolve([{ raw: "x" }]);
					},
				}),
			);
			await settle();
			assert.deepEqual(names(res), ["gap", "live"]);
			assert.equal(asked, 0);
			pool.push("g");
			await settle();
			assert.deepEqual(
				of(res, "line").map((e) => e.data.raw),
				["g"],
			);
			assert.equal(res.ended, false);
		});
	}

	it("caps one tick at 500 lines and counts the rest into skipped", async () => {
		const { hub, spec, pool } = setup();
		const res = fakeRes();
		hub.open(spec(res));
		await settle();
		pool.push(...Array.from({ length: 600 }, (_, i) => `l${i}`));
		await settle();
		assert.equal(of(res, "line").length, 500);
		assert.equal(of(res, "line")[499].data.raw, "l499");
		assert.deepEqual(
			of(res, "skipped").map((e) => e.data),
			[{ count: 100 }],
		);
	});

	it("caps after the filter, not before", async () => {
		const { hub, spec, pool } = setup();
		const res = fakeRes();
		hub.open(spec(res, { filter: (e) => e.raw.startsWith("y") }));
		await settle();
		pool.push(...Array.from({ length: 700 }, (_, i) => `${i < 300 ? "n" : "y"}${i}`));
		await settle();
		assert.equal(of(res, "line").length, 400);
		assert.equal(of(res, "skipped").length, 0);
	});

	it("applies the filter and the transform before writing", async () => {
		const { hub, spec, pool } = setup();
		const res = fakeRes();
		hub.open(
			spec(res, {
				filter: (e) => e.raw.includes("KEPT"),
				transform: (raw) => ({ raw: raw.replace("keep", "KEPT"), fields: { x: 1 } }),
			}),
		);
		await settle();
		pool.push("drop 1", "keep 2", "drop 3");
		await settle();
		assert.deepEqual(
			of(res, "line").map((e) => e.data),
			[{ raw: "KEPT 2", fields: { x: 1 } }],
		);
	});

	it("transforms each line once and filters the transformed entry", async () => {
		const { hub, spec, pool } = setup();
		const res = fakeRes();
		let calls = 0;
		hub.open(
			spec(res, {
				filter: (e) => e.fields?.keep === true,
				transform: (raw) => {
					calls += 1;
					return { raw: raw.toUpperCase(), fields: { keep: !raw.startsWith("n") } };
				},
			}),
		);
		await settle();
		pool.push(...Array.from({ length: 700 }, (_, i) => `${i < 100 ? "n" : "y"}${i}`));
		await settle();
		assert.equal(calls, 700);
		assert.equal(of(res, "line").length, 500);
		assert.equal(of(res, "line")[0].data.raw, "Y100");
		assert.deepEqual(
			of(res, "skipped").map((e) => e.data),
			[{ count: 100 }],
		);
	});

	it("counts lines into skipped while write is blocked and writes it after drain", async () => {
		const { hub, spec, pool } = setup();
		const res = fakeRes();
		hub.open(spec(res));
		await settle();
		res.writeResult = false;
		pool.push("a");
		await settle();
		pool.push("b", "c");
		await settle();
		assert.deepEqual(
			of(res, "line").map((e) => e.data.raw),
			["a"],
		);
		assert.equal(of(res, "skipped").length, 0);
		res.writeResult = true;
		res.emit("drain");
		await settle();
		assert.deepEqual(
			of(res, "skipped").map((e) => e.data),
			[{ count: 2 }],
		);
		pool.push("d");
		await settle();
		assert.deepEqual(
			of(res, "line").map((e) => e.data.raw),
			["a", "d"],
		);
	});

	it("closes with slow when no drain arrives within 10000 ms", async () => {
		const { hub, spec, pool, timers } = setup();
		const res = fakeRes();
		hub.open(spec(res));
		await settle();
		res.writeResult = false;
		pool.push("a");
		await timers.advance(9999);
		assert.equal(res.ended, false);
		await timers.advance(1);
		assert.deepEqual(
			of(res, "closed").map((e) => e.data),
			[{ reason: "slow", reconnect: true }],
		);
		assert.equal(res.ended, true);
		assert.equal(hub.count(), 0);
	});

	it("a drain within 10000 ms keeps the stream open", async () => {
		const { hub, spec, pool, timers } = setup();
		const res = fakeRes();
		hub.open(spec(res));
		await settle();
		res.writeResult = false;
		pool.push("a");
		await timers.advance(5000);
		res.writeResult = true;
		res.emit("drain");
		await timers.advance(20000);
		assert.equal(res.ended, false);
		assert.equal(of(res, "closed").length, 0);
	});

	it("writes a heartbeat comment every 15000 ms", async () => {
		const { hub, spec, timers } = setup();
		const res = fakeRes();
		hub.open(spec(res));
		await settle();
		await timers.advance(14999);
		assert.equal(res.chunks.filter((c) => c === ": hb\n\n").length, 0);
		await timers.advance(1);
		assert.equal(res.chunks.filter((c) => c === ": hb\n\n").length, 1);
		await timers.advance(15000);
		assert.equal(res.chunks.filter((c) => c === ": hb\n\n").length, 2);
	});

	describe("recheck", () => {
		const run = async (answers) => {
			const ctx = setup();
			const res = fakeRes();
			let calls = 0;
			ctx.hub.open(
				ctx.spec(res, { recheck: () => Promise.resolve(answers[Math.min(calls++, answers.length - 1)]) }),
			);
			await settle();
			return { ...ctx, res, calls: () => calls };
		};

		it("runs every 60000 ms", async () => {
			const { timers, calls } = await run([{ ok: true }]);
			await timers.advance(59999);
			assert.equal(calls(), 0);
			await timers.advance(1);
			assert.equal(calls(), 1);
			await timers.advance(60000);
			assert.equal(calls(), 2);
		});

		it("revoked closes without reconnect", async () => {
			const { res, timers, hub } = await run([{ ok: false, reason: "revoked" }]);
			await timers.advance(60000);
			assert.deepEqual(
				of(res, "closed").map((e) => e.data),
				[{ reason: "revoked", reconnect: false }],
			);
			assert.equal(res.ended, true);
			assert.equal(hub.count(), 0);
		});

		it("session closes with reconnect", async () => {
			const { res, timers } = await run([{ ok: false, reason: "session" }]);
			await timers.advance(60000);
			assert.deepEqual(
				of(res, "closed").map((e) => e.data),
				[{ reason: "session", reconnect: true }],
			);
		});

		it("off sends state off once, a later ok sends state live", async () => {
			const { res, timers } = await run([
				{ ok: true, off: "files-off" },
				{ ok: true, off: "files-off" },
				{ ok: true },
			]);
			await timers.advance(60000);
			assert.deepEqual(
				of(res, "state").map((e) => e.data),
				[{ state: "off", reason: "files-off" }],
			);
			await timers.advance(60000);
			assert.equal(of(res, "state").length, 1);
			await timers.advance(60000);
			assert.deepEqual(
				of(res, "state").map((e) => e.data),
				[{ state: "off", reason: "files-off" }, { state: "live" }],
			);
			assert.equal(res.ended, false);
		});

		it("a recheck that rejects closes with error and reconnect true and logs", async () => {
			const ctx = setup();
			const res = fakeRes();
			ctx.hub.open(ctx.spec(res, { recheck: () => Promise.reject(BOOM) }));
			await settle();
			await ctx.timers.advance(60000);
			assert.deepEqual(
				of(res, "closed").map((e) => e.data),
				[{ reason: "error", reconnect: true }],
			);
			assert.equal(ctx.warned.length, 1);
			assert.match(ctx.warned[0], BOOM_TEXT);
		});

		it("an off answer, a queued event and a history result after the close write nothing", async () => {
			const ctx = setup();
			const res = fakeRes();
			let answer;
			ctx.hub.open(
				ctx.spec(res, {
					recheck: () =>
						new Promise((resolve) => {
							answer = resolve;
						}),
				}),
			);
			await settle();
			await ctx.timers.advance(60000);
			res.hangUp();
			const before = res.chunks.length;
			answer({ ok: true, off: "files-off" });
			await settle();
			assert.equal(res.chunks.length, before);
			assert.equal(res.writeAfterEnd, 0);
		});

		it("a second recheck does not start while one is pending", async () => {
			const ctx = setup();
			const res = fakeRes();
			let calls = 0;
			ctx.hub.open(
				ctx.spec(res, {
					recheck: () => {
						calls += 1;
						return new Promise(() => {});
					},
				}),
			);
			await settle();
			await ctx.timers.advance(180000);
			assert.equal(calls, 1);
		});

		it("clearing off while the pool is waiting shows waiting, not live", async () => {
			const ctx = setup();
			const res = fakeRes();
			const answers = [{ ok: true, off: "files-off" }, { ok: true }];
			ctx.hub.open(ctx.spec(res, { recheck: () => Promise.resolve(answers.shift()) }));
			await settle();
			ctx.pool.emitState("waiting");
			await ctx.timers.advance(60000);
			await ctx.timers.advance(60000);
			assert.deepEqual(
				of(res, "state").map((e) => e.data),
				[{ state: "waiting" }, { state: "off", reason: "files-off" }, { state: "waiting" }],
			);
		});

		it("a pool state arriving while off does not replace the off state", async () => {
			const ctx = setup();
			const res = fakeRes();
			ctx.hub.open(ctx.spec(res, { recheck: () => Promise.resolve({ ok: true, off: "files-off" }) }));
			await settle();
			await ctx.timers.advance(60000);
			ctx.pool.emitState("rotated");
			await settle();
			assert.deepEqual(
				of(res, "state").map((e) => e.data),
				[{ state: "off", reason: "files-off" }],
			);
		});

		it("an answer that arrives after the close writes nothing", async () => {
			const ctx = setup();
			const res = fakeRes();
			let answer;
			ctx.hub.open(
				ctx.spec(res, {
					recheck: () =>
						new Promise((resolve) => {
							answer = resolve;
						}),
				}),
			);
			await settle();
			await ctx.timers.advance(60000);
			res.hangUp();
			answer({ ok: false, reason: "revoked" });
			await settle();
			assert.equal(of(res, "closed").length, 0);
			assert.equal(res.writeAfterEnd, 0);
		});
	});

	it("closes with session when expiresAt is reached", async () => {
		const { hub, spec, timers } = setup();
		const res = fakeRes();
		hub.open(spec(res, { expiresAt: 120000 }));
		await settle();
		await timers.advance(119999);
		assert.equal(res.ended, false);
		await timers.advance(1);
		assert.deepEqual(
			of(res, "closed").map((e) => e.data),
			[{ reason: "session", reconnect: true }],
		);
	});

	it("closes with lifetime after 3600000 ms", async () => {
		const { hub, spec, timers } = setup();
		const res = fakeRes();
		hub.open(spec(res));
		await settle();
		await timers.advance(3599999);
		assert.equal(res.ended, false);
		await timers.advance(1);
		assert.deepEqual(
			of(res, "closed").map((e) => e.data),
			[{ reason: "lifetime", reconnect: true }],
		);
		assert.equal(hub.count(), 0);
	});

	it("turns pool states into state events and sends rotated once per rotation", async () => {
		const { hub, spec, pool } = setup();
		const res = fakeRes();
		hub.open(spec(res));
		await settle();
		pool.emitState("rotated");
		pool.emitState("rotated");
		pool.emitState("live");
		pool.emitState("rotated");
		pool.emitState("waiting");
		await settle();
		assert.deepEqual(
			of(res, "state").map((e) => e.data.state),
			["rotated", "live", "rotated", "waiting"],
		);
	});

	it("tells a stream that opens on a missing file that it is waiting", async () => {
		const pool = fakePool();
		pool.current = "waiting";
		const { hub, spec } = setup({ pool });
		const res = fakeRes();
		hub.open(spec(res));
		await settle();
		assert.deepEqual(names(res), ["live", "state"]);
		assert.deepEqual(of(res, "state")[0].data, { state: "waiting" });
	});

	describe("limits", () => {
		it("answers the 6th stream of one user with limit-user and frees slots on close", async () => {
			const { hub, spec } = setup();
			const open = [];
			for (let i = 0; i < 5; i++) {
				const res = fakeRes();
				open.push(res);
				hub.open(spec(res));
			}
			await settle();
			assert.equal(hub.count(), 5);
			const sixth = fakeRes();
			hub.open(spec(sixth));
			await settle();
			assert.deepEqual(sixth.chunks.slice(0, 2), OPENING);
			assert.deepEqual(
				of(sixth, "closed").map((e) => e.data),
				[{ reason: "limit-user", reconnect: false }],
			);
			assert.equal(sixth.ended, true);
			assert.equal(hub.count(), 5);
			open[0].hangUp();
			open[0].hangUp();
			assert.equal(hub.count(), 4);
			const again = fakeRes();
			hub.open(spec(again));
			await settle();
			assert.equal(again.ended, false);
			assert.equal(hub.count(), 5);
		});

		it("answers the 21st stream in total with limit-total", async () => {
			const { hub, spec } = setup();
			for (let i = 0; i < 20; i++) {
				hub.open(spec(fakeRes(), { userId: i }));
			}
			await settle();
			assert.equal(hub.count(), 20);
			const last = fakeRes();
			hub.open(spec(last, { userId: 99 }));
			await settle();
			assert.deepEqual(
				of(last, "closed").map((e) => e.data),
				[{ reason: "limit-total", reconnect: false }],
			);
			assert.equal(last.ended, true);
			assert.equal(hub.count(), 20);
		});

		it("does not subscribe a refused stream", async () => {
			const pool = fakePool();
			const { hub, spec } = setup({ pool, limits: { perUser: 1 } });
			hub.open(spec(fakeRes()));
			hub.open(spec(fakeRes()));
			await settle();
			assert.equal(pool.subscribed, 1);
		});
	});

	describe("close at any moment", () => {
		it("a close while subscribe is pending unsubscribes once it resolves and writes nothing more", async () => {
			const pool = fakePool({ hold: true });
			const { hub, spec } = setup({ pool });
			const res = fakeRes();
			let asked = 0;
			hub.open(
				spec(res, {
					history: () => {
						asked += 1;
						return Promise.resolve([{ raw: "x" }]);
					},
				}),
			);
			await settle();
			const before = res.chunks.length;
			res.hangUp();
			assert.equal(hub.count(), 0);
			pool.release();
			await settle();
			assert.equal(pool.unsubscribed, 1);
			assert.equal(asked, 0);
			assert.equal(res.chunks.length, before);
		});

		it("a close while history is pending writes nothing, unsubscribes once and frees the slot once", async () => {
			const pool = fakePool();
			const { hub, spec } = setup({ pool });
			const res = fakeRes();
			let finish;
			hub.open(
				spec(res, {
					history: () =>
						new Promise((resolve) => {
							finish = resolve;
						}),
				}),
			);
			await settle();
			const before = res.chunks.length;
			res.hangUp();
			res.hangUp();
			assert.equal(hub.count(), 0);
			finish([{ raw: "x" }]);
			await settle();
			assert.equal(pool.unsubscribed, 1);
			assert.equal(res.chunks.length, before);
			assert.equal(res.writeAfterEnd, 0);
		});

		it("a close removes the listener from res and stops the timers", async () => {
			const { hub, spec, timers } = setup();
			const res = fakeRes();
			hub.open(spec(res));
			await settle();
			res.hangUp();
			assert.equal(timers.list.size, 0);
			assert.equal(res.listenerCount("drain"), 0);
			assert.equal(res.listenerCount("close"), 0);
		});

		it("a rejected subscribe closes with error and logs", async () => {
			const pool = fakePool();
			pool.subscribe = () => Promise.reject(BOOM);
			const { hub, spec, warned } = setup({ pool });
			const res = fakeRes();
			hub.open(spec(res));
			await settle();
			assert.deepEqual(
				of(res, "closed").map((e) => e.data),
				[{ reason: "error", reconnect: false }],
			);
			assert.equal(res.ended, true);
			assert.equal(hub.count(), 0);
			assert.equal(warned.length, 1);
		});

		it("a rejected history closes with error and unsubscribes", async () => {
			const pool = fakePool();
			const { hub, spec } = setup({ pool });
			const res = fakeRes();
			hub.open(spec(res, { history: () => Promise.reject(BOOM) }));
			await settle();
			assert.deepEqual(
				of(res, "closed").map((e) => e.data),
				[{ reason: "error", reconnect: false }],
			);
			assert.equal(pool.unsubscribed, 1);
		});
	});

	it("an exception inside a tick writes closed error, logs it and ends", async () => {
		const { hub, spec, pool, warned } = setup();
		const res = fakeRes();
		hub.open(
			spec(res, {
				filter: () => {
					throw BOOM;
				},
			}),
		);
		await settle();
		pool.push("a");
		await settle();
		assert.deepEqual(
			of(res, "closed").map((e) => e.data),
			[{ reason: "error", reconnect: false }],
		);
		assert.equal(res.ended, true);
		assert.equal(hub.count(), 0);
		assert.equal(warned.length, 1);
		assert.match(warned[0], BOOM_TEXT);
	});

	it("a queued event and a history result arriving after the close write nothing", async () => {
		const pool = fakePool();
		const { hub, spec } = setup({ pool });
		const res = fakeRes();
		let finish;
		hub.open(
			spec(res, {
				history: () =>
					new Promise((resolve) => {
						finish = resolve;
					}),
			}),
		);
		await settle();
		pool.push("queued");
		res.hangUp();
		const before = res.chunks.length;
		finish([{ raw: "old" }]);
		pool.push("later");
		await settle();
		assert.equal(res.chunks.length, before);
		assert.equal(res.writeAfterEnd, 0);
	});

	it("passes a null offset to history (the file was missing at the snapshot)", async () => {
		const pool = fakePool();
		pool.currentOffset = () => null;
		const { hub, spec } = setup({ pool });
		let seen = "unset";
		hub.open(
			spec(fakeRes(), {
				history: (end) => {
					seen = end;
					return Promise.resolve([]);
				},
			}),
		);
		await settle();
		assert.equal(seen, null);
	});

	it("a throwing res.write inside close is caught on the timer paths", async () => {
		const { hub, spec, timers, warned } = setup();
		const res = fakeRes();
		hub.open(spec(res));
		await settle();
		res.write = () => {
			throw new Error("socket gone");
		};
		await timers.advance(3600000);
		assert.equal(hub.count(), 0);
		assert.equal(timers.list.size, 0);
		void warned;
	});

	it("caps the queue behind a pending history at the ring size and counts the overflow into skipped", async () => {
		const pool = fakePool();
		const { hub, spec } = setup({ pool });
		const res = fakeRes();
		let finish;
		hub.open(
			spec(res, {
				history: () =>
					new Promise((resolve) => {
						finish = resolve;
					}),
			}),
		);
		await settle();
		const total = RING_SIZE + 10;
		for (let at = 0; at < total; at += 400) {
			pool.push(...Array.from({ length: Math.min(400, total - at) }, (_, i) => `q${at + i}`));
		}
		finish([]);
		await settle();
		assert.equal(of(res, "line").length, RING_SIZE);
		assert.deepEqual(
			of(res, "skipped").map((e) => e.data),
			[{ count: 10 }],
		);
		assert.equal(names(res).at(-1), "skipped");
	});

	it("closeAll ends every stream with the reason", async () => {
		const { hub, spec } = setup();
		const a = fakeRes();
		const b = fakeRes();
		hub.open(spec(a));
		hub.open(spec(b, { userId: 2 }));
		await settle();
		hub.closeAll("shutdown");
		assert.deepEqual(
			of(a, "closed").map((e) => e.data),
			[{ reason: "shutdown", reconnect: true }],
		);
		assert.deepEqual(
			of(b, "closed").map((e) => e.data),
			[{ reason: "shutdown", reconnect: true }],
		);
		assert.equal(hub.count(), 0);
	});

	describe("a source that is off at open", () => {
		it("writes state off after the opening bytes, does not subscribe and stays open", async () => {
			const ctx = setup();
			const res = fakeRes();
			ctx.hub.open(ctx.spec(res, { off: "files-off", history: () => Promise.resolve([{ raw: "h1" }]) }));
			await settle();
			assert.deepEqual(res.chunks.slice(0, 2), OPENING);
			assert.deepEqual(
				of(res, "state").map((e) => e.data),
				[{ state: "off", reason: "files-off" }],
			);
			assert.deepEqual(names(res), ["state"]);
			assert.equal(ctx.pool.subscribed, 0);
			assert.equal(res.ended, false);
			assert.equal(ctx.hub.count(), 1);
		});

		it("stays off while the re-check says so, then goes live with history", async () => {
			const ctx = setup();
			const res = fakeRes();
			const answers = [{ ok: true, off: "files-off" }, { ok: true }];
			ctx.hub.open(
				ctx.spec(res, {
					off: "files-off",
					history: () => Promise.resolve([{ raw: "h1" }]),
					recheck: () => Promise.resolve(answers.shift()),
				}),
			);
			await settle();
			await ctx.timers.advance(60000);
			assert.equal(ctx.pool.subscribed, 0);
			await ctx.timers.advance(60000);
			assert.equal(ctx.pool.subscribed, 1);
			assert.deepEqual(names(res), ["state", "state", "line", "live"]);
			assert.deepEqual(
				of(res, "state").map((e) => e.data),
				[{ state: "off", reason: "files-off" }, { state: "live" }],
			);
			ctx.pool.push("l1");
			await settle();
			assert.deepEqual(of(res, "line").at(-1).data, { raw: "l1" });
		});

		it("a hang up while it waits frees the slot", async () => {
			const ctx = setup();
			const res = fakeRes();
			ctx.hub.open(ctx.spec(res, { off: "tls-off" }));
			await settle();
			res.hangUp();
			assert.equal(ctx.hub.count(), 0);
		});
	});
});
