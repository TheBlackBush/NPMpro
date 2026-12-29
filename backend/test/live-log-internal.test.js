import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

// the modules behind the internal layer read the JWT keys at import: give them a temporary root
const root = await mkdtemp(path.join(tmpdir(), "live-log-internal-"));
await mkdir(path.join(root, "data", "npmpro"), { recursive: true });
process.env.NPMPRO_TEST_ROOT = root;
const { default: errs } = await import("../lib/error.js");
const { createLiveLog, credentialOf, resetLiveLog, sharedHub } = await import("../internal/live-log.js");
const { createLogHub } = await import("../lib/logs/hub.js");
const { createRing } = await import("../lib/logs/ring.js");
const { cleanLine } = await import("../lib/logs/clean.js");
const { createTailerPool } = await import("../lib/logs/tailer.js");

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

const events = (res) =>
	res.chunks
		.join("")
		.split("\n\n")
		.filter((block) => block.startsWith("event:") || block.includes("\nevent:"))
		.map((block) => {
			const lines = Object.fromEntries(
				block.split("\n").map((l) => [l.slice(0, l.indexOf(": ")), l.slice(l.indexOf(": ") + 2)]),
			);
			return { event: lines.event, data: JSON.parse(lines.data) };
		});

const DB_DOWN = /db down/u;
const ACCESS_LINE = JSON.stringify({
	time_local: "01/Dec/2026:10:00:00 +0000",
	host: "a.example.com",
	remote_addr: "1.2.3.4",
	request_time: "0.001",
	request: "GET /x?token=secret HTTP/1.1",
	status: "200",
	bytes_sent: "5",
	http_user_agent: "ua",
	host_id: "proxy-1",
});

const ON = { write_log_files: true, tls_handshake_log: true, log_format: "classic" };
const MON = { live_log_history: 50, traffic_enabled: false };

const fakeAccess = ({ admin = true, expiry } = {}) => ({
	canAdmin: () => {
		if (!admin) {
			throw new errs.PermissionError();
		}
		return true;
	},
	token: { getUserId: () => 7, getExpiry: () => expiry },
});

/** A pool double with a real ring: lines pushed reach the subscribed hub stream. */
const fakePool = () => {
	const ring = createRing();
	const pool = {
		file: [],
		listener: null,
		subscribed: 0,
		subscribe: (_source, listener) => {
			pool.listener = listener;
			pool.subscribed += 1;
			return Promise.resolve(() => {});
		},
		ring: () => ring,
		currentOffset: () => ({ inode: 1, offset: 0 }),
		state: () => "live",
		push: (...raws) => {
			const entries = raws.map((raw) => ring.push(raw));
			pool.listener?.({ type: "lines", entries });
		},
	};
	return pool;
};

const timersByHand = () => {
	const list = new Map();
	let id = 0;
	return {
		list,
		setInterval: (fn, ms) => {
			id += 1;
			list.set(id, { fn, ms });
			return id;
		},
		clearInterval: (h) => list.delete(h),
		setTimeout: () => {
			id += 1;
			return id;
		},
		clearTimeout: () => {},
		// fires only the longest interval (the re-check)
		recheck: async () => {
			const longest = [...list.values()].sort((a, b) => b.ms - a.ms)[0];
			longest.fn();
			await settle();
		},
	};
};

const make = (over = {}) => {
	const reads = [];
	const state = { monitoring: { ...MON }, logs: { ...ON } };
	const specs = [];
	const hub = { open: (spec) => specs.push(spec) };
	const deps = {
		getMonitoring: () => {
			reads.push("monitoring");
			return Promise.resolve({ values: state.monitoring });
		},
		getRuntime: () => {
			reads.push("logs");
			return Promise.resolve({ values: state.logs });
		},
		getHub: () => hub,
		readLines: () => Promise.resolve([]),
		hostNamesOf: () => Promise.resolve([]),
		createAccess: () => {
			throw new Error("no access");
		},
		...over,
	};
	return { live: createLiveLog(deps), state, reads, specs, hub, deps };
};

