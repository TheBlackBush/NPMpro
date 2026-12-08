import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { it } from "node:test";

// nginx.conf rewrites the forwarding headers to NPMpro's values and includes client-headers.conf, which removes the
// client's copies of the other forwarding, client address and identity headers (spec item 49, sections A and B).
const HTTP_BLOCK_START = /^http \{/mu;
const QUOTED = /"(?<text>[^"]+)"/gu;
const REWRITE_PARTS = /"(?<name>[^:]+): (?<value>[^"]+)"/u;
const byText = (a, b) => a.localeCompare(b);
const CONF = new URL("../../rootfs/usr/local/nginx/conf/", import.meta.url);
const NGINX_CONF = readFileSync(new URL("nginx.conf", CONF), "utf8");
const CLIENT_HEADERS = readFileSync(new URL("client-headers.conf", CONF), "utf8");
const PROXY_HEADERS = readFileSync(new URL("proxy-headers.conf", CONF), "utf8");

const REWRITES = [
	'more_set_input_headers "X-Forwarded-Proto: $npmpro_forwarded_proto";',
	'more_set_input_headers "X-Forwarded-For: $remote_addr";',
	'more_set_input_headers "X-Real-IP: $remote_addr";',
	'more_set_input_headers "X-Forwarded-Host: $host$is_request_port$request_port";',
];
const INCLUDE = "include client-headers.conf;";
const EXPECTED = [
	// forwarding, except the rewritten ones
	"Forwarded",
	"X-Forwarded",
	"Forwarded-For",
	"X-Forwarded-Port",
	"X-Forwarded-Prefix",
	"X-Forwarded-Server",
	"X-Forwarded-Ssl",
	"X-Forwarded-Scheme",
	"X-Forwarded-Protocol",
	"X-Forwarded-Uri",
	"X-Forwarded-Path",
	"X-Forwarded-Method",
	// same meaning as forwarding
	"Proxy",
	"X-Original-*",
	"X-Rewrite-URL",
	"CloudFront-Forwarded-Proto",
	"Scheme",
	"Https-From-Lb",
	"Front-End-Https",
	// Cloudflare address headers
	"CF-Connecting-IP",
	"CF-Connecting-IPv6",
	"CF-Pseudo-IPv4",
	// client IP headers
	"X-Client-IP",
	"Client-IP",
	"X-Cluster-Client-IP",
	"True-Client-IP",
	"Fastly-Client-IP",
	"Fly-Client-IP",
	"X-Appengine-User-IP",
	"X-Azure-ClientIP",
	"DO-Connecting-IP",
	"X-Envoy-External-Address",
	"X-ProxyUser-IP",
	"X-Appengine-Remote-Addr",
	"CloudFront-Viewer-Address",
	"X-Vercel-Forwarded-For",
	"X-Fah-Client-IP",
	"X-Nf-Client-Connection-Ip",
	"X-Sucuri-ClientIP",
	"Incap-Client-IP",
	// forward-auth identity
	"Remote-*",
	"X-Auth-Request-*",
	"X-Anubis-*",
	"GAP-Auth",
	"X-User",
	"X-Email",
	"X-Groups",
	"X-Username",
	"X-Preferred-Username",
	"X-Access-Token",
	"X-User-Email",
	"X-Department",
	"X-Organization",
	// authentik identity, by name
	"X-authentik-username",
	"X-authentik-groups",
	"X-authentik-entitlements",
	"X-authentik-email",
	"X-authentik-name",
	"X-authentik-uid",
	"X-authentik-jwt",
	"X-authentik-meta-*",
	"X-App-User",
];
const WILDCARDS = ["Remote-*", "X-Anubis-*", "X-Auth-Request-*", "X-Original-*", "X-authentik-meta-*"];
// headers that must reach the upstream: NPMpro's rewritten ones and the ones apps behind NPMpro read
const NEVER_CLEARED = [
	"X-Forwarded-For",
	"X-Real-IP",
	"X-Forwarded-Proto",
	"X-Forwarded-Host",
	"Host",
	"X-authentik-CSRF",
	"CF-IPCountry",
	"CF-Ray",
	"CF-Visitor",
	"Authorization",
	"Cookie",
	"X-Npmpro-Request-Id",
];

// the text of the http block (braces counted)
const httpBlock = () => {
	const start = NGINX_CONF.search(HTTP_BLOCK_START);
	let depth = 0;
	for (let i = NGINX_CONF.indexOf("{", start); i < NGINX_CONF.length; i++) {
		if (NGINX_CONF[i] === "{") depth++;
		if (NGINX_CONF[i] === "}") depth--;
		if (depth === 0) return NGINX_CONF.slice(start, i + 1);
	}
	return "";
};
const directiveLines = (text) =>
	text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "" && !line.startsWith("#"));
