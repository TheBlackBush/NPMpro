import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createLineFilter, statusClass } from "../lib/logs/filter.js";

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