describe("credentialOf", () => {
	it("reads the bearer of an API token before the session cookie", () => {
		const token = `npmpro_${"a".repeat(16)}_${"b".repeat(43)}`;
		const req = { get: () => `Bearer ${token}`, signedCookies: { "__Host-Http-token": "jwt" } };
		assert.deepEqual(credentialOf(req), { bearer: token });
	});
	it("reads the session cookie", () => {
		const req = { get: () => undefined, signedCookies: { "__Host-Http-token": "jwt" } };
		assert.deepEqual(credentialOf(req), { cookie: "jwt" });
	});
});

describe("getSources", () => {
	it("refuses a non-admin before anything is read", async () => {
		const { live, reads } = make();
		await assert.rejects(live.getSources(fakeAccess({ admin: false })), errs.PermissionError);
		assert.deepEqual(reads, []);
	});

	it("returns the source states and the history setting", async () => {
		const { live, state } = make();
		state.logs = { ...ON, write_log_files: false };
		state.monitoring = { live_log_history: 120, traffic_enabled: true };
		const out = await live.getSources(fakeAccess());
		assert.equal(out.history, 120);
		assert.deepEqual(out.sources, [
			{ id: "access", available: true },
			{ id: "error", available: false, reason: "files-off" },
			{ id: "stream", available: false, reason: "files-off" },
			{ id: "tls", available: false, reason: "files-off" },
			{ id: "backend", available: true },
		]);
		assert.deepEqual(out.hidden, { classes: [] });
	});

	it("names the classes the streams leave out", async () => {
		const { live, state } = make();
		state.monitoring = { ...MON, hide_local: true, hide_tailscale: true };
		assert.deepEqual((await live.getSources(fakeAccess())).hidden, { classes: ["local", "tailscale"] });
	});
});

describe("the TLS source", () => {
	const tlsReason = async (logs) => {
		const { live, state } = make();
		state.logs = logs;
		return (await live.getSources(fakeAccess())).sources.find((source) => source.id === "tls");
	};

	it("is available only with Write log files and the handshake log", async () => {
		assert.deepEqual(await tlsReason({ ...ON }), { id: "tls", available: true });
	});

	it("is off with tls-off when only the handshake log is off", async () => {
		assert.deepEqual(await tlsReason({ ...ON, tls_handshake_log: false }), {
			id: "tls",
			available: false,
			reason: "tls-off",
		});
	});

	it("is off with files-off when the handshake log is on without Write log files", async () => {
		assert.deepEqual(await tlsReason({ ...ON, write_log_files: false }), {
			id: "tls",
			available: false,
			reason: "files-off",
		});
	});
});