const clearedNames = () =>
	directiveLines(CLIENT_HEADERS).flatMap((line) => [...line.matchAll(QUOTED)].map((match) => match.groups.text));
// headers-more: names match case-insensitively, a trailing * matches every name with that start
const covers = (pattern, header) =>
	pattern.endsWith("*")
		? header.toLowerCase().startsWith(pattern.slice(0, -1).toLowerCase())
		: header.toLowerCase() === pattern.toLowerCase();

it("rewrites the four forwarding headers in the http block, after headers-remove.conf and before client-headers.conf", () => {
	const lines = directiveLines(httpBlock());
	const wanted = ["include headers-remove.conf;", ...REWRITES, INCLUDE];
	const order = wanted.map((line) => lines.indexOf(line));
	for (const [i, index] of order.entries()) assert.ok(index >= 0, `missing in the http block: ${wanted[i]}`);
	assert.deepEqual(
		[...order].sort((a, b) => a - b),
		order,
	);
	for (const line of [...REWRITES, INCLUDE]) assert.equal(NGINX_CONF.split(line).length - 1, 1, line);
	assert.equal(NGINX_CONF.includes("more_clear_input_headers"), false, "the clear list lives in client-headers.conf");
	assert.equal(NGINX_CONF.split("more_set_input_headers").length - 1, 4);
});

it("rewrites them to the values proxy-headers.conf sends", () => {
	for (const line of REWRITES) {
		const [, name, value] = REWRITE_PARTS.exec(line);
		assert.ok(PROXY_HEADERS.includes(`proxy_set_header ${name} ${value};`), `${name} ${value}`);
	}
});

it("clears exactly the spec's names, each line with a comment above it, nothing else in the file", () => {
	const names = clearedNames();
	assert.equal(new Set(names).size, names.length, "a name is listed twice");
	assert.deepEqual([...names].sort(byText), [...EXPECTED].sort(byText));
	const raw = CLIENT_HEADERS.split("\n");
	for (const [i, line] of raw.entries()) {
		const text = line.trim();
		if (text === "" || text.startsWith("#")) continue;
		assert.ok(text.startsWith("more_clear_input_headers "), `not a clear line: ${text}`);
		assert.ok(raw[i - 1]?.trim().startsWith("#"), `no comment above: ${text}`);
	}
});

it("uses a wildcard only for the five decided names", () => {
	assert.deepEqual(
		clearedNames()
			.filter((name) => name.includes("*"))
			.sort(byText),
		[...WILDCARDS].sort(byText),
	);
});

it("never clears NPMpro's rewritten headers or the ones apps read", () => {
	for (const header of NEVER_CLEARED) {
		const hit = clearedNames().find((pattern) => covers(pattern, header));
		assert.equal(hit, undefined, `${header} is cleared by ${hit}`);
	}
});

const NO_LINE = /no include client-headers\.conf; line/u;
const NOT_APPLIED = /could not be applied/u;
const COMMENTED_INCLUDE = /^ {2}#include client-headers\.conf;$/mu;
const ACTIVE_INCLUDE = /^\s*include client-headers\.conf;$/mu;
const DOUBLE_COMMENT = /##include/u;
const CLEAR_DEFAULT = /^export CLEAR_CLIENT_HEADERS="\$\{CLEAR_CLIENT_HEADERS:-true\}"$/mu;
const STARTUP_ENVS = /^NPMPRO_STARTUP_ENVS="(?<names>[^"]*)"$/mu;
const BIN = new URL("../../rootfs/usr/local/bin/", import.meta.url);
const START_SH = readFileSync(new URL("start.sh", BIN), "utf8");
const ENVS_SH = readFileSync(new URL("envs.sh", BIN), "utf8");
const NGINX_CONF_PATH = "/usr/local/nginx/conf/nginx.conf";

// the lines from the one starting with `head` up to the next line that is `fi`
const shBlock = (text, head) => {
	const lines = text.split("\n");
	const start = lines.findIndex((line) => line.startsWith(head));
	if (start < 0) {
		throw new Error(`no block starting with ${head}`);
	}
	const end = lines.findIndex((line, i) => i > start && line === "fi");
	if (end < 0) {
		throw new Error(`no fi after the block starting with ${head}`);
	}
	return lines.slice(start, end + 1).join("\n");
};
const runSh = (script, env) => spawnSync("sh", ["-c", script], { env: { ...process.env, ...env }, encoding: "utf8" });

