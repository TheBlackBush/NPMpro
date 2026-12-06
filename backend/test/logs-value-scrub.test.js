import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { format } from "node:util";
import { createValueScrub, secretEnvValues } from "../lib/logs/value-scrub.js";

const LOGGER = fileURLToPath(new URL("../logger.js", import.meta.url));
const SETUP_EMAIL = /logger\.\w+\(`[^`]*initialAdminEmail/u;
const OIDC_EMAIL = /logger\.\w+\(`[^`]*user\.email/u;
const ROUTE_EMAIL = /logger\.\w+\(`[^`]*\$\{logValue\(email\)\}/u;
const LITERAL_LINE = /\[Global {8}\] › info {6}a %s b c\n/u;
const USERNAME = /logger\.\w+\(`[^`]*item\.username/u;
const read = (file) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");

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

	it("hides a value with quotes and a backslash as a string, in an object, in an array and in JSON", () => {
		const value = `pa'ss\\word"12345`;
		const hide = createValueScrub([value]);
		for (const arg of [value, { a: value }, [value], { a: [value] }]) {
			const text = hide(format("x", arg, JSON.stringify(arg)));
			assert.ok(!text.includes("word"), text);
			assert.ok(text.includes("[hidden]"));
		}
		assert.equal(hide.active, true);
		assert.equal(createValueScrub(["short"]).active, false);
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
global.info("a %s b", "c");
const odd = process.env.ODD;
if (odd) { global.warn("s", odd, { a: odd }, [odd], JSON.stringify({ a: odd })); }
console.log("RING " + JSON.stringify(backendRing.ring().last(50).map((entry) => entry.raw)));`;
	// what the process printed before the ring dump, and the ring lines it dumped
	const split = (stdout) => {
		const at = stdout.lastIndexOf("RING ");
		return { printed: stdout.slice(0, at), ring: JSON.parse(stdout.slice(at + 5)).join("\n") };
	};

	it("hides a secret variable value in the printed line and in the ring", () => {
		const { printed, ring } = split(run({ SMTP_PASSWORD: "fake-smtp-password-123" }, script).stdout);
		for (const text of [printed, ring]) {
			assert.ok(!text.includes("fake-smtp-password-123"), text);
			assert.ok(text.includes("Error: bad [hidden]"), text);
		}
	});

	it("hides a value with quotes and a backslash in every form, printed and in the ring", () => {
		const { printed, ring } = split(
			run({ SMTP_PASSWORD: `pa'ss\\word"12345`, ODD: `pa'ss\\word"12345` }, script).stdout,
		);
		for (const text of [printed, ring]) {
			assert.ok(!text.includes("12345"), text);
			assert.ok(text.includes("[hidden]"), text);
		}
	});

	it("hides the base64 of the resolved instance key, from the file or the variable, in the printed line and the ring", () => {
		const keyBytes = Buffer.alloc(32, 7);
		const base64 = keyBytes.toString("base64");
		const root = mkdtempSync(path.join(tmpdir(), "scrub-key-"));
		mkdirSync(path.join(root, "data/npmpro"), { recursive: true });
		writeFileSync(path.join(root, "data/npmpro/secret.key"), keyBytes);
		const keyScript = `import { defaultInstanceKey } from ${JSON.stringify(fileURLToPath(new URL("../lib/instance-key.js", import.meta.url)))};
import { global } from ${JSON.stringify(LOGGER)};
import { backendRing } from ${JSON.stringify(fileURLToPath(new URL("../lib/logs/backend-ring.js", import.meta.url)))};
global.info("before", process.env.KEY_TEXT);
defaultInstanceKey.resolve();
global.info("after", process.env.KEY_TEXT);
console.log("RING " + JSON.stringify(backendRing.ring().last(50).map((entry) => entry.raw)));`;
		const { printed, ring } = split(run({ NPMPRO_TEST_ROOT: root, KEY_TEXT: base64 }, keyScript).stdout);
		for (const text of [printed, ring]) {
			assert.ok(text.includes(`before ${base64}`), text);
			assert.ok(text.includes("after [hidden]"), text);
		}
		const fromEnv = split(run({ NPMPRO_TEST_ROOT: root, SECRET_KEY: base64, KEY_TEXT: base64 }, keyScript).stdout);
		for (const text of [fromEnv.printed, fromEnv.ring]) {
			assert.ok(!text.includes(base64), text);
			assert.ok(text.includes("after [hidden]"), text);
		}
	});

	it("does not create a key or throw when no instance key exists yet", () => {
		const root = mkdtempSync(path.join(tmpdir(), "scrub-nokey-"));
		const out = run(
			{ NPMPRO_TEST_ROOT: root },
			`import { defaultInstanceKey } from ${JSON.stringify(fileURLToPath(new URL("../lib/instance-key.js", import.meta.url)))};
import { global } from ${JSON.stringify(LOGGER)};
defaultInstanceKey.resolve();
global.info("fine");`,
		);
		assert.equal(out.status, 0, out.stderr);
		assert.ok(out.stdout.includes("fine"));
		assert.equal(readdirSync(root).length, 0);
	});

	it("keeps the plain path when no secret value is set", () => {
		const { printed, ring } = split(run({}, script).stdout);
		assert.ok(printed.includes("fake-smtp-password-123"));
		assert.ok(ring.includes("fake-smtp-password-123"));
	});

	it("prints the first argument literally, with and without a secret value set", () => {
		for (const env of [{}, { SMTP_PASSWORD: "fake-smtp-password-123" }]) {
			const { printed } = split(run(env, script).stdout);
			assert.match(printed, LITERAL_LINE, printed);
		}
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