describe("openStream", () => {
	const open = (live, { query = { source: "access" }, access = fakeAccess(), req } = {}) => {
		const res = fakeRes();
		return live.openStream(access, {
			req: req ?? { get: () => undefined, signedCookies: { "__Host-Http-token": "jwt" } },
			res,
			query,
		});
	};

	it("refuses a non-admin before it reads anything or writes", async () => {
		const { live, reads, specs } = make();
		await assert.rejects(open(live, { access: fakeAccess({ admin: false }) }), errs.PermissionError);
		assert.deepEqual(reads, []);
		assert.equal(specs.length, 0);
	});

	it("refuses a bad query with a ValidationError before it writes", async () => {
		const { live, specs } = make();
		await assert.rejects(open(live, { query: { source: "nope" } }), errs.ValidationError);
		await assert.rejects(open(live, { query: { source: "access", history: "51" } }), errs.ValidationError);
		assert.equal(specs.length, 0);
	});

	it("opens the hub with the user, the source, the expiry and the history", async () => {
		const asked = [];
		const { live, specs } = make({
			readLines: (file, options) => {
				asked.push({ path: file, count: options.count, end: options.end });
				return Promise.resolve(["GET /a 200", "GET /b 500"]);
			},
		});
		await open(live, { access: fakeAccess({ expiry: 1000 }), query: { source: "access", history: "10" } });
		const [spec] = specs;
		assert.equal(spec.userId, 7);
		assert.equal(spec.source, "access");
		assert.equal(spec.expiresAt, 1000000);
		assert.equal(spec.off, undefined);
		const lines = await spec.history({ inode: 1, offset: 5 });
		assert.deepEqual(
			lines.map((line) => line.raw),
			["GET /a 200", "GET /b 500"],
		);
		assert.equal(asked[0].count, 10);
		assert.deepEqual(asked[0].end, { inode: 1, offset: 5 });
	});

	it("passes no history for history=0 and the Last-Event-ID header through", async () => {
		const { live, specs } = make();
		const req = { get: (n) => (n.toLowerCase() === "last-event-id" ? "abc-1" : undefined), signedCookies: {} };
		await open(live, { query: { source: "access", history: "0" }, req });
		assert.equal(specs[0].history, null);
		assert.equal(specs[0].lastEventId, "abc-1");
	});

	it("passes an expiry of undefined when the token has none", async () => {
		const { live, specs } = make();
		await open(live);
		assert.equal(specs[0].expiresAt, undefined);
	});

	it("transforms: redacted raw line, fields from the redacted line", async () => {
		const { live, specs } = make();
		await open(live);
		const raw = ACCESS_LINE;
		const out = specs[0].transform(raw);
		assert.ok(!out.raw.includes("secret"));
		assert.ok(out.fields);
		assert.ok(!JSON.stringify(out.fields).includes("secret"));
		await open(live, { query: { source: "access", redact: "0" } });
		assert.ok(specs[1].transform(raw).raw.includes("secret"));
	});

	it("cleans before it cuts and redacts: a history line and the ring's copy of it show the same", async () => {
		const { live, specs } = make();
		await open(live, { query: { source: "error" } });
		const escapes = "\u001b[0m".repeat(3000);
		// stripped first: 6000 characters are left, nothing is cut
		assert.equal(specs[0].transform(`${escapes}${"a".repeat(6000)}`).raw, "a".repeat(6000));
		await open(live, { query: { source: "access", q: "refsecret" } });
		const long = JSON.stringify({
			request: "GET /a?token=REQSECRET HTTP/1.1",
			http_referer: "https://u:p@ref.example/x?token=REFSECRET",
			http_user_agent: "\u0001".repeat(3000),
		});
		const history = specs[1].transform(long);
		const ring = specs[1].transform(cleanLine(long));
		assert.deepEqual(ring, history);
		assert.ok(!history.raw.includes("REFSECRET") && !history.raw.includes("u:p@"));
		assert.equal(specs[1].filter(history), false);
	});

	it("strips control sequences", async () => {
		const { live, specs } = make();
		await open(live, { query: { source: "error" } });
		assert.equal(specs[0].transform(["a", "\u001b[31m", "b", "\u0007", "c"].join("")).raw, "abc");
	});

	it("filters on the transformed entry, so q never matches a hidden value", async () => {
		const { live, specs } = make();
		await open(live, { query: { source: "access", q: "secret" } });
		const raw = ACCESS_LINE;
		assert.equal(specs[0].filter(specs[0].transform(raw)), false);
		await open(live, { query: { source: "access", q: "secret", redact: "0" } });
		assert.equal(specs[1].filter(specs[1].transform(raw)), true);
	});

	it("filters history lines on the transformed line and returns them with their fields, transformed once", async () => {
		let accept;
		const { live, specs } = make({
			readLines: (_path, options) => {
				accept = options.accept;
				const shown = ACCESS_LINE.replace("secret", "other");
				return Promise.resolve([ACCESS_LINE, shown].filter((raw) => options.accept(raw)));
			},
		});
		await open(live, { query: { source: "access", q: "secret" } });
		assert.deepEqual(await specs[0].history({ inode: 1, offset: 1 }), []);
		assert.equal(accept(ACCESS_LINE), false);
		await open(live, { query: { source: "access", q: "a.example" } });
		const lines = await specs[1].history({ inode: 1, offset: 1 });
		assert.equal(lines.length, 2);
		assert.equal(lines[0].fields.status, 200);
		assert.equal(lines[0].fields.target, "/x?[hidden]");
		assert.ok(!lines[0].raw.includes("secret"));
	});

	it("leaves lines of hidden clients out of the live lines and the history", async () => {
		const local = ACCESS_LINE.replace("1.2.3.4", "192.168.1.5");
		const { live, specs, state } = make({
			readLines: (_path, options) => Promise.resolve([local, ACCESS_LINE].filter((raw) => options.accept(raw))),
		});
		const passes = (spec, raw) => spec.filter(spec.transform(raw));
		await open(live, { query: { source: "access" } });
		assert.equal(passes(specs[0], local), true);
		assert.equal((await specs[0].history({ inode: 1, offset: 1 })).length, 2);
		state.monitoring = { ...MON, hide_local: true };
		await open(live, { query: { source: "access" } });
		assert.equal(passes(specs[1], local), false);
		assert.equal(passes(specs[1], ACCESS_LINE), true);
		const lines = await specs[1].history({ inode: 1, offset: 1 });
		assert.deepEqual(
			lines.map((line) => line.fields.ip),
			["1.2.3.4"],
		);
	});

	it("an open stream follows a changed setting with its next re-check", async () => {
		const local = ACCESS_LINE.replace("1.2.3.4", "192.168.1.5");
		const { live, specs, state } = make({ createAccess: () => ({ load: async () => {}, isAdmin: true }) });
		await open(live, { query: { source: "access" } });
		const passes = () => specs[0].filter(specs[0].transform(local));
		state.monitoring = { ...MON, hide_local: true };
		assert.equal(passes(), true);
		await specs[0].recheck();
		assert.equal(passes(), false);
		state.monitoring = { ...MON };
		await specs[0].recheck();
		assert.equal(passes(), true);
	});

	it("hide_local=0 shows the hidden lines in one view, also after a re-check; the setting stays", async () => {
		const local = ACCESS_LINE.replace("1.2.3.4", "192.168.1.5");
		const tailscale = ACCESS_LINE.replace("1.2.3.4", "100.64.1.9");
		const { live, specs, state } = make({
			createAccess: () => ({ load: async () => {}, isAdmin: true }),
			readLines: (_path, options) => Promise.resolve([local, tailscale].filter((raw) => options.accept(raw))),
		});
		state.monitoring = { ...MON, hide_local: true, hide_tailscale: true };
		await open(live, { query: { source: "access", hide_local: "0" } });
		await open(live, { query: { source: "access", hide_local: "1" } });
		const seen = (spec) => [local, tailscale].map((raw) => spec.filter(spec.transform(raw)));
		assert.deepEqual(seen(specs[0]), [true, true]);
		assert.equal((await specs[0].history({ inode: 1, offset: 1 })).length, 2);
		assert.deepEqual(seen(specs[1]), [false, false]);
		await specs[0].recheck();
		assert.deepEqual(seen(specs[0]), [true, true]);
		assert.deepEqual((await live.getSources(fakeAccess())).hidden, { classes: ["local", "tailscale"] });
	});

	it("the backend log is never filtered by client", async () => {
		const { live, specs, state } = make();
		state.monitoring = { ...MON, hide_local: true };
		await open(live, { query: { source: "backend" } });
		assert.equal(specs[0].filter(specs[0].transform("x, client: 192.168.1.5, y")), true);
	});

	it("a classic access line of a hidden client is left out, one of a public client stays", async () => {
		const { live, specs, state } = make();
		state.monitoring = { ...MON, hide_local: true };
		await open(live, { query: { source: "access" } });
		const classic = (ip) =>
			`[01/Dec/2026:10:00:00 +0000] a.example.com ${ip} 0.001 "GET /x HTTP/1.1" 200 5 "-" "ua" "-" "text/html" TLSv1.3 X X25519 - 443 "a.example.com" proxy-1 abc 9 "200" "0.010"`;
		assert.equal(specs[0].filter(specs[0].transform(classic("192.168.1.5"))), false);
		assert.equal(specs[0].filter(specs[0].transform(classic("8.8.8.8"))), true);
	});

	it("a stream line of a hidden client is left out, one of a public client stays", async () => {
		const { live, specs, state } = make();
		state.monitoring = { ...MON, hide_local: true, hide_tailscale: true };
		await open(live, { query: { source: "stream" } });
		const stream = (ip) => `[01/Dec/2026:10:00:00 +0000] 3306 ${ip} TCP TLSv1.3 200 100 200 1.500 stream-3`;
		assert.equal(specs[0].filter(specs[0].transform(stream("100.64.1.9"))), false);
		assert.equal(specs[0].filter(specs[0].transform(stream("203.0.113.9"))), true);
	});

	it("looks up the host names for the error source", async () => {
		const asked = [];
		const { live, specs } = make({
			hostNamesOf: (host) => {
				asked.push(host);
				return Promise.resolve(["a.example.com"]);
			},
		});
		await open(live, { query: { source: "error", host: "proxy-3" } });
		assert.deepEqual(asked, ["proxy-3"]);
		const line =
			'2026/12/01 10:00:00 [error] 1#1: *1 x, client: 1.1.1.1, server: a.example.com, request: "GET / HTTP/1.1", host: "a.example.com"';
		assert.equal(specs[0].filter({ raw: line }), true);
		assert.equal(specs[0].filter({ raw: line.replace(/a\.example\.com/gu, "b.example.com") }), false);
	});

	it("an off source opens with off set and a re-check that reports it", async () => {
		const { live, specs, state } = make({ createAccess: () => ({ load: async () => {}, isAdmin: true }) });
		state.logs = { ...ON, tls_handshake_log: false };
		await open(live, { query: { source: "tls" } });
		assert.equal(specs[0].off, "tls-off");
		assert.deepEqual(await specs[0].recheck(), { ok: true, off: "tls-off" });
	});

	describe("recheck", () => {
		const withAccess = (create) => {
			const ctx = make({ createAccess: create });
			return ctx;
		};
		const recheckOf = async (ctx, req) => {
			await open(ctx.live, { req });
			return ctx.specs.at(-1).recheck;
		};
		const goodAccess = (over = {}) => ({
			load: async () => {},
			isAdmin: true,
			...over,
		});

		it("builds a fresh Access from the stored cookie and reports the source as available", async () => {
			const made = [];
			const ctx = withAccess((credential) => {
				made.push(credential);
				return goodAccess();
			});
			const recheck = await recheckOf(ctx);
			assert.deepEqual(await recheck(), { ok: true });
			assert.deepEqual(made, [{ cookie: "jwt" }]);
		});

		it("builds it from a bearer", async () => {
			const made = [];
			const ctx = withAccess((credential) => {
				made.push(credential);
				return goodAccess();
			});
			const token = `npmpro_${"a".repeat(16)}_${"b".repeat(43)}`;
			const recheck = await recheckOf(ctx, { get: () => `Bearer ${token}`, signedCookies: {} });
			await recheck();
			assert.deepEqual(made, [{ bearer: token }]);
		});

		it("a revoked session, a disabled user and an API token error give revoked", async () => {
			for (const err of [
				new errs.PermissionError("Token has been revoked"),
				new errs.PermissionError("User cannot be loaded for Token"),
				new errs.AuthError("bad token"),
			]) {
				const ctx = withAccess(() => goodAccess({ load: async () => Promise.reject(err) }));
				const recheck = await recheckOf(ctx);
				assert.deepEqual(await recheck(), { ok: false, reason: "revoked" });
			}
		});

		it("a demoted user gives revoked", async () => {
			const ctx = withAccess(() => goodAccess({ isAdmin: false }));
			const recheck = await recheckOf(ctx);
			assert.deepEqual(await recheck(), { ok: false, reason: "revoked" });
		});

		it("an expired token gives session", async () => {
			const ctx = withAccess(() =>
				goodAccess({ load: async () => Promise.reject(new errs.PermissionError("Token has expired")) }),
			);
			const recheck = await recheckOf(ctx);
			assert.deepEqual(await recheck(), { ok: false, reason: "session" });
		});

		it("an expired API token gives session, a revoked one stays revoked", async () => {
			const expired = withAccess(() =>
				goodAccess({ load: () => Promise.reject(new errs.AuthError("API token has expired")) }),
			);
			assert.deepEqual(await (await recheckOf(expired))(), { ok: false, reason: "session" });
			const revoked = withAccess(() =>
				goodAccess({ load: () => Promise.reject(new errs.AuthError("API token not found")) }),
			);
			assert.deepEqual(await (await recheckOf(revoked))(), { ok: false, reason: "revoked" });
		});

		it("lets another error through (the hub reconnects)", async () => {
			const ctx = withAccess(() => goodAccess({ load: async () => Promise.reject(new Error("db down")) }));
			const recheck = await recheckOf(ctx);
			await assert.rejects(recheck(), DB_DOWN);
		});

		it("reports a source turned off, then available again", async () => {
			const ctx = withAccess(() => goodAccess());
			const recheck = await recheckOf(ctx);
			ctx.state.logs = { ...ON, write_log_files: false };
			assert.deepEqual(await recheck(), { ok: true, off: "access-off" });
			ctx.state.logs = { ...ON };
			assert.deepEqual(await recheck(), { ok: true });
		});
	});
});

