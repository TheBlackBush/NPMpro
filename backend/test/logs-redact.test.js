import assert from "node:assert/strict";
import { it } from "node:test";
import { cleanLine, LINE_MAX } from "../lib/logs/clean.js";
import { createLineFilter } from "../lib/logs/filter.js";
import { fieldsOf } from "../lib/logs/parse-live.js";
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

// Lines that pass LINE_MAX are cut before they are redacted: the redaction must still hide every value in the part
// that is kept, whatever the format, and the shown line must be the same through the history (the raw line) and the
// ring (the line the tailer already cleaned and cut).
const JSON_KEYS = {
	time_local: "01/Dec/2026:12:04:30 +0000",
	host: "app.example.com",
	remote_addr: "203.0.113.7",
	request_time: "0.001",
	request: "GET /a?token=REQSECRET HTTP/1.1",
	status: "200",
	bytes_sent: "12",
	http_referer: "https://u:p@ref.example/x?token=REFSECRET",
};
// a user agent full of characters that escape=json expands, after the referrer
const longJson = (extra = {}) =>
	JSON.stringify({ ...JSON_KEYS, ...extra, http_user_agent: `"${"\u0001".repeat(3000)}` }).replace(
		"}",
		`,"remote_user":"-"}`,
	);

const both = (source, text, options) => {
	const history = redactLine(source, text, options);
	if (redactLine(source, cleanLine(text), options) !== history) {
		throw new Error("the ring path shows another line");
	}
	return history;
};

it("a cut JSON access line still hides the referrer, the query and the userinfo", () => {
	const text = longJson();
	assert.ok(text.length > 18000);
	const out = both("access", text, { redact: true });
	assert.ok(out.includes('"http_referer":"[hidden]"'));
	assert.ok(!out.includes("REFSECRET") && !out.includes("REQSECRET") && !out.includes("u:p@"));
	assert.ok(out.endsWith(" [cut]"));
	const plain = both("access", text, { redact: false });
	assert.ok(!plain.includes("u:p@"));
	assert.ok(plain.includes("REFSECRET"));
	const filter = createLineFilter({ source: "access", q: "refsecret" });
	assert.equal(filter({ raw: out, fields: fieldsOf("access", out) }), false);
});

it("a JSON access line cut inside the referrer or the request hides the rest of the value", () => {
	const referrer = JSON.stringify({ ...JSON_KEYS, http_referer: `https://ref.example/x?t=${"R".repeat(20000)}` });
	const out = both("access", referrer, { redact: true });
	assert.ok(!out.includes("RRR") && out.includes('"http_referer":"[hidden] [cut]'));
	const request = JSON.stringify({ ...JSON_KEYS, request: `GET /a?t=${"Q".repeat(20000)} HTTP/1.1` });
	assert.ok(!both("access", request, { redact: true }).includes("QQQ"));
	const user = JSON.stringify({ ...JSON_KEYS, http_referer: `https://${"u".repeat(20000)}:p@r.example/` });
	assert.ok(!both("access", user, { redact: false }).includes("uuuu"));
});

it("a cut error or TLS line hides the request, the upstream and the referrer up to the cut", () => {
	const head = `2026/12/01 12:00:00 [error] 1#1: *5 ${"m".repeat(16000)}, client: 1.2.3.4, server: a.example`;
	for (const tail of [
		`, request: "GET /a?k=SECRET${"x".repeat(1000)} HTTP/1.1", host: "a.example"`,
		`, request: "GET / HTTP/1.1", upstream: "http://u:p@10.0.0.2/a?k=SECRET${"x".repeat(1000)}", host: "a"`,
		`, request: "GET / HTTP/1.1", host: "a", referrer: "https://u:p@r.example/?k=SECRET${"x".repeat(1000)}"`,
	]) {
		for (const source of ["error", "tls"]) {
			const out = both(source, `${head}${tail}`, { redact: true });
			assert.ok(!out.includes("SECRET") && !out.includes("u:p@"), tail.slice(0, 40));
			assert.ok(out.endsWith(" [cut]"));
			assert.ok(!both(source, `${head}${tail}`, { redact: false }).includes("u:p@"));
		}
	}
});

