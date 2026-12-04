import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { createValueScrub, secretEnvValues } from "../lib/logs/value-scrub.js";

const LOGGER = fileURLToPath(new URL("../logger.js", import.meta.url));
const SETUP_EMAIL = /logger\.\w+\(`[^`]*initialAdminEmail/u;
const OIDC_EMAIL = /logger\.\w+\(`[^`]*user\.email/u;
const ROUTE_EMAIL = /logger\.\w+\(`[^`]*\$\{logValue\(email\)\}/u;
const USERNAME = /logger\.\w+\(`[^`]*item\.username/u;
const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

describe("createValueScrub", () => {
	it("returns the identity for an empty list or only short values", () => {
		assert.equal(createValueScrub([])("abc"), "abc");
		assert.equal(createValueScrub(["short", undefined, ""])("short text"), "short text");
	});

	it("hides two values and every repeat", () => {
		const hide = createValueScrub(["first-secret-1", "second-secret-2"]);
		assert.equal(hide("a first-secret-1 b second-secret-2 c first-secret-1"), "a [hidden] b [hidden] c [hidden]");
	});

	it("hides the longest value first when values overlap", () => {
		const hide = createValueScrub(["secret-value", "secret-value-longer"]);
		assert.equal(hide("x secret-value-longer y"), "x [hidden] y");
	});

	it("hides a value inside JSON and inside an Error stack after format", () => {
		const hide = createValueScrub(["fake-smtp-password-123"]);
		const text = hide(format("x", { a: "fake-smtp-password-123" }, new Error("bad fake-smtp-password-123")));
		assert.ok(!text.includes("fake-smtp-password-123"));
		assert.ok(text.includes("[hidden]"));
	});

	it("reads the set values of the secret variables", () => {
		assert.ok(secretEnvValues({ SMTP_PASSWORD: "abc", OTHER: "x" }).includes("abc"));
	});
});

describe("logger", () => {
	const run = (env, source) =>
		spawnSync(process.execPath, ["--input-type=module", "-e", source], {
			env: { PATH: process.env.PATH, ...env },
			encoding: "utf8",
		});
	const script = `import { global } from ${JSON.stringify(LOGGER)};
import { backendRing } from ${JSON.stringify(fileURLToPath(new URL("../lib/logs/backend-ring.js", import.meta.url)))};
global.error("x", new Error("bad fake-smtp-password-123"));
console.log("RING " + JSON.stringify(backendRing.ring()));`;

	it("hides a secret variable value in the printed line and in the ring", () => {
		const result = run({ SMTP_PASSWORD: "fake-smtp-password-123" }, script);
		assert.ok(!result.stdout.includes("fake-smtp-password-123"), result.stdout);
		assert.ok(result.stdout.includes("[hidden]"));
	});

	it("keeps the plain path when no secret value is set", () => {
		const result = run({}, script);
		assert.ok(result.stdout.includes("fake-smtp-password-123"));
	});
});

describe("personal values in log lines", () => {
	it("setup and OIDC provisioning lines hold no email", () => {
		const setup = read("../setup.js");
		assert.ok(!SETUP_EMAIL.test(setup));
		assert.ok(setup.includes("Creating the first administrator from INITIAL_ADMIN_EMAIL"));
		const oidc = read("../internal/oidc-provision.js");
		assert.ok(!OIDC_EMAIL.test(oidc));
		const route = read("../routes/oidc.js");
		assert.ok(!ROUTE_EMAIL.test(route));
		assert.ok(!USERNAME.test(read("../internal/access-list.js")));
	});
});