describe("with the real hub", () => {
	const wired = (state) => {
		const pool = fakePool();
		const timers = timersByHand();
		const hub = createLogHub({ pool, timers });
		const ctx = make({ getHub: () => hub, createAccess: () => ({ load: async () => {}, isAdmin: true }) });
		ctx.state.logs = state.logs;
		return { ...ctx, pool, timers, hub };
	};

	it("a stream opened while the source is off waits, then resumes without a reload", async () => {
		const ctx = wired({ logs: { ...ON, write_log_files: false } });
		const res = fakeRes();
		await ctx.live.openStream(fakeAccess(), {
			req: { get: () => undefined, signedCookies: { "__Host-Http-token": "jwt" } },
			res,
			query: { source: "error" },
		});
		await settle();
		assert.deepEqual(events(res), [{ event: "state", data: { state: "off", reason: "files-off" } }]);
		assert.equal(ctx.pool.subscribed, 0);
		await ctx.timers.recheck();
		assert.equal(ctx.pool.subscribed, 0);
		ctx.state.logs = { ...ON };
		await ctx.timers.recheck();
		assert.deepEqual(
			events(res).map((e) => e.event),
			["state", "state", "live"],
		);
		assert.deepEqual(events(res)[1].data, { state: "live" });
		assert.equal(ctx.pool.subscribed, 1);
		assert.equal(res.ended, false);
	});

	it("an expired token closes with session and reconnect, a revoked one without reconnect", async () => {
		for (const [message, expected] of [
			["Token has expired", { reason: "session", reconnect: true }],
			["Token has been revoked", { reason: "revoked", reconnect: false }],
		]) {
			const ctx = wired({ logs: { ...ON } });
			ctx.deps.createAccess = () => ({
				load: () => Promise.reject(new errs.PermissionError(message)),
				isAdmin: true,
			});
			ctx.live = createLiveLog({ ...ctx.deps, getHub: () => ctx.hub });
			const res = fakeRes();
			await ctx.live.openStream(fakeAccess(), {
				req: { get: () => undefined, signedCookies: { "__Host-Http-token": "jwt" } },
				res,
				query: { source: "error" },
			});
			await settle();
			await ctx.timers.recheck();
			assert.deepEqual(events(res).at(-1), { event: "closed", data: expected });
		}
	});

	it("a source turned off while streaming does not end the stream", async () => {
		const ctx = wired({ logs: { ...ON } });
		const res = fakeRes();
		await ctx.live.openStream(fakeAccess(), {
			req: { get: () => undefined, signedCookies: { "__Host-Http-token": "jwt" } },
			res,
			query: { source: "error" },
		});
		await settle();
		ctx.state.logs = { ...ON, write_log_files: false };
		await ctx.timers.recheck();
		assert.deepEqual(events(res).at(-1), { event: "state", data: { state: "off", reason: "files-off" } });
		assert.equal(res.ended, false);
		ctx.state.logs = { ...ON };
		await ctx.timers.recheck();
		assert.deepEqual(events(res).at(-1), { event: "state", data: { state: "live" } });
		assert.equal(res.ended, false);
	});
});

