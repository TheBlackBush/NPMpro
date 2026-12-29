import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CLIENT_CAP,
	closedMessageId,
	connectionState,
	defaultSource,
	droppedCount,
	emptyMessageId,
	fixedHostOptions,
	HIDDEN_CLOSE_MS,
	initialState,
	isFollowing,
	lineRowCount,
	liveHostGroups,
	MAX_SESSION_REOPENS,
	newLineCount,
	offReasonId,
	RENDER_MS,
	reconnectAction,
	reduce,
	STATUS_CLASSES,
	serverNoteId,
	settleSource,
	shouldCloseHidden,
	snapshotFor,
	sourceUses,
	splitHighlight,
	streamUrl,
} from "./LiveLog.js";

const line = (n, extra = {}) => ({ type: "line", data: { raw: `line ${n}`, ...extra } });
const run = (state, actions) => actions.reduce(reduce, state);
const many = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => line(from + i));

describe("constants", () => {
	it("has the exact values", () => {
		assert.equal(CLIENT_CAP, 2000);
		assert.deepEqual(STATUS_CLASSES, ["2xx", "3xx", "4xx", "5xx", "other"]);
	});
});

describe("defaultSource", () => {
	const nginx = (id, available) => ({ id, available });
	it("is the first available nginx source in the picker order", () => {
		const sources = [
			nginx("access", false),
			nginx("error", true),
			nginx("stream", true),
			{ id: "backend", available: true },
		];
		assert.equal(defaultSource(sources), "error");
		assert.equal(defaultSource([nginx("access", true), { id: "backend", available: true }]), "access");
	});
	it("is backend when no nginx source is on, or the sources are not loaded", () => {
		assert.equal(
			defaultSource([nginx("access", false), nginx("tls", false), { id: "backend", available: true }]),
			"backend",
		);
		assert.equal(defaultSource([]), "backend");
		assert.equal(defaultSource(undefined), "backend");
	});
});

describe("settleSource", () => {
	const on = [
		{ id: "access", available: true },
		{ id: "backend", available: true },
	];
	const accessOff = [
		{ id: "access", available: false },
		{ id: "backend", available: true },
	];
	it("is nothing until the sources are known", () => {
		assert.equal(settleSource(null, undefined), null);
	});
	it("is the default once the sources are known", () => {
		assert.equal(settleSource(null, on), "access");
		assert.equal(settleSource(null, accessOff), "backend");
	});
	it("keeps a settled or picked source when the availability changes", () => {
		assert.equal(settleSource("access", accessOff), "access");
		assert.equal(settleSource("backend", on), "backend");
		assert.equal(settleSource("error", undefined), "error");
	});
});

describe("streamUrl", () => {
	const base = "/api/monitoring/logs/stream?";
	it("sends host and status for access", () => {
		const url = streamUrl({ source: "access", host: "proxy-3", status: ["4xx", "5xx"], q: " a b ", redact: true });
		const p = new URL(url, "http://x").searchParams;
		assert.ok(url.startsWith(base));
		assert.equal(p.get("source"), "access");
		assert.equal(p.get("host"), "proxy-3");
		assert.equal(p.get("status"), "4xx,5xx");
		assert.equal(p.get("q"), "a b");
		assert.equal(p.has("redact"), false);
		assert.equal(p.has("history"), false);
	});
	it("sends status for stream too, host for error and tls, redact 0 when off", () => {
		assert.equal(
			new URL(
				streamUrl({ source: "stream", host: "stream-1", status: ["2xx"], redact: false }),
				"http://x",
			).searchParams.get("redact"),
			"0",
		);
		assert.equal(
			new URL(streamUrl({ source: "error", host: "default", status: ["2xx"] }), "http://x").searchParams.get(
				"host",
			),
			"default",
		);
		assert.equal(
			new URL(streamUrl({ source: "tls", host: "npmpro" }), "http://x").searchParams.get("host"),
			"npmpro",
		);
	});
	it("asks for the hidden local lines only when they should show, never for the backend log", () => {
		const value = (params) => new URL(streamUrl(params), "http://x").searchParams.get("hide_local");
		for (const source of ["access", "stream", "error", "tls"]) {
			assert.equal(value({ source, hideLocal: false }), "0");
			assert.equal(value({ source, hideLocal: true }), null);
		}
		assert.equal(value({ source: "backend", hideLocal: false }), null);
	});
	it("leaves out what does not apply", () => {
		for (const source of ["crowdsec", "backend", "audit"]) {
			const p = new URL(streamUrl({ source, host: "proxy-1", status: ["2xx"] }), "http://x").searchParams;
			assert.equal(p.has("host"), false);
			assert.equal(p.has("status"), false);
		}
		const err = new URL(streamUrl({ source: "error", host: "proxy-1", status: ["2xx"] }), "http://x").searchParams;
		assert.equal(err.has("status"), false);
	});
	it("sends only source and q for the backend log", () => {
		const url = streamUrl({ source: "backend", host: "proxy-1", status: ["2xx"], q: " boot ", redact: false });
		assert.equal(url, "/api/monitoring/logs/stream?source=backend&q=boot");
	});
	it("leaves out status when all or none, and an empty q or host", () => {
		for (const status of [undefined, [], STATUS_CLASSES]) {
			assert.equal(
				new URL(streamUrl({ source: "access", status, q: "  ", host: "" }), "http://x").searchParams.size,
				1,
			);
		}
	});
});

