import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { it } from "node:test";
import { FLAG_FILE } from "../lib/crowdsec/key-state.js";

// An AppSec 401 lets requests pass only while the backend has confirmed the refused key (its flag file exists); any
// other 401 keeps the failure action (item 56). Each case logs one error line a minute, instead of the bouncer's own
// line on every request.
const ROOT = path.join(import.meta.dirname, "../..");
const PATCH_NAME = "lua-cs-bouncer-appsec-key-refused.patch";
const PATCH = readFileSync(path.join(ROOT, "patches", PATCH_NAME), "utf8");
const DOCKERFILE = readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
const PATCH_FILE = /^\+\+\+ b\/(?<file>\S+)$/gmu;
const REFUSED_LOG =
	/^\+\s+ngx\.log\(ngx\.ERR, "\[Crowdsec\] AppSec refused the API key \(HTTP 401\) and the LAPI refuses it too: requests pass/u;
const UNCONFIRMED_LOG =
	/^\+\s+ngx\.log\(ngx\.ERR, "\[Crowdsec\] AppSec answered 401 without a refusal confirmed by the LAPI .*: the failure action applies"\)$/u;
const LUA_COMMENT = /^\+\s*--/u;
const KEY_NAME = /api_key|API_KEY/u;

const lines = PATCH.split("\n");
const added = lines.filter((line) => line.startsWith("+") && !line.startsWith("+++"));
const removed = lines.filter((line) => line.startsWith("-") && !line.startsWith("---"));

it("patches only lib/crowdsec.lua and removes only the Unauthenticated request line", () => {
	assert.deepEqual(
		[...PATCH.matchAll(PATCH_FILE)].map((m) => m.groups.file),
		["lib/crowdsec.lua"],
	);
	assert.deepEqual(removed, ['-    ngx.log(ngx.ERR, "Unauthenticated request to APPSEC")']);
});

const code = added.filter((line) => !LUA_COMMENT.test(line)).map((line) => line.slice(1).trim());

it("reads the backend's flag file through a 5 second cache, a missing file is not confirmed", () => {
	assert.deepEqual(code.slice(0, 9), [
		'local confirmed = runtime.cache:get("appsec_key_refused_confirmed")',
		"if confirmed == nil then",
		`local file = io.open("${FLAG_FILE}", "r")`,
		"confirmed = file ~= nil",
		"if file ~= nil then",
		"file:close()",
		"end",
		'runtime.cache:set("appsec_key_refused_confirmed", confirmed, 5)',
		"end",
	]);
});

it("allows the request only while confirmed, and logs each case through a 60 second cache add", () => {
	assert.deepEqual(code.slice(9, 15), [
		"if confirmed then",
		"ok = true",
		'remediation = "allow"',
		"status_code = 200",
		'if runtime.cache:add("appsec_key_refused_logged", true, 60) then',
		code[14],
	]);
	assert.match(`+    ${code[14]}`, REFUSED_LOG);
	assert.deepEqual(code.slice(15), [
		"end",
		'elseif runtime.cache:add("appsec_key_unconfirmed_logged", true, 60) then',
		code[17],
		"end",
	]);
	assert.match(`+    ${code[17]}`, UNCONFIRMED_LOG);
	// the unconfirmed branch changes nothing: ok, remediation and status_code keep the failure action
	assert.equal(code.length, 19);
});

it("names no key variable in the log text", () => {
	assert.doesNotMatch(added.filter((line) => line.includes("ngx.log")).join("\n"), KEY_NAME);
});

it("applies the patch in the image build after the client-headers patch and before the files move", () => {
	assert.ok(DOCKERFILE.includes(`source=patches/${PATCH_NAME},target=/tmp/${PATCH_NAME}`), "bind mount");
	const headers = DOCKERFILE.indexOf("git apply /tmp/lua-cs-bouncer-appsec-client-headers.patch");
	const apply = DOCKERFILE.indexOf(`git apply /tmp/${PATCH_NAME}`);
	const move = DOCKERFILE.indexOf("mv /src/lua-cs-bouncer/lib/*");
	assert.ok(headers >= 0 && apply > headers, "applied after the client-headers patch");
	assert.ok(move > apply, "before the files move");
});
