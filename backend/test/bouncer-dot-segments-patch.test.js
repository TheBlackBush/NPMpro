import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { it } from "node:test";

// A request path with a ".." segment is answered 400 where the AppSec checks the request and the bot detection
// switch is not set: patched Allow, with a pure function that reads the path.
const ROOT = path.join(import.meta.dirname, "../..");
const PATCH_NAME = "lua-cs-bouncer-dot-segments.patch";
const PATCH = readFileSync(path.join(ROOT, "patches", PATCH_NAME), "utf8");
const DOCKERFILE = readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
const PATCH_FILE = /^\+\+\+ b\/(?<file>\S+)$/gmu;
const PURE_FUNCTION = /^function csmod\.HasParentSegment\(uri\)\n.*?^end$/msu;

const lines = PATCH.split("\n");
const added = lines.filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1));
const code = added.join("\n");

const REFUSED = [
	"/a/../x",
	"/a/%2e%2e/x",
	"/a/.%2E/x",
	"/a%2f..%2fx",
	"/a/..%2fx",
	"/a\\..\\x",
	"/a/..%5cx",
	"/a/..;/x",
	"/a/..;a=b/x",
	"/a/..%3b/x",
	"/..",
	"/../x",
	"/x/..",
	"/x/..?p=1",
	"/x/..#y",
	"/x#/../y",
	"http://host.example.com/../x",
];
const PASSED = [
	"/a..b",
	"/x/.../y",
	"/x/..txt",
	"/x/y..;z",
	"/x?p=/../y",
	"/x/%252e%252e/y",
	"/x/..%23",
	"/x/./y",
	"/",
	"",
	"/%zz",
	"/%",
	"/x/%2",
];

const interpreter = ["lua", "lua5.1", "luajit"].find((name) => !spawnSync(name, ["-v"]).error);

it("only adds to lib/crowdsec.lua", () => {
	assert.deepEqual(
		[...PATCH.matchAll(PATCH_FILE)].map((m) => m.groups.file),
		["lib/crowdsec.lua"],
	);
	assert.equal(
		lines.some((line) => line.startsWith("-") && !line.startsWith("---")),
		false,
	);
});

it("refuses with a plain 400 before the AppSec is asked, only with bot detection on", () => {
	assert.ok(code.includes("ngx.exit(ngx.HTTP_BAD_REQUEST)"));
	assert.ok(code.includes('ngx.var.crowdsec_disable_bot_detection ~= "1" and csmod.HasParentSegment('));
	const context = lines.map((line) => line.slice(1)).join("\n");
	// the early refusal, the AppSec call, then the refusal of a request that a decision for the IP lets pass, last of all
	const steps = [
		"if refuse_path and ok == true then\n      return refuse()\n",
		"local appsecOk, appsecRemediation, status_code,",
		"if refuse_path then\n    return refuse()\n  end\n  ngx.exit(ngx.DECLINED)\n",
	].map((step) => context.indexOf(step));
	assert.ok(!steps.includes(-1), `every step is there: ${steps}`);
	assert.deepEqual(
		steps,
		steps.toSorted((a, b) => a - b),
	);
});

it("applies the patch in the image build as the last bouncer patch, before the files move", () => {
	assert.ok(DOCKERFILE.includes(`source=patches/${PATCH_NAME},target=/tmp/${PATCH_NAME}`), "bind mount");
	const apply = DOCKERFILE.indexOf(`git apply /tmp/${PATCH_NAME}`);
	assert.equal(DOCKERFILE.lastIndexOf("git apply /tmp/lua-cs-bouncer-"), apply, "the last one");
	assert.ok(DOCKERFILE.indexOf("mv /src/lua-cs-bouncer/lib/*") > apply, "before the files move");
});

it("reads the paths as listed", { skip: interpreter ? false : "no lua, lua5.1 or luajit on this machine" }, () => {
	const [source] = code.match(PURE_FUNCTION);
	const paths = [...REFUSED, ...PASSED];
	const script = [
		"local csmod = {}",
		source,
		// JSON string literals of printable ASCII are Lua string literals too
		`for _, uri in ipairs({ ${paths.map((uri) => JSON.stringify(uri)).join(", ")} }) do`,
		"  local refused = csmod.HasParentSegment(uri)",
		"  print(tostring(refused))",
		"end",
	].join("\n");
	const done = spawnSync(interpreter, ["-"], { input: script, encoding: "utf8" });
	assert.equal(done.status, 0, done.stderr);
	const answers = done.stdout.trim().split("\n");
	assert.deepEqual(
		Object.fromEntries(paths.map((uri, index) => [uri, answers[index]])),
		Object.fromEntries(paths.map((uri) => [uri, String(REFUSED.includes(uri))])),
	);
});