describe("reduce lines", () => {
	it("starts empty", () => {
		assert.deepEqual(initialState(), {
			rows: [],
			pending: [],
			paused: false,
			dropped: false,
			nextKey: 1,
			unseen: 0,
			opened: false,
		});
	});
	it("appends newest last with keys and fields", () => {
		const s = run(initialState(), [line(1, { fields: { status: 200 }, history: true, id: "7" }), line(2)]);
		assert.deepEqual(s.rows[0], { key: 1, kind: "line", raw: "line 1", fields: { status: 200 }, history: true });
		assert.equal(s.rows[1].raw, "line 2");
		assert.equal(s.rows[1].key, 2);
		assert.equal(s.unseen, 2);
		assert.equal(s.nextKey, 3);
	});
	it("opened divider follows history rows only", () => {
		const a = run(initialState(), [
			line(1, { history: true }),
			line(2, { history: true }),
			{ type: "live" },
			line(3),
		]);
		assert.deepEqual(
			a.rows.map((r) => r.divider ?? r.raw),
			["line 1", "line 2", "opened", "line 3"],
		);
		const b = reduce(initialState(), { type: "live" });
		assert.equal(b.rows.length, 0);
	});
	it("opened divider also counts history held back while paused", () => {
		const s = run(initialState(), [{ type: "pause" }, line(1, { history: true }), { type: "live" }]);
		assert.deepEqual(
			s.pending.map((r) => r.divider ?? r.raw),
			["line 1", "opened"],
		);
	});
	it("rotated divider sits between lines; other states change nothing", () => {
		const s = run(initialState(), [line(1), { type: "state", state: "rotated" }, line(2)]);
		assert.deepEqual(
			s.rows.map((r) => r.divider ?? r.raw),
			["line 1", "rotated", "line 2"],
		);
		assert.equal(s.unseen, 2);
		const t = reduce(s, { type: "state", state: "waiting" });
		assert.equal(t, s);
	});
	it("gap and skipped dividers", () => {
		const s = run(initialState(), [{ type: "gap" }, { type: "skipped", count: 12 }]);
		assert.deepEqual(
			s.rows.map((r) => [r.kind, r.divider, r.count]),
			[
				["divider", "gap", undefined],
				["divider", "skipped", 12],
			],
		);
		assert.equal(s.unseen, 0);
	});
	it("seen, clear and reset", () => {
		let s = run(initialState(), [line(1), { type: "seen" }]);
		assert.equal(s.unseen, 0);
		s = run(s, [{ type: "pause" }, line(2), { type: "clear" }]);
		assert.equal(s.paused, true);
		assert.deepEqual([s.rows.length, s.pending.length], [0, 0]);
		assert.deepEqual(reduce(s, { type: "reset" }), { ...initialState(), paused: true, nextKey: 3 });
		const d = run(initialState(), [...many(1, 2001), { type: "clear" }]);
		assert.equal(d.dropped, false);
	});
	it("ignores an unknown action", () => {
		const s = initialState();
		assert.equal(reduce(s, { type: "nope" }), s);
	});
});