const startBlock = () => {
	const lines = START_SH.split("\n");
	const start = lines.indexOf('if [ "$CLEAR_CLIENT_HEADERS" = "false" ]; then');
	const end = lines.indexOf("# end CLEAR_CLIENT_HEADERS");
	if (start < 0 || end < start) {
		throw new Error("no CLEAR_CLIENT_HEADERS block in start.sh");
	}
	return lines.slice(start, end).join("\n").replaceAll("sleep inf", "exit 3");
};
const confCopy = (content = NGINX_CONF) => {
	const dir = mkdtempSync(path.join(tmpdir(), "client-headers-"));
	const copy = path.join(dir, "nginx.conf");
	writeFileSync(copy, content);
	return copy;
};
const runStart = (copy, value) =>
	runSh(startBlock().replaceAll(NGINX_CONF_PATH, copy), { CLEAR_CLIENT_HEADERS: value, TMPDIR: path.dirname(copy) });

it("start.sh comments the include out with CLEAR_CLIENT_HEADERS=false and puts it back with true", () => {
	const copy = confCopy();
	assert.notEqual(startBlock().replaceAll(NGINX_CONF_PATH, copy), startBlock(), "the block edits nginx.conf");
	for (const run of [1, 2]) {
		assert.equal(runStart(copy, "false").status, 0);
		const off = readFileSync(copy, "utf8");
		assert.match(off, COMMENTED_INCLUDE, `run ${run}`);
		assert.doesNotMatch(off, ACTIVE_INCLUDE);
		assert.doesNotMatch(off, DOUBLE_COMMENT);
		// the rewrites stay on
		assert.equal(off.split("more_set_input_headers").length - 1, 4);
	}
	assert.equal(runStart(copy, "true").status, 0);
	assert.equal(readFileSync(copy, "utf8"), NGINX_CONF);
});

it("start.sh leaves nginx.conf alone when it is already in the wanted state", () => {
	const copy = confCopy();
	chmodSync(copy, 0o444);
	const before = statSync(copy);
	const result = runStart(copy, "true");
	assert.equal(result.status, 0, result.stdout + result.stderr);
	assert.equal(statSync(copy).mtimeMs, before.mtimeMs);
	assert.equal(readFileSync(copy, "utf8"), NGINX_CONF);
	chmodSync(copy, 0o644);
	assert.equal(runStart(copy, "false").status, 0);
	chmodSync(copy, 0o444);
	assert.equal(runStart(copy, "false").status, 0, "already off, nothing to write");
});

it("start.sh keeps the inode of nginx.conf when it edits it", () => {
	const copy = confCopy();
	const before = statSync(copy).ino;
	assert.equal(runStart(copy, "false").status, 0);
	assert.equal(statSync(copy).ino, before);
});

it("start.sh stops with a reason when the change cannot be written or the include is missing", () => {
	const missing = confCopy(NGINX_CONF.replace(INCLUDE, ""));
	const noLine = runStart(missing, "true");
	assert.equal(noLine.status, 3);
	assert.match(noLine.stdout, NO_LINE);
});

it("start.sh stops with a reason when nginx.conf cannot be written", { skip: process.getuid?.() === 0 }, () => {
	const locked = confCopy();
	chmodSync(locked, 0o444);
	const refused = runStart(locked, "false");
	assert.equal(refused.status, 3);
	assert.match(refused.stdout, NOT_APPLIED);
});

it("envs.sh defaults CLEAR_CLIENT_HEADERS to true, refuses other values and lists it as a startup variable", () => {
	assert.match(ENVS_SH, CLEAR_DEFAULT);
	const startup = STARTUP_ENVS.exec(ENVS_SH).groups.names.split(" ");
	assert.ok(startup.includes("CLEAR_CLIENT_HEADERS"));
	const check = shBlock(ENVS_SH, 'if ! echo "$CLEAR_CLIENT_HEADERS"').replace("sleep inf", "exit 3");
	for (const value of ["true", "false"]) {
		assert.equal(runSh(check, { CLEAR_CLIENT_HEADERS: value }).status, 0, value);
	}
	for (const value of ["yes", "TRUE"]) {
		const refused = runSh(check, { CLEAR_CLIENT_HEADERS: value });
		assert.equal(refused.status, 3, value);
		assert.equal(refused.stdout.trim(), "CLEAR_CLIENT_HEADERS needs to be true or false.");
	}
});
