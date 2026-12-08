import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { it } from "node:test";

// The AppSec request starts from the client's own headers (spec item 49, E): crowdsec-bouncer.conf keeps them in the
// server rewrite phase, before nginx.conf and client-headers.conf change them, and the patched AppSecCheck uses them.
const ROOT = path.join(import.meta.dirname, "../..");
const PATCH_NAME = "lua-cs-bouncer-appsec-client-headers.patch";
const PATCH = readFileSync(path.join(ROOT, "patches", PATCH_NAME), "utf8");
const DOCKERFILE = readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
const BOUNCER_CONF = readFileSync(path.join(ROOT, "rootfs/usr/local/nginx/conf/crowdsec-bouncer.conf"), "utf8");
const PATCH_FILE = /^\+\+\+ b\/(?<file>\S+)$/gmu;
const SERVER_REWRITE = /server_rewrite_by_lua/u;
const LUA_COMMENT = /^\+\s*--/u;
const SERVER_OR_LOCATION = /^\s*(?:server|location)\b[^;]*\{/mu;
const WRAPPED_CALL = /pcall\(function\(\)\s*require\("crowdsec"\)\.KeepClientHeaders\(\)\s*end\)/u;

const lines = PATCH.split("\n");
const added = lines.filter((line) => line.startsWith("+") && !line.startsWith("+++"));
const removed = lines.filter((line) => line.startsWith("-") && !line.startsWith("---"));

it("patches only lib/crowdsec.lua and replaces only the headers line of AppSecCheck", () => {
	assert.deepEqual(
		[...PATCH.matchAll(PATCH_FILE)].map((m) => m.groups.file),
		["lib/crowdsec.lua"],
	);
	assert.deepEqual(removed, ["-  local headers = ngx.req.get_headers(0)"]);
});

it("adds KeepClientHeaders and the copy in AppSecCheck, nothing else", () => {
	const code = added.filter((line) => !LUA_COMMENT.test(line) && line.trim() !== "+");
	assert.deepEqual(code, [
		"+function csmod.KeepClientHeaders()",
		'+  if not runtime.conf["APPSEC_ENABLED"] or ngx.is_subrequest or ngx.req.is_internal() then',
		"+    return",
		"+  end",
		"+  ngx.ctx.npmpro_client_headers = ngx.req.get_headers(0)",
		"+end",
		"+  local headers = {}",
		"+  for name, value in pairs(ngx.ctx.npmpro_client_headers or ngx.req.get_headers(0)) do",
		"+    headers[name] = value",
		"+  end",
	]);
});

it("applies the patch in the image build after the other two bouncer patches and before the files move", () => {
	assert.ok(DOCKERFILE.includes(`source=patches/${PATCH_NAME},target=/tmp/${PATCH_NAME}`), "bind mount");
	const requestId = DOCKERFILE.indexOf("git apply /tmp/lua-cs-bouncer-appsec-request-id.patch");
	const failureCache = DOCKERFILE.indexOf("git apply /tmp/lua-cs-bouncer-live-failure-cache.patch");
	const apply = DOCKERFILE.indexOf(`git apply /tmp/${PATCH_NAME}`);
	const move = DOCKERFILE.indexOf("mv /src/lua-cs-bouncer/lib/*");
	assert.ok(requestId >= 0 && failureCache > requestId, "the existing patches");
	assert.ok(apply > failureCache, "applied after them");
	assert.ok(move > apply, "before the files move");
});

it("keeps the client's headers in a server rewrite block at http level that cannot fail a request", () => {
	assert.equal(BOUNCER_CONF.split("server_rewrite_by_lua_block {").length - 1, 1);
	assert.doesNotMatch(BOUNCER_CONF, SERVER_OR_LOCATION, "the file has no server or location");
	const block = BOUNCER_CONF.slice(BOUNCER_CONF.indexOf("server_rewrite_by_lua_block {"));
	assert.match(block, WRAPPED_CALL);
});

it("has no other server_rewrite_by_lua in the base confs or the templates (a second one would replace or clash)", () => {
	const dirs = [
		path.join(ROOT, "rootfs/usr/local/nginx/conf"),
		path.join(ROOT, "rootfs/usr/local/nginx/conf/conf.d"),
		path.join(ROOT, "backend/templates"),
	];
	for (const dir of dirs) {
		for (const name of readdirSync(dir).filter((file) => file.endsWith(".conf"))) {
			if (name === "crowdsec-bouncer.conf") continue;
			assert.doesNotMatch(readFileSync(path.join(dir, name), "utf8"), SERVER_REWRITE, `${dir}/${name}`);
		}
	}
});