describe("reduce cap and pause", () => {
	it("keeps 2000 rows and flags dropped", () => {
		const s = run(initialState(), many(1, 2100));
		assert.equal(s.rows.length, 2000);
		assert.equal(s.rows[0].raw, "line 101");
		assert.equal(s.dropped, true);
		assert.equal(run(initialState(), many(1, 2000)).dropped, false);
	});
	it("paused rows go to pending, resume appends in order", () => {
		let s = run(initialState(), many(1, 1960));
		s = run(s, [{ type: "pause" }, ...many(1961, 2010)]);
		assert.equal(s.rows.length, 1950);
		assert.equal(s.rows[0].raw, "line 11");
		assert.equal(s.pending.length, 50);
		assert.equal(s.unseen, 1960);
		assert.equal(s.dropped, true);
		const r = reduce(s, { type: "resume" });
		assert.equal(r.paused, false);
		assert.deepEqual(r.pending, []);
		assert.equal(r.rows.length, 2000);
		assert.equal(r.rows[1950].raw, "line 1961");
		assert.equal(r.rows[1999].raw, "line 2010");
	});
	it("pause then 2500 incoming leaves the newest 2000 pending", () => {
		const s = run(initialState(), [line(0), { type: "pause" }, ...many(1, 2500)]);
		assert.equal(s.rows.length, 0);
		assert.equal(s.pending.length, 2000);
		assert.equal(s.pending[0].raw, "line 501");
		assert.equal(s.dropped, true);
	});
	it("resume over the cap trims again", () => {
		const s = run(initialState(), [{ type: "pause" }, ...many(1, 5), { type: "resume" }]);
		assert.equal(s.rows.length, 5);
	});
});

describe("droppedCount", () => {
	it("counts rows that left the head", () => {
		const a = run(initialState(), many(1, 2000));
		const b = run(a, many(2001, 2030));
		assert.equal(droppedCount(a, b), 30);
		assert.equal(droppedCount(a, a), 0);
		assert.equal(droppedCount(initialState(), a), 0);
		assert.equal(droppedCount(a, initialState()), 2000);
	});
});

describe("splitHighlight", () => {
	it("marks every occurrence, case-insensitive", () => {
		assert.deepEqual(splitHighlight("a.B.b", "b"), [
			{ text: "a.", mark: false },
			{ text: "B", mark: true },
			{ text: ".", mark: false },
			{ text: "b", mark: true },
		]);
	});
	it("treats q literally", () => {
		assert.deepEqual(splitHighlight("f(x) .* y", "("), [
			{ text: "f", mark: false },
			{ text: "(", mark: true },
			{ text: "x) .* y", mark: false },
		]);
		assert.deepEqual(splitHighlight("a.*b", ".*"), [
			{ text: "a", mark: false },
			{ text: ".*", mark: true },
			{ text: "b", mark: false },
		]);
	});
	it("returns the whole text when nothing applies", () => {
		assert.deepEqual(splitHighlight("abc", ""), [{ text: "abc", mark: false }]);
		assert.deepEqual(splitHighlight("abc", undefined), [{ text: "abc", mark: false }]);
		assert.deepEqual(splitHighlight("abc", "z"), [{ text: "abc", mark: false }]);
		assert.deepEqual(splitHighlight("", "z"), [{ text: "", mark: false }]);
	});
	it("marks the matched characters when lower-casing changes the length", () => {
		assert.deepEqual(splitHighlight("İx", "x"), [
			{ text: "İ", mark: false },
			{ text: "x", mark: true },
		]);
		assert.deepEqual(splitHighlight("xİx", "x"), [
			{ text: "x", mark: true },
			{ text: "İ", mark: false },
			{ text: "x", mark: true },
		]);
		assert.deepEqual(splitHighlight("aİb", "i\u0307"), [
			{ text: "a", mark: false },
			{ text: "İ", mark: true },
			{ text: "b", mark: false },
		]);
		assert.deepEqual(splitHighlight("a😀B", "b"), [
			{ text: "a😀", mark: false },
			{ text: "B", mark: true },
		]);
		for (const [text, q] of [
			["İİx", "i"],
			["İİx", "\u0307"],
			["ǅa", "a"],
		]) {
			assert.equal(
				splitHighlight(text, q)
					.map((p) => p.text)
					.join(""),
				text,
			);
		}
	});
	it("trims q like the stream url", () => {
		assert.deepEqual(splitHighlight("a b", "   "), [{ text: "a b", mark: false }]);
		assert.deepEqual(splitHighlight("a b", " b "), [
			{ text: "a ", mark: false },
			{ text: "b", mark: true },
		]);
	});
	it("handles a match at the start and the end", () => {
		assert.deepEqual(splitHighlight("abab", "ab"), [
			{ text: "ab", mark: true },
			{ text: "ab", mark: true },
		]);
	});
});

