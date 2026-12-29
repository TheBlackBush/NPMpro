import assert from "node:assert/strict";
import { describe, it } from "node:test";
import errs from "../lib/error.js";
import { parseLiveLogQuery } from "../lib/logs/query.js";

const parse = (query) => parseLiveLogQuery(query, { historyMax: 200 });
const isRefused = (query) => {
	try {
		parse(query);
		return false;
	} catch (error) {
		return error instanceof errs.ValidationError;
	}
};

describe("parseLiveLogQuery", () => {
	it("defaults", () => {
		assert.deepEqual(parse({ source: "access" }), {
			source: "access",
			redact: true,
			hideLocal: true,
			history: 200,
		});
	});

	it("source is required and one of the list", () => {
		assert.ok(isRefused({}));
		assert.ok(isRefused({ source: "nope" }));
		assert.ok(isRefused({ source: "nginx" }));
		for (const source of ["access", "error", "stream", "tls", "backend"]) {
			assert.equal(parse({ source }).source, source);
		}
	});

	it("the backend source takes only q and history", () => {
		assert.deepEqual(parse({ source: "backend", q: " boom ", history: "5" }), {
			source: "backend",
			q: "boom",
			redact: true,
			hideLocal: true,
			history: 5,
		});
		for (const extra of [
			{ host: "npmpro" },
			{ host: "proxy-1" },
			{ status: "2xx" },
			{ redact: "0" },
			{ redact: "1" },
			{ hide_local: "0" },
			{ hide_local: "1" },
		]) {
			assert.ok(isRefused({ source: "backend", ...extra }), JSON.stringify(extra));
		}
	});

	it("the error is public", () => {
		assert.throws(
			() => parse({}),
			(error) => error.public === true && error.status === 400,
		);
	});

	it("host keys", () => {
		for (const host of ["proxy-1", "redirection-12", "dead-3", "default", "npmpro"]) {
			assert.equal(parse({ source: "access", host }).host, host);
		}
		for (const host of ["proxy-0", "proxy-", "proxy-01", "proxy-12345678901", "backend", "other", "proxy-1x"]) {
			assert.ok(isRefused({ source: "access", host }));
		}
	});

	it("a host key of the wrong kind for the source is refused", () => {
		assert.equal(parse({ source: "stream", host: "stream-3" }).host, "stream-3");
		for (const host of ["proxy-1", "redirection-1", "dead-1", "default", "npmpro"]) {
			assert.ok(isRefused({ source: "stream", host }));
		}
		for (const source of ["access", "error", "tls"]) {
			assert.ok(isRefused({ source, host: "stream-3" }));
			for (const host of ["proxy-1", "redirection-1", "dead-1", "default", "npmpro"]) {
				assert.equal(parse({ source, host }).host, host);
			}
		}
	});

	it("q with regex characters stays plain text", () => {
		for (const q of [".*", "a+b", "(x", "[a-z]", "\\d"]) {
			assert.equal(parse({ source: "access", q }).q, q);
		}
	});

	it("status is a deduplicated list of classes", () => {
		assert.deepEqual(parse({ source: "access", status: "4xx,5xx,4xx" }).status, ["4xx", "5xx"]);
		assert.deepEqual(parse({ source: "stream", status: "other" }).status, ["other"]);
		assert.ok(isRefused({ source: "access", status: "6xx" }));
		assert.ok(isRefused({ source: "access", status: "2xx,,3xx" }));
		assert.ok(isRefused({ source: "access", status: "" }));
	});

	it("status is refused for error and tls", () => {
		assert.ok(isRefused({ source: "error", status: "5xx" }));
		assert.ok(isRefused({ source: "tls", status: "5xx" }));
	});

	it("q is trimmed, empty means no filter, 200 characters at most", () => {
		assert.equal(parse({ source: "access", q: "  abc " }).q, "abc");
		assert.equal("q" in parse({ source: "access", q: "   " }), false);
		assert.equal("q" in parse({ source: "access", q: "" }), false);
		assert.equal(parse({ source: "access", q: "a".repeat(200) }).q.length, 200);
		assert.ok(isRefused({ source: "access", q: "a".repeat(201) }));
	});

	it("hide_local is 1 or 0", () => {
		assert.equal(parse({ source: "access", hide_local: "0" }).hideLocal, false);
		assert.equal(parse({ source: "access", hide_local: "1" }).hideLocal, true);
		assert.ok(isRefused({ source: "access", hide_local: "false" }));
		assert.ok(isRefused({ source: "access", hide_local: "" }));
	});

	it("redact is 1 or 0", () => {
		assert.equal(parse({ source: "access", redact: "0" }).redact, false);
		assert.equal(parse({ source: "access", redact: "1" }).redact, true);
		assert.ok(isRefused({ source: "access", redact: "true" }));
		assert.ok(isRefused({ source: "access", redact: "2" }));
	});

	it("history is an integer from 0 to the setting", () => {
		assert.equal(parse({ source: "access", history: "0" }).history, 0);
		assert.equal(parse({ source: "access", history: "200" }).history, 200);
		assert.equal(parseLiveLogQuery({ source: "access" }, { historyMax: 50 }).history, 50);
		assert.ok(isRefused({ source: "access", history: "201" }));
		assert.ok(isRefused({ source: "access", history: "-1" }));
		assert.ok(isRefused({ source: "access", history: "1.5" }));
		assert.ok(isRefused({ source: "access", history: "abc" }));
		assert.ok(isRefused({ source: "access", history: "" }));
	});

	it("unknown parameters and repeated parameters are refused", () => {
		assert.ok(isRefused({ source: "access", extra: "1" }));
		assert.ok(isRefused({ source: ["access", "error"] }));
		assert.ok(isRefused({ source: "access", q: ["a", "b"] }));
		assert.ok(isRefused({ source: "access", host: { a: "b" } }));
	});
});
