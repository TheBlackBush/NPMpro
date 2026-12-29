import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createLineFilter, isHiddenLine, lineClasses, statusClass } from "../lib/logs/filter.js";

const access = (hostId, status = 200, raw = "line") => ({ raw, fields: { hostId, status } });

describe("statusClass", () => {
	it("maps the classes", () => {
		assert.equal(statusClass(200), "2xx");
		assert.equal(statusClass(302), "3xx");
		assert.equal(statusClass(404), "4xx");
		assert.equal(statusClass(503), "5xx");
		assert.equal(statusClass(101), "other");
		assert.equal(statusClass(600), "other");
	});
});

describe("host filter, access", () => {
	it("all hosts leaves out npmpro", () => {
		const f = createLineFilter({ source: "access" });
		assert.equal(f(access("proxy-1")), true);
		assert.equal(f(access("default")), true);
		assert.equal(f(access("npmpro")), false);
	});

	it("a line without a host id matches only all hosts", () => {
		assert.equal(createLineFilter({ source: "access" })(access(undefined)), true);
		assert.equal(createLineFilter({ source: "access", host: "proxy-1" })(access(undefined)), false);
		assert.equal(createLineFilter({ source: "access", host: "npmpro" })(access(undefined)), false);
	});

	it("a chosen host shows only its lines, npmpro only the admin UI", () => {
		const f = createLineFilter({ source: "access", host: "proxy-1" });
		assert.equal(f(access("proxy-1")), true);
		assert.equal(f(access("proxy-2")), false);
		const admin = createLineFilter({ source: "access", host: "npmpro" });
		assert.equal(admin(access("npmpro")), true);
		assert.equal(admin(access("proxy-1")), false);
		assert.equal(createLineFilter({ source: "access", host: "default" })(access("default")), true);
	});

	it("an unparsed line passes only without a host and a status", () => {
		const raw = { raw: "garbage" };
		assert.equal(createLineFilter({ source: "access" })(raw), true);
		assert.equal(createLineFilter({ source: "access", host: "proxy-1" })(raw), false);
		assert.equal(createLineFilter({ source: "access", status: ["2xx"] })(raw), false);
	});
});

describe("host filter, stream", () => {
	it("matches the stream id", () => {
		const f = createLineFilter({ source: "stream", host: "stream-3" });
		assert.equal(f({ raw: "x", fields: { streamId: "stream-3", status: 200 } }), true);
		assert.equal(f({ raw: "x", fields: { streamId: "stream-4", status: 200 } }), false);
		assert.equal(f({ raw: "x" }), false);
		assert.equal(
			createLineFilter({ source: "stream" })({ raw: "x", fields: { streamId: "stream-4", status: 200 } }),
			true,
		);
	});
});

describe("host filter, error and tls", () => {
	const names = ["App.Example.com", "www.example.com"];
	const line = (text) => ({ raw: text });
	it("matches server and host parts by exact name, ignoring case", () => {
		for (const source of ["error", "tls"]) {
			const f = createLineFilter({ source, host: "proxy-1", hostNames: names });
			assert.equal(
				f(
					line(
						'2026/12/01 [error] 1#1: *1 x, client: 1.2.3.4, server: app.example.com, request: "GET / HTTP/1.1", host: "app.example.com"',
					),
				),
				true,
			);
			assert.equal(f(line('x, server: _, request: "GET /", host: "WWW.example.com"')), true);
			assert.equal(f(line('x, server: _, request: "GET /", host: "www.example.com:443"')), true);
			assert.equal(f(line("x, server: www.example.com")), true);
			assert.equal(f(line('x, server: other.example.com, host: "other.example.com"')), false);
			assert.equal(f(line("x, server: sub.app.example.com")), false);
			assert.equal(f(line('x, server: app.example.com.evil.org, host: "app.example.com.evil.org"')), false);
			assert.equal(f(line("no host info app.example.com")), false);
		}
	});

	it("no host chosen shows every line; a host without names shows none", () => {
		assert.equal(createLineFilter({ source: "error" })(line("anything")), true);
		assert.equal(
			createLineFilter({ source: "error", host: "proxy-1", hostNames: [] })(line("server: a.com")),
			false,
		);
	});
});