describe("connection", () => {
	it("maps ready states", () => {
		assert.equal(connectionState(0), "connecting");
		assert.equal(connectionState(1), "live");
		assert.equal(connectionState(0, { reconnect: true }), "reconnecting");
		assert.equal(connectionState(2, null), "closed");
		assert.equal(connectionState(2, { reason: "shutdown", reconnect: true }), "closed");
		assert.equal(connectionState(2, { reason: "lifetime", reconnect: true }, true), "closed");
		assert.equal(connectionState(2, { reason: "session", reconnect: true }, true, true), "reconnecting");
		assert.equal(connectionState(2, { reconnect: false }), "closed");
	});
	it("maps closed reasons to message ids", () => {
		assert.equal(closedMessageId("limit-user"), "monitoring.live.closed.limit");
		assert.equal(closedMessageId("limit-total"), "monitoring.live.closed.limit");
		assert.equal(closedMessageId("revoked"), "monitoring.live.closed.revoked");
		assert.equal(closedMessageId("error"), "monitoring.live.closed.error");
		assert.equal(closedMessageId("shutdown"), "monitoring.live.closed.error");
	});
	it("picks the reconnect action", () => {
		assert.equal(reconnectAction("session", true), "refresh-then-reopen");
		assert.equal(reconnectAction("shutdown", true), "browser");
		assert.equal(reconnectAction("lifetime", true), "browser");
		assert.equal(reconnectAction("revoked", false), "none");
		assert.equal(reconnectAction("limit-user", false), "none");
	});
});

describe("hidden tab", () => {
	it("has the exact values", () => {
		assert.equal(RENDER_MS, 250);
		assert.equal(HIDDEN_CLOSE_MS, 300000);
	});
	it("closes only after the tab was hidden for five minutes", () => {
		assert.equal(shouldCloseHidden(null, 1000000), false);
		assert.equal(shouldCloseHidden(1000, 1000 + HIDDEN_CLOSE_MS - 1), false);
		assert.equal(shouldCloseHidden(1000, 1000 + HIDDEN_CLOSE_MS), true);
	});
});

describe("fix round 1", () => {
	it("a dropped open stream is reconnecting", () => {
		assert.equal(connectionState(0, null, true), "reconnecting");
		assert.equal(connectionState(0, null, false), "connecting");
		assert.equal(connectionState(1, null, true), "live");
		assert.equal(connectionState(2, null, true), "closed");
	});
	it("seen returns the same state when nothing is unseen", () => {
		const s = initialState();
		assert.equal(reduce(s, { type: "seen" }), s);
		const seen = reduce(run(s, [line(1)]), { type: "seen" });
		assert.equal(reduce(seen, { type: "seen" }), seen);
	});
	it("reset keeps paused and empties everything else", () => {
		const paused = run(initialState(), [line(1), { type: "pause" }, line(2)]);
		assert.deepEqual(reduce(paused, { type: "reset" }), { ...initialState(), paused: true, nextKey: 3 });
		assert.deepEqual(reduce(run(initialState(), [line(1)]), { type: "reset" }), { ...initialState(), nextKey: 2 });
	});
	it("gives up refreshing a session after three reopens in a row", () => {
		assert.equal(MAX_SESSION_REOPENS, 3);
		assert.equal(reconnectAction("session", true, 0), "refresh-then-reopen");
		assert.equal(reconnectAction("session", true, 2), "refresh-then-reopen");
		assert.equal(reconnectAction("session", true, 3), "none");
		assert.equal(reconnectAction("shutdown", true, 3), "browser");
	});
});

describe("sourceUses", () => {
	it("gives the filters each source has", () => {
		assert.deepEqual(sourceUses("access"), { host: true, status: true });
		assert.deepEqual(sourceUses("stream"), { host: true, status: true });
		assert.deepEqual(sourceUses("error"), { host: true, status: false });
		assert.deepEqual(sourceUses("tls"), { host: true, status: false });
		assert.deepEqual(sourceUses("backend"), { host: false, status: false });
	});
});

