import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { compare, readExplain, unreadable } from "./crowdsec-explain-check.js";

const TLS = "2026/11/30 17:01:21 [info] 30#30: *29 handshake rejected while SSL handshaking, client: 203.0.113.9, server: 0.0.0.0:443";
const JSON_LINE = '{"time_local":"30/Nov/2026:16:44:18 +0000","status":"404"}';
const UNREAD = "some other line";
// as cscli 1.8.3 prints it: blocks in any order, a scenario overflow with an empty line
const TEXT = `line: ${TLS}
	├ s00-raw
	|	└ 🟢 crowdsecurity/non-syslog (+5 ~8)
	|		└ update evt.Line.Raw :  -> ${TLS}
	├ s01-parse
	|	├ 🔴 crowdsecurity/nginx-logs
	|	└ 🟢 TheBlackBush/npmpro-logs (+9 ~2)
	|		└ create evt.Meta.log_type : npmpro_tls-handshake
	|		└ create evt.Meta.source_ip : 203.0.113.9
	|		└ create evt.Meta.sub_type : rejected
	├-------- parser success 🟢
	├ Scenarios
		└ 🟢 TheBlackBush/npmpro-tls-probe

line: ${JSON_LINE}
	├ s01-parse
	|	└ 🟢 TheBlackBush/npmpro-logs (+9 ~2)
	|		├ create evt.Meta.source_ip : 127.0.0.1
	|		└ create evt.Meta.http_status : 200
	├ s02-enrich
	|	└ 🟢 crowdsecurity/http-logs (~1)
	|		└ update evt.Meta.http_status : 200 -> 404
	└-------- parser success, ignored by whitelist (private ipv4/ipv6 ip/ranges) 🟢

line: ${UNREAD}
	├ s01-parse
	|	└ 🔴 TheBlackBush/npmpro-logs
	└-------- parser failure 🔴

line: 
	├ s00-enrich
	└-------- parser success 🟢
`;

it("reads the fields of every block, the last value of an updated one, and a whitelisted line as parsed", () => {
	const lines = readExplain(TEXT);
	assert.equal(lines.size, 3);
	assert.deepEqual(lines.get(TLS), {
		parsed: true,
		meta: { log_type: "npmpro_tls-handshake", source_ip: "203.0.113.9", sub_type: "rejected" },
	});
	assert.deepEqual(lines.get(JSON_LINE), { parsed: true, meta: { source_ip: "127.0.0.1", http_status: "404" } });
	assert.equal(lines.get(UNREAD).parsed, false);
});

it("names a wrong field, an unread line and a line without an answer", () => {
	const sample = (line, want, file = "tls.log") => ({ file, line, want });
	const outputs = { "tls.log": TEXT };
	assert.deepEqual(compare([sample(TLS, { sub_type: "rejected", source_ip: "203.0.113.9" })], outputs), []);
	assert.deepEqual(compare([sample(TLS, { sub_type: "closed", tls_error: "" })], outputs), [
		`tls.log: sub_type is "rejected", expected "closed": ${TLS}`,
	]);
	assert.deepEqual(compare([sample(UNREAD, {})], outputs), [`tls.log: no parser reads this line: ${UNREAD}`]);
	assert.deepEqual(compare([sample("missing", {})], outputs), ["tls.log: cscli explain printed nothing for: missing"]);
});

it("names an output without any line block as a problem of the tool, not of the parser", () => {
	const samples = [{ file: "tls.log", line: TLS, want: {} }, { file: "error.log", line: TLS, want: {} }];
	// a failed cscli (login error, wrong type) and a changed output format
	const outputs = { "tls.log": "level=fatal msg=\"unable to authenticate\"\n", "error.log": "Parsers: nothing\n" };
	assert.deepEqual(unreadable(outputs), ["tls.log", "error.log"]);
	assert.deepEqual(compare(samples, outputs), []);
	assert.deepEqual(unreadable({ "tls.log": TEXT, "error.log": "" }), ["error.log"]);
});

it("fails when one of the four log files has no sample", () => {
	const folder = mkdtempSync(path.join(tmpdir(), "explain-check-"));
	try {
		const samples = ["access.log", "stream.log", "error.log"].map((file) => ({ file, line: TLS, want: {} }));
		writeFileSync(path.join(folder, "samples.json"), JSON.stringify(samples));
		const run = spawnSync(process.execPath, [new URL("./crowdsec-explain-check.js", import.meta.url).pathname, folder], {
			encoding: "utf8",
		});
		assert.notEqual(run.status, 0);
		assert.match(run.stderr, /no sample of tls\.log/);
	} finally {
		rmSync(folder, { recursive: true });
	}
});