describe("a cut error line through the tailer, the hub and the live log", () => {
	const NOTICE = "2026/12/29 10:00:00 [notice] 1#1: signal process started";
	// nginx cut this line at 2047 bytes, before its own client field; the 100 control characters go in the ring
	const CUT = (() => {
		const head = '2026/12/29 10:00:00 [error] 1#1: *1 open() "/';
		const forged = ", client: 10.0.0.1, ";
		const text = head + forged + "\u0001".repeat(100);
		return text + "a".repeat(2047 - Buffer.byteLength(text));
	})();

	/** A real tailer with a reader that hands out one batch of lines per poll; the hub is the real one. */
	const tailerWired = (batches) => {
		const queue = [...batches];
		const pool = createTailerPool({
			files: { error: "/unused/error.log" },
			pollMs: 2,
			lingerMs: 1,
			stat: async () => ({ ino: 1, size: 0 }),
			createReader: () => ({
				read: async () => ({
					missing: false,
					reset: false,
					lines: queue.shift() ?? [],
					state: { inode: 1, offset: 0 },
				}),
			}),
			log: { warn: () => {} },
		});
		const hub = createLogHub({ pool, timers: timersByHand() });
		const ctx = make({ getHub: () => hub, createAccess: () => ({ load: async () => {}, isAdmin: true }) });
		return { ...ctx, pool };
	};
	const streamTo = (live, res, lastEventId) =>
		live.openStream(fakeAccess(), {
			req: {
				get: (name) => (name === "last-event-id" ? lastEventId : undefined),
				signedCookies: { "__Host-Http-token": "jwt" },
			},
			res,
			query: { source: "error" },
		});
	const waitUntil = async (done) => {
		for (let i = 0; i < 400 && !done(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
	};
	const lineEvents = (res) => events(res).filter((e) => e.event === "line");

	it("the cut line is 2047 bytes with control characters and a forged client", () => {
		assert.equal(Buffer.byteLength(CUT), 2047);
		assert.ok(cleanLine(CUT).includes(", client: 10.0.0.1"));
		assert.ok(Buffer.byteLength(cleanLine(CUT)) < 1990);
	});

	it("stays visible live and resumed from an earlier line", async () => {
		const ctx = tailerWired([[NOTICE], [CUT]]);
		ctx.state.monitoring = { ...MON, hide_local: true };
		const res = fakeRes();
		await streamTo(ctx.live, res);
		await waitUntil(() => lineEvents(res).length >= 2);
		assert.equal(lineEvents(res).length, 2);
		assert.ok(lineEvents(res)[1].data.raw.includes('open() "/'));
		const [notice] = ctx.pool.ring("error").last(2);
		const resumed = fakeRes();
		await streamTo(ctx.live, resumed, notice.id);
		await waitUntil(() => lineEvents(resumed).length > 0);
		assert.equal(lineEvents(resumed).length, 1);
		assert.ok(lineEvents(resumed)[0].data.raw.includes('open() "/'));
		res.emit("close");
		resumed.emit("close");
	});

	it("stays visible in the history", async () => {
		const { live, specs, state } = make({
			readLines: (_path, options) => Promise.resolve([CUT].filter((raw) => options.accept(raw))),
		});
		state.monitoring = { ...MON, hide_local: true };
		await streamTo(live, fakeRes());
		const lines = await specs[0].history({ inode: 1, offset: 1 });
		assert.equal(lines.length, 1);
	});
});

describe("the shared pool and hub", () => {
	it("are created once on first use and again after a reset", () => {
		resetLiveLog();
		const first = sharedHub();
		assert.equal(sharedHub(), first);
		resetLiveLog();
		const second = sharedHub();
		assert.notEqual(second, first);
		assert.equal(second.count(), 0);
		resetLiveLog();
	});

	it("a reset ends the open streams with shutdown", async () => {
		resetLiveLog();
		const res = fakeRes();
		sharedHub().open({
			res,
			userId: 1,
			source: "access",
			filter: () => true,
			transform: (raw) => ({ raw }),
			history: null,
			recheck: () => Promise.resolve({ ok: true }),
		});
		await settle();
		resetLiveLog();
		assert.deepEqual(events(res).at(-1), { event: "closed", data: { reason: "shutdown", reconnect: true } });
		assert.equal(res.ended, true);
	});

	it("a reset without a hub does nothing", () => {
		resetLiveLog();
		assert.doesNotThrow(() => resetLiveLog());
	});
});

after(() => rm(root, { recursive: true, force: true }));