describe("isFollowing", () => {
	it("is true within the slack of the end", () => {
		assert.equal(isFollowing(1000, 576, 400), true);
		assert.equal(isFollowing(1000, 600, 400), true);
		assert.equal(isFollowing(1000, 575, 400), false);
	});

	it("is true for a container that does not scroll", () => {
		assert.equal(isFollowing(300, 0, 400), true);
	});
});

describe("newLineCount", () => {
	const rows = [
		{ key: 1, kind: "line", history: true },
		{ key: 2, kind: "divider" },
		{ key: 3, kind: "line" },
		{ key: 4, kind: "line" },
	];

	it("counts the live lines from a key on, not history lines or dividers", () => {
		assert.equal(newLineCount(rows, 1), 2);
		assert.equal(newLineCount(rows, 4), 1);
		assert.equal(newLineCount(rows, 5), 0);
	});
});

describe("serverNoteId", () => {
	it("maps a waiting or off state to its text", () => {
		assert.equal(serverNoteId({ state: "waiting" }), "monitoring.live.note.waiting");
		assert.equal(serverNoteId({ state: "off", reason: "files-off" }), "monitoring.live.off.files");
		assert.equal(serverNoteId({ state: "off", reason: "tls-off" }), "monitoring.live.off.tls");
		assert.equal(serverNoteId({ state: "off", reason: "access-off" }), "monitoring.live.off.access");
	});

	it("has no note for a live or rotated state, an unknown reason or no state", () => {
		assert.equal(serverNoteId({ state: "live" }), null);
		assert.equal(serverNoteId({ state: "rotated" }), null);
		assert.equal(serverNoteId({ state: "off", reason: "other" }), null);
		assert.equal(serverNoteId(undefined), null);
	});
});

describe("offReasonId", () => {
	it("maps a source reason to its text and falls back to the files text", () => {
		assert.equal(offReasonId("files-off"), "monitoring.live.off.files");
		assert.equal(offReasonId("tls-off"), "monitoring.live.off.tls");
		assert.equal(offReasonId("access-off"), "monitoring.live.off.access");
		assert.equal(offReasonId(undefined), "monitoring.live.off.files");
	});
});

describe("emptyMessageId", () => {
	it("counts hidden local lines as a filter", () => {
		assert.equal(emptyMessageId({ source: "error", hidesLocal: true }), "monitoring.live.empty.filtered");
		assert.equal(emptyMessageId({ source: "error", hidesLocal: false }), "monitoring.live.empty");
	});
	it("says no lines yet without a filter", () => {
		assert.equal(emptyMessageId({ source: "access", q: " ", host: "", status: [] }), "monitoring.live.empty");
	});

	it("ignores a filter the source does not have", () => {
		assert.equal(emptyMessageId({ source: "error", q: "", host: "", status: ["5xx"] }), "monitoring.live.empty");
		assert.equal(
			emptyMessageId({ source: "backend", q: "", host: "proxy-1", status: [] }),
			"monitoring.live.empty",
		);
		assert.equal(
			emptyMessageId({ source: "error", q: "", host: "proxy-1", status: [] }),
			"monitoring.live.empty.filtered",
		);
	});

	it("says no lines match with any filter", () => {
		assert.equal(
			emptyMessageId({ source: "access", q: "x", host: "", status: [] }),
			"monitoring.live.empty.filtered",
		);
		assert.equal(
			emptyMessageId({ source: "access", q: "", host: "proxy-1", status: [] }),
			"monitoring.live.empty.filtered",
		);
		assert.equal(
			emptyMessageId({ source: "access", q: "", host: "", status: ["4xx"] }),
			"monitoring.live.empty.filtered",
		);
	});
});

describe("liveHostGroups", () => {
	const hosts = {
		proxy: [
			{ id: 3, domainNames: ["a.example.com", "b.example.com"] },
			{ id: 4, domainNames: [] },
		],
		redirection: [{ id: 1, domainNames: ["r.example.com"] }],
		dead: undefined,
		streams: [
			{ id: 7, incomingPort: 3306 },
			{ id: 2, incomingPort: 25 },
		],
	};

	it("lists the hosts by first domain name with the host key and the number of other names", () => {
		const groups = liveHostGroups({ source: "access", ...hosts });
		assert.deepEqual(
			groups.map((g) => g.key),
			["proxy", "redirection"],
		);
		assert.deepEqual(groups[0], {
			key: "proxy",
			labelKey: "proxy-hosts",
			options: [{ value: "proxy-3", label: "a.example.com", extra: 1 }],
		});
		assert.deepEqual(groups[1].options, [{ value: "redirection-1", label: "r.example.com", extra: 0 }]);
	});

	it("lists the streams by incoming port for the stream source", () => {
		assert.deepEqual(liveHostGroups({ source: "stream", ...hosts }), [
			{
				key: "stream",
				labelKey: "streams",
				options: [
					{ value: "stream-2", label: "25", extra: 0 },
					{ value: "stream-7", label: "3306", extra: 0 },
				],
			},
		]);
	});

	it("is empty before the lists load", () => {
		assert.deepEqual(liveHostGroups({ source: "access" }), []);
		assert.deepEqual(liveHostGroups({ source: "stream" }), []);
	});
});