describe("status filter", () => {
	it("keeps the chosen classes", () => {
		const f = createLineFilter({ source: "access", status: ["4xx", "5xx"] });
		assert.equal(f(access("proxy-1", 404)), true);
		assert.equal(f(access("proxy-1", 502)), true);
		assert.equal(f(access("proxy-1", 200)), false);
		const s = createLineFilter({ source: "stream", status: ["other"] });
		assert.equal(s({ raw: "x", fields: { streamId: "stream-1", status: 200 } }), false);
		assert.equal(s({ raw: "x", fields: { streamId: "stream-1", status: 700 } }), true);
	});
});

describe("text filter", () => {
	it("is a case-insensitive substring of the raw line", () => {
		const f = createLineFilter({ source: "access", q: "HeLLo" });
		assert.equal(f({ raw: "say hello there" }), true);
		assert.equal(f({ raw: "nothing" }), false);
	});

	it("runs on the redacted line: a hidden value never matches", () => {
		const raw = redacted("GET /a?token=secret HTTP/1.1");
		const f = createLineFilter({ source: "access", q: "secret" });
		assert.equal(f({ raw }), false);
		assert.equal(createLineFilter({ source: "access", q: "[hidden]" })({ raw }), true);
	});

	it("regex characters match only as plain text", () => {
		const hit = (q, raw) => createLineFilter({ source: "access", q })({ raw });
		assert.equal(hit(".*", "abc"), false);
		assert.equal(hit(".*", "a.*b"), true);
		assert.equal(hit("a+b", "aab"), false);
		assert.equal(hit("a+b", "xa+b"), true);
		assert.equal(hit("(x", "(x)"), true);
		assert.equal(hit("(x", "x"), false);
	});

	it("combines with the other filters", () => {
		const f = createLineFilter({ source: "access", host: "proxy-1", status: ["2xx"], q: "abc" });
		assert.equal(f({ raw: "abc", fields: { hostId: "proxy-1", status: 200 } }), true);
		assert.equal(f({ raw: "xyz", fields: { hostId: "proxy-1", status: 200 } }), false);
	});
});

const QUERY = /\?.*? /u;
function redacted(request) {
	return `[01/Dec/2026:12:04:30 +0000] a.example.com 1.2.3.4 0.001 "${request.replace(QUERY, "?[hidden] ")}" 200 1`;
}

describe("hidden clients", () => {
	const LOCAL = ["local"];
	const BOTH = ["local", "tailscale"];
	const hidden = (source, raw, fields, hide = BOTH) => isHiddenLine(lineClasses(source, raw, fields), hide);
	const error = (client, request = "GET / HTTP/1.1") =>
		`2026/12/29 10:00:00 [error] 1#1: *1 connect() failed, client: ${client}, server: a.example.com, request: "${request}", host: "a.example.com"`;

	it("access and stream lines go by their client field", () => {
		for (const source of ["access", "stream"]) {
			assert.equal(hidden(source, "x", { ip: "192.168.1.5" }), true);
			assert.equal(hidden(source, "x", { ip: "100.64.1.5" }), true);
			assert.equal(hidden(source, "x", { ip: "100.64.1.5" }, LOCAL), false);
			assert.equal(hidden(source, "x", { ip: "192.168.1.5" }, []), false);
			assert.equal(hidden(source, "x", { ip: "8.8.8.8" }), false);
			assert.equal(hidden(source, "x", { ip: null }), false);
			assert.equal(hidden(source, "not parsed", undefined), false);
			assert.equal(hidden(source, "x", { ip: "unix:" }), false);
		}
	});

	it("error and TLS lines go by the client they name, a line without one stays", () => {
		for (const source of ["error", "tls"]) {
			assert.equal(hidden(source, error("192.168.1.5")), true);
			assert.equal(hidden(source, error("fd00::5")), true);
			assert.equal(hidden(source, error("8.8.8.8")), false);
			assert.equal(hidden(source, error("unix:")), false);
			assert.equal(hidden(source, "2026/12/29 10:00:00 [notice] 1#1: signal process started"), false);
		}
	});

	it("an address a visitor writes into the request does not hide the line", () => {
		assert.equal(hidden("error", error("8.8.8.8", "GET /, client: 10.0.0.1, HTTP/1.1")), false);
		assert.equal(
			hidden(
				"error",
				`2026/12/29 10:00:00 [error] 1#1: *1 open() "/x, client: 10.0.0.1, y" failed, client: 8.8.8.8, server: a`,
			),
			false,
		);
		// nginx cut the line before its own client field: only the forged one is left
		const long = `2026/12/29 10:00:00 [error] 1#1: *1 open() "/, client: 10.0.0.1, ${"a".repeat(2048)}`.slice(
			0,
			2047,
		);
		assert.equal(hidden("error", long), false);
	});
});

