import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { it } from "node:test";

// Bot detection turned off for a proxy host or location: the patched AppSecCheck tells CrowdSec in a header of its own
// request. The header is assigned on every AppSec request, so a client can never ask for it.
const ROOT = path.join(import.meta.dirname, "../..");
const PATCH_NAME = "lua-cs-bouncer-bot-detection.patch";
const PATCH = readFileSync(path.join(ROOT, "patches", PATCH_NAME), "utf8");
const DOCKERFILE = readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
const NGINX_CONF = readFileSync(path.join(ROOT, "rootfs/usr/local/nginx/conf/nginx.conf"), "utf8");
const PATCH_FILE = /^\+\+\+ b\/(?<file>\S+)$/gmu;
const LUA_COMMENT = /^\+\s*--/u;
const EXEMPT_CALL = /- ExemptFromChallenge\("npmpro"\)/u;
const DEFAULT_OFF = /map \$host \$crowdsec_disable_bot_detection \{\s*default 0;\s*\}/u;

const lines = PATCH.split("\n");
const added = lines.filter((line) => line.startsWith("+") && !line.startsWith("+++"));

it("only adds to lib/crowdsec.lua: the header is off for the switch and removed for everyone else", () => {
	assert.deepEqual(
		[...PATCH.matchAll(PATCH_FILE)].map((m) => m.groups.file),
		["lib/crowdsec.lua"],
	);
	assert.equal(
		lines.some((line) => line.startsWith("-") && !line.startsWith("---")),
		false,
	);
	assert.deepEqual(
		added.filter((line) => !LUA_COMMENT.test(line)),
		[
			'+  if ngx.var.crowdsec_disable_bot_detection == "1" then',
			'+    headers["x-npmpro-bot-detection"] = "off"',
			"+  else",
			'+    headers["x-npmpro-bot-detection"] = nil',
			"+  end",
		],
	);
});

it("applies the patch in the image build after the key refused patch, before the files move", () => {
	assert.ok(DOCKERFILE.includes(`source=patches/${PATCH_NAME},target=/tmp/${PATCH_NAME}`), "bind mount");
	const apply = DOCKERFILE.indexOf(`git apply /tmp/${PATCH_NAME}`);
	assert.ok(apply > DOCKERFILE.indexOf("git apply /tmp/lua-cs-bouncer-appsec-key-refused.patch"), "after");
	assert.ok(DOCKERFILE.indexOf("mv /src/lua-cs-bouncer/lib/*") > apply, "before the files move");
});

it("NPMpro's own question about the CrowdSec rule sends the same header", () => {
	const source = readFileSync(path.join(ROOT, "backend/lib/crowdsec/connection-test.js"), "utf8");
	assert.ok(source.includes('{ "X-Npmpro-Bot-Detection": "off" }'));
});

it("the CrowdSec rule in the wiki reads that header", () => {
	const wiki = readFileSync(path.join(ROOT, "wiki/CrowdSec-Bot-detection.md"), "utf8");
	assert.ok(wiki.includes("req.Header.Get('X-Npmpro-Bot-Detection') == 'off'"));
	assert.ok(wiki.includes("name: TheBlackBush/npmpro-bot-exempt"));
	assert.match(wiki, EXEMPT_CALL);
});

it("leaves bot detection on by default in nginx.conf", () => {
	assert.match(NGINX_CONF, DEFAULT_OFF);
});