describe("lineRowCount", () => {
	it("counts line rows, not dividers", () => {
		assert.equal(lineRowCount([{ kind: "line" }, { kind: "divider" }, { kind: "line" }]), 2);
		assert.equal(lineRowCount([]), 0);
	});
});

describe("final review: a reconnect the server answers with history", () => {
	const shown = (s) => s.rows.map((r) => r.divider ?? r.raw);
	it("a history line after live starts the view over", () => {
		const s = run(initialState(), [
			line(1, { history: true }),
			{ type: "live" },
			line(2, { history: true }),
			{ type: "live" },
		]);
		assert.deepEqual(shown(s), ["line 2", "opened"]);
	});
	it("a second live adds no second opened divider (gap resume)", () => {
		const s = run(initialState(), [
			line(1, { history: true }),
			{ type: "live" },
			{ type: "gap" },
			{ type: "live" },
		]);
		assert.deepEqual(shown(s), ["line 1", "opened", "gap"]);
	});
	it("an empty first history still marks the view opened", () => {
		const s = run(initialState(), [{ type: "live" }, line(1, { history: true }), { type: "live" }]);
		assert.deepEqual(shown(s), ["line 1", "opened"]);
	});
	it("the fresh start keeps paused and drops what was held back", () => {
		const s = run(initialState(), [
			line(1, { history: true }),
			{ type: "live" },
			{ type: "pause" },
			line(2, { history: true }),
		]);
		assert.equal(s.paused, true);
		assert.deepEqual(s.rows, []);
		assert.deepEqual(
			s.pending.map((r) => r.raw),
			["line 2"],
		);
	});
	it("resumed lines after live append as before", () => {
		const s = run(initialState(), [line(1, { history: true }), { type: "live" }, line(2), line(3)]);
		assert.deepEqual(shown(s), ["line 1", "opened", "line 2", "line 3"]);
	});
});

describe("fixedHostOptions", () => {
	it("offers Default site and Admin UI only on the access log, where the server can match them", () => {
		assert.deepEqual(fixedHostOptions("access"), [
			{ value: "default", labelKey: "monitoring.live.host.default" },
			{ value: "npmpro", labelKey: "monitoring.live.host.admin" },
		]);
		for (const source of ["error", "tls", "stream", "backend"]) {
			assert.deepEqual(fixedHostOptions(source), []);
		}
	});
});

describe("final review: keys across a reset", () => {
	it("never shows the rows of another stream: a stream line has no host the access columns could show", () => {
		const state = run(initialState(), [line(1, { fields: { ip: "192.168.1.5" } }), { type: "pause" }]);
		const snapshot = {
			url: "/a",
			state,
			connection: "live",
			closedReason: undefined,
			serverState: { state: "off" },
		};
		assert.equal(snapshotFor(snapshot, "/a"), snapshot);
		const next = snapshotFor(snapshot, "/b");
		assert.deepEqual(next, {
			url: "/b",
			state: { ...initialState(), paused: true, nextKey: 2 },
			connection: "connecting",
		});
		assert.equal(snapshotFor(snapshot, null).connection, "closed");
	});
	it("reset keeps the keys rising", () => {
		const first = run(initialState(), [line(1)]);
		const next = run(first, [{ type: "reset" }, line(2)]);
		assert.ok(next.rows[0].key > first.rows[0].key);
	});
	it("a history restart keeps the keys rising", () => {
		const s = run(initialState(), [line(1, { history: true }), { type: "live" }, line(2, { history: true })]);
		assert.deepEqual(
			s.rows.map((r) => r.key),
			[3],
		);
	});
});
