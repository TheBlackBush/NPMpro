import assert from "node:assert/strict";
import { it } from "node:test";
import { LINE_MAX } from "../lib/logs/clean.js";
import { HIDDEN, redactLine, redactTarget } from "../lib/logs/redact.js";

const CLASSIC =
	'[01/Dec/2026:12:04:30 +0000] app.example.com 203.0.113.7 0.001 "GET /a?token=s3cret HTTP/2.0" 200 12 "https://ref.example/?code=abc" "curl/8" "-" 1';

it("exports the marker", () => {
	assert.equal(HIDDEN, "[hidden]");
});

it("classic access: query and referrer hidden, the rest kept", () => {
	const out = redactLine("access", CLASSIC, { redact: true });
	assert.ok(out.includes('"GET /a?[hidden] HTTP/2.0"'));
	assert.ok(out.includes('"[hidden]"'));
	assert.ok(!out.includes("s3cret") && !out.includes("code=abc"));
	assert.ok(out.includes('"curl/8"'));
});

it("a '-' referrer stays '-'", () => {
	const line = CLASSIC.replace('"https://ref.example/?code=abc"', '"-"');
	const out = redactLine("access", line, { redact: true });
	assert.ok(out.includes('200 12 "-" "curl/8"'));
});

it("userinfo is removed even with redact off", () => {
	const line = CLASSIC.replace("GET /a?token=s3cret", "GET http://bob:pw@x.example/a?token=s3cret");
	const out = redactLine("access", line, { redact: false });
	assert.ok(!out.includes("bob:pw@"));
	assert.ok(out.includes("token=s3cret"));
	assert.ok(out.includes("code=abc"));
});

it("classic access: escaped quote, backslash and multi-byte characters in request and referrer", () => {
	const line =
		// biome-ignore lint/security/noSecrets: a log line sample, not a secret
		'[01/Dec/2026:12:04:30 +0000] app.example.com 203.0.113.7 0.001 "GET /é😀\\"x?a=\\"b\\\\ HTTP/1.1" 200 12 "https://r/ü?t=\\"1" "ua é" "-" 1';
	const out = redactLine("access", line, { redact: true });
	// biome-ignore lint/security/noSecrets: a log line sample, not a secret
	assert.ok(out.includes('"GET /é😀\\"x?[hidden] HTTP/1.1"'));
	assert.ok(out.includes('200 12 "[hidden]" "ua é"'));
	assert.ok(!out.includes("a=") && !out.includes("t="));
	assert.equal(redactLine("access", line, { redact: false }), line);
});

it("JSON access: request and http_referer redacted, key order kept, escapes survive", () => {
	const line = JSON.stringify({
		time: "x",
		request: 'GET /p?a="q\\" HTTP/1.1',
		http_referer: "https://r/?t=1",
		status: "200",
		ua: "é😀",
	});
	const out = redactLine("access", line, { redact: true });
	const parsed = JSON.parse(out);
	assert.deepEqual(Object.keys(parsed), ["time", "request", "http_referer", "status", "ua"]);
	assert.equal(parsed.request, "GET /p?[hidden] HTTP/1.1");
	assert.equal(parsed.http_referer, "[hidden]");
	assert.equal(parsed.ua, "é😀");
});

it("JSON access: quote, backslash and multi-byte characters stay valid with redact off", () => {
	// biome-ignore lint/security/noSecrets: a log line sample, not a secret
	const request = 'GET /é😀"\\x?a=1 HTTP/1.1';
	const line = JSON.stringify({ request, http_referer: "-", ua: "ü" });
	const parsed = JSON.parse(redactLine("access", line, { redact: false }));
	assert.equal(parsed.request, request);
	assert.equal(parsed.http_referer, "-");
	const hidden = JSON.parse(redactLine("access", line, { redact: true }));
	// biome-ignore lint/security/noSecrets: a log line sample, not a secret
	assert.equal(hidden.request, 'GET /é😀"\\x?[hidden] HTTP/1.1');
	assert.equal(hidden.http_referer, "-");
});

it("broken JSON falls back to the quoted-string path", () => {
	const out = redactLine("access", '{"request": "GET /a?t=1 HTTP/1.1", broken', { redact: true });
	assert.ok(!out.includes("t=1"));
});