it("a raw quote in an error line's upstream or referrer does not end the hidden part", () => {
	const line =
		// biome-ignore lint/security/noSecrets: a log line sample, not a secret
		'2026/12/01 12:00:00 [error] 1#1: *5 x, client: 1.2.3.4, server: a.example, request: "GET /a HTTP/1.1", upstream: "http://10.0.0.2/a"b?k=SECRET1", host: "a.example", referrer: "https://r/?a"b=SECRET2"';
	const out = redactLine("error", line, { redact: true });
	assert.ok(!out.includes("SECRET1") && !out.includes("SECRET2"));
	assert.ok(out.includes('host: "a.example", referrer: "[hidden]"'));
});

it("a classic access line with an empty host still hides its referrer", () => {
	const line =
		'[01/Dec/2026:12:04:30 +0000]  203.0.113.7 0.001 "GET /a?t=SECRET1 HTTP/1.1" 400 12 "https://r/?x=SECRET2" "curl/8" "-"';
	const out = redactLine("access", line, { redact: true });
	assert.ok(!out.includes("SECRET1") && !out.includes("SECRET2"));
	assert.ok(out.includes('400 12 "[hidden]" "curl/8"'));
});

it("a request with a long method or text after the protocol keeps no query", () => {
	const method = CLASSIC.replace("GET /a?token=s3cret HTTP/2.0", `${"M".repeat(40)} /a?token=s3cret HTTP/2.0`);
	const after = CLASSIC.replace("GET /a?token=s3cret HTTP/2.0", "GET /a?x=1 HTTP/1.1 more?token=s3cret");
	for (const line of [method, after]) {
		assert.ok(!redactLine("access", line, { redact: true }).includes("s3cret"));
		const json = JSON.stringify({ request: line.split('"')[1] });
		assert.ok(!redactLine("access", json, { redact: true }).includes("s3cret"));
		assert.ok(
			!redactLine("error", `x, request: "${line.split('"')[1]}", host: "h"`, { redact: true }).includes("s3cret"),
		);
	}
});

it("URL credentials are removed anywhere in the line", () => {
	const line = CLASSIC.replace('"curl/8"', '"bot (+http://bob:pw@bot.example/)"');
	assert.ok(!redactLine("access", line, { redact: false }).includes("bob:pw@"));
	const json = JSON.stringify({ ...JSON_KEYS, http_user_agent: "bot (+http://bob:pw@bot.example/)" });
	assert.ok(!redactLine("access", json, { redact: false }).includes("bob:pw@"));
	assert.ok(
		!redactLine("error", 'x, client: 1.2.3.4, message "ftp://bob:pw@f.example"', { redact: false }).includes(
			"bob:pw@",
		),
	);
});

it("hostile 256 KiB JSON and error lines are redacted under 200 ms", () => {
	const lines = [
		`{"request":"GET /a?t=1 ${'\\"'.repeat(131072)}`,
		`{${'"http_referer":"'.repeat(16384)}`,
		`{"a":"${'\\\\"'.repeat(87381)}`,
		`x${', request: "'.repeat(18724)}`,
		`x, request: "GET /?a ${'"'.repeat(262144)}`,
		`x${', referrer: "a'.repeat(17476)}`,
		`x ${"http://".repeat(37449)}`,
		`[01/Dec/2026:12:04:30 +0000]${" a".repeat(131072)}`,
	];
	for (const text of lines) {
		for (const source of ["access", "error", "tls"]) {
			for (const redact of [true, false]) {
				const start = performance.now();
				redactLine(source, text, { redact });
				assert.ok(performance.now() - start < 200, `${source} ${text.slice(0, 20)} took too long`);
			}
		}
	}
});
