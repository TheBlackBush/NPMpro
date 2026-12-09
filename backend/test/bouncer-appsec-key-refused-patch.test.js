import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { it } from "node:test";

// An AppSec that refuses the API key (HTTP 401) lets requests pass and logs one error line a minute (item 56), instead
// of the bouncer's own line on every request.
const ROOT = path.join(import.meta.dirname, "../..");
const PATCH_NAME = "lua-cs-bouncer-appsec-key-refused.patch";
const PATCH = readFileSync(path.join(ROOT, "patches", PATCH_NAME), "utf8");
const DOCKERFILE = readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
const PATCH_FILE = /^\+\+\+ b\/(?<file>\S+)$/gmu;
const REFUSED_LOG = /^\+\s+ngx\.log\(ngx\.ERR, "\[Crowdsec\] AppSec refused the API key \(HTTP 401\)/u;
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

it("allows the request and logs through a 60 second cache add", () => {
	assert.deepEqual(added.slice(0, 4), [
		"+    ok = true",
		'+    remediation = "allow"',
		"+    status_code = 200",
		'+    if runtime.cache:add("appsec_key_refused_logged", true, 60) then',
	]);
	assert.equal(added.length, 6);
	assert.match(added[4], REFUSED_LOG);
	assert.equal(added[5], "+    end");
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
