import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { startApi } from "./support/api.js";
import { PASSED, REFUSED, SEMICOLON_PASSED, SEMICOLON_REFUSED } from "./support/parent-segment-paths.js";

let api;
let internalNginx;

const TARGET = { forward_scheme: "http", forward_host: "10.0.0.1", forward_port: 80 };
const HOST = { id: 1, domain_names: ["paths.example.com"], ...TARGET };
const CONDITION = /if \(\$request_uri ~\* "(?<source>[^\n]*)"\)\s*\{\s*return 400;\s*\}/gu;
const ESCAPED = /\\(?<escaped>["'\\])/gu;

before(async () => {
	api = await startApi();
	internalNginx = (await import("../internal/nginx.js")).default;
});
after(() => api?.stop());

const render = (locations, env) => internalNginx.renderConfig("proxy_host", { ...HOST, locations }, { env });
const at = (uri, extra = {}) => ({ ...TARGET, path: uri, ...extra });
const conditions = (text) => [...text.matchAll(CONDITION)];

// the expression of the rendered condition, read as nginx reads a quoted string
const expression = async (env) => {
	const [found] = conditions(await render([at("/a")], env));
	return new RegExp(found?.groups.source.replaceAll(ESCAPED, "$<escaped>") ?? "(?!)", "iu");
};

describe("the server block of a proxy host", () => {
	it("has the condition once, ahead of everything else, with an enabled custom location", async () => {
		for (const locations of [
			[at("/a")],
			[at("/off", { npmpro_enabled: false }), at("/a")],
			[at("/a"), at("/b", { location_type: "= " })],
		]) {
			const text = await render(locations);
			assert.equal(conditions(text).length, 1);
			assert.ok(text.search(CONDITION) < text.indexOf("server_name"));
		}
	});

	it("has none of it without an enabled custom location", async () => {
		for (const locations of [undefined, null, [], [at("/a", { npmpro_enabled: false })]]) {
			assert.equal((await render(locations)).includes("$request_uri ~*"), false);
		}
	});
});

describe("the expression of the condition", () => {
	it("matches the paths of the tables, with the beautifier and without", async () => {
		const { effectiveEnv } = await import("../lib/runtime-config.js");
		for (const off of ["true", "false"]) {
			const match = await expression({ ...effectiveEnv(), DISABLE_NGINX_BEAUTIFIER: off });
			assert.deepEqual(
				[...REFUSED, ...SEMICOLON_REFUSED].filter((uri) => !match.test(uri)),
				[],
			);
			assert.deepEqual(
				[...PASSED, ...SEMICOLON_PASSED].filter((uri) => !SEMICOLON_REFUSED.includes(uri) && match.test(uri)),
				[],
			);
		}
	});

	it("stays fast on a long path", async () => {
		const match = await expression();
		const long = (part) => part.repeat(8192 / part.length);
		const parts = [
			"a",
			"/",
			"/a",
			"/.",
			"\\.",
			"#.",
			"..a",
			"%2e",
			"%5c.",
			"/..a",
			";",
			"a;",
			"/%3b",
			"%2f%3b",
			"#a;",
		];
		const passed = [
			...parts.map((part) => `/${long(part)}x`),
			`/;${long("a")}`,
			`${long("/a")}/;x`,
			`/;${long(";")}`,
		];
		const refused = ["/;", "/;a", ";/", "/.;", "/.;a"].map((part) => `/${long(part)}x`);
		const started = performance.now();
		for (const uri of passed) assert.ok(!match.test(uri), uri.slice(0, 20));
		for (const uri of refused) assert.ok(match.test(uri), uri.slice(0, 20));
		assert.ok(performance.now() - started < 250);
	});
});