it("error and TLS lines: request, upstream query and referrer", () => {
	const line =
		'2026/12/01 12:00:00 [error] 1#1: *5 connect() failed, client: 203.0.113.7, server: app.example.com, request: "GET /x?k=v HTTP/1.1", upstream: "http://u:p@10.0.0.2:8080/x?k=v", host: "app.example.com", referrer: "https://r/?t=1"';
	for (const source of ["error", "tls"]) {
		const out = redactLine(source, line, { redact: true });
		assert.ok(out.includes('request: "GET /x?[hidden] HTTP/1.1"'));
		assert.ok(out.includes('upstream: "http://10.0.0.2:8080/x?[hidden]"'));
		assert.ok(out.includes('referrer: "[hidden]"'));
		assert.ok(out.includes("client: 203.0.113.7"));
	}
	const off = redactLine("error", line, { redact: false });
	assert.ok(off.includes("k=v") && off.includes("t=1") && !off.includes("u:p@"));
});

it("stream lines pass unchanged", () => {
	assert.equal(redactLine("stream", "abc", { redact: true }), "abc");
});

it("an unparsable access line still loses quoted query strings", () => {
	assert.ok(!redactLine("access", 'garbage "GET /a?t=1 HTTP/1.1" more', { redact: true }).includes("t=1"));
});

it("redactTarget cuts at 2000", () => {
	assert.equal(redactTarget(`/${"a".repeat(3000)}`, true).length, 2000);
	assert.equal(redactTarget(`/${"a".repeat(3000)}`, false).length, 2000);
});

it("a huge line with an unterminated quote and many escaped quotes is redacted fast", () => {
	const hostile = `[01/Dec/2026:12:04:30 +0000] h 1.2.3.4 0.1 "GET /a?t=1 ${'\\"'.repeat(131072)}`;
	for (const source of ["access", "error", "tls"]) {
		const start = performance.now();
		const out = redactLine(source, hostile, { redact: true });
		assert.ok(performance.now() - start < 200, `${source} took too long`);
		assert.ok(out.length < LINE_MAX + 100); // the pipeline cuts again after the rewrite
	}
});

it("error line: a raw quote inside the request does not end the hidden part", () => {
	const line =
		// biome-ignore lint/security/noSecrets: a log line sample, not a secret
		'2026/12/01 12:00:00 [error] 1#1: *5 x, client: 1.2.3.4, server: a.example, request: "GET /a?x=1"y=2&secret=3 HTTP/1.1", host: "a.example"';
	const out = redactLine("error", line, { redact: true });
	assert.ok(!out.includes("y=2") && !out.includes("secret=3") && !out.includes("x=1"));
	assert.ok(out.includes('request: "GET /a?[hidden] HTTP/1.1", host: "a.example"'));
	const noProto = redactLine("tls", 'x, request: "GET /a?x=1"y=2", host: "h"', { redact: true });
	assert.ok(!noProto.includes("y=2") && noProto.includes('host: "h"'));
});

it("a method with a dash or digit is still redacted", () => {
	const line = CLASSIC.replace("GET /a?token=s3cret", "M-SEARCH /x?a=1");
	assert.ok(!redactLine("access", line, { redact: true }).includes("a=1"));
});

it("referrer userinfo is removed even with redact off", () => {
	const line = CLASSIC.replace("https://ref.example/", "https://bob:pw@ref.example/");
	const out = redactLine("access", line, { redact: false });
	assert.ok(!out.includes("bob:pw@") && out.includes("code=abc"));
	const err = redactLine("error", 'x, referrer: "http://u:p@r.example/?a=1"', { redact: false });
	assert.ok(!err.includes("u:p@") && err.includes("a=1"));
	const json = JSON.parse(
		redactLine("access", JSON.stringify({ http_referer: "http://u:p@r/ü?a=1" }), { redact: false }),
	);
	assert.equal(json.http_referer, "http://r/ü?a=1");
});

it("JSON access: a multi-byte referrer is hidden", () => {
	const out = JSON.parse(
		redactLine("access", JSON.stringify({ request: "GET / HTTP/1.1", http_referer: "https://ü.example/😀?t=1" }), {
			redact: true,
		}),
	);
	assert.equal(out.http_referer, "[hidden]");
});