describe("hidden clients: a closed keepalive connection", () => {
	const closed = (text) => `2026/12/28 23:56:16 [info] 7432#7432: *1638 ${text}`;

	it("goes by the client nginx names without a colon", () => {
		for (const source of ["error", "tls"]) {
			assert.deepEqual(lineClasses(source, closed("client 10.100.40.45 closed keepalive connection")), ["local"]);
			assert.deepEqual(lineClasses(source, closed("client fd7a:115c:a1e0::5 closed keepalive connection")), [
				"tailscale",
			]);
			assert.deepEqual(lineClasses(source, closed("client 81.2.69.142 closed keepalive connection")), [null]);
		}
	});

	it("does not take the same words from inside a line", () => {
		const forged = closed(
			'open() "/client 10.0.0.1 closed keepalive connection" failed (2: No such file or directory)',
		);
		assert.deepEqual(lineClasses("error", forged), []);
		assert.deepEqual(lineClasses("error", `${forged}, client: 81.2.69.142, server: a.test`), [null]);
	});
});

describe("hidden clients: UDP stream errors and the byte length of a line", () => {
	const LOCAL = ["local"];
	const BOTH = ["local", "tailscale"];
	const hidden = (source, raw, fields, hide = BOTH) => isHiddenLine(lineClasses(source, raw, fields), hide);
	const udp = (client) =>
		`2026/12/29 10:00:00 [error] 1#1: *1 recv() failed (111: Connection refused) while proxying connection, udp client: ${client}, server: 0.0.0.0:53, upstream: "10.0.0.2:53"`;

	it("a UDP stream error line goes by its udp client", () => {
		assert.equal(hidden("error", udp("192.168.1.5")), true);
		assert.equal(hidden("error", udp("100.64.1.5")), true);
		assert.equal(hidden("error", udp("100.64.1.5"), undefined, LOCAL), false);
		assert.equal(hidden("error", udp("8.8.8.8")), false);
	});

	it("a public udp client keeps the line when a forged client field names a hidden address", () => {
		const forged = `2026/12/29 10:00:00 [error] 1#1: *1 x, udp client: 8.8.8.8, server: 0.0.0.0:53, path: "/, client: 10.0.0.1"`;
		assert.equal(hidden("error", forged), false);
	});

	it("a given byte length replaces the length of the text", () => {
		const text = `2026/12/29 10:00:00 [error] 1#1: *1 open() "/, client: 10.0.0.1, x" failed, client: 192.168.1.5, server: a`;
		assert.deepEqual(lineClasses("error", text, undefined), ["local", "local"]);
		assert.deepEqual(lineClasses("error", text, undefined, 2047), []);
		assert.deepEqual(lineClasses("error", text, undefined, 1000), ["local", "local"]);
	});
});
