import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseStartupSettings, shadowedOf, startupShadowed } from "../lib/shadowed-settings.js";

describe("shadowedOf", () => {
	it("runtime group: a locked key with a different saved value is hidden, an equal one is not", () => {
		const out = shadowedOf({
			group: "network",
			stored: { trust_cloudflare: true, rate: 5, other: 1 },
			envValues: { trust_cloudflare: true, rate: 9 },
			locked: ["trust_cloudflare", "rate", "other"],
		});
		assert.deepEqual(out, ["other", "rate"]);
	});

	it("compares objects and arrays by their JSON", () => {
		assert.deepEqual(
			shadowedOf({
				stored: { a: [1, 2], b: { x: 1 } },
				envValues: { a: [1, 2], b: { x: 2 } },
				locked: ["a", "b"],
			}),
			["b"],
		);
	});

	it("a key without a saved value is never hidden", () => {
		const base = { envValues: { a: "x", b: "x", c: "x" }, locked: ["a", "b", "c"] };
		assert.deepEqual(shadowedOf({ ...base, stored: {} }), []);
		assert.deepEqual(shadowedOf({ ...base, stored: { a: null, b: "", c: undefined } }), []);
	});

	it("an unlocked key is never hidden", () => {
		assert.deepEqual(shadowedOf({ stored: { a: "1" }, envValues: { a: "2" }, locked: [] }), []);
	});

	for (const [group, secret, plain] of [
		["oidc", "client_secret", "issuer"],
		["email", "password", "host"],
		["notifications", "webhook_secret", "url"],
		["monitoring", "token", "interval"],
		["geoip", "license_key", "edition"],
		["crowdsec", "api_key", "lapi_url"],
	]) {
		it(`${group}: a saved secret counts, a plain key only when it differs`, () => {
			const stored = { [secret]: "fake-secret-value", [plain]: "same" };
			const envValues = { [secret]: "fake-secret-value", [plain]: "same" };
			assert.deepEqual(shadowedOf({ group, stored, envValues, locked: [secret, plain], secretKeys: [secret] }), [
				secret,
			]);
			assert.deepEqual(
				shadowedOf({
					group,
					stored: { ...stored, [plain]: "other" },
					envValues,
					locked: [secret, plain],
					secretKeys: [secret],
				}),
				[plain, secret].sort((a, b) => a.localeCompare(b)),
			);
			assert.deepEqual(
				shadowedOf({
					group,
					stored: { [plain]: "same" },
					envValues,
					locked: [secret, plain],
					secretKeys: [secret],
				}),
				[],
			);
		});
	}

	it("answers names only, never a value", () => {
		const out = shadowedOf({
			stored: { password: "fake-smtp-password-123" },
			envValues: {},
			locked: ["password"],
			secretKeys: ["password"],
		});
		assert.ok(!JSON.stringify(out).includes("fake-smtp"));
	});
});

describe("startupShadowed", () => {
	const file = parseStartupSettings(
		[
			"# comment",
			"TZ=Europe/Berlin",
			"GOA=true",
			"goaccess_keep_days=10",
			"goaccess_real_os=false",
			"ACME_SERVER=https://ca.example.test/dir",
			"junk=1",
			"",
		].join("\n"),
	);

	it("parses the known names, the last line wins", () => {
		assert.deepEqual(
			Object.keys(file).sort((a, b) => a.localeCompare(b)),
			["ACME_SERVER", "GOA", "goaccess_keep_days", "goaccess_real_os", "TZ"],
		);
		assert.equal(parseStartupSettings("TZ=UTC\nTZ=Asia/Tokyo\n").TZ, "Asia/Tokyo");
		assert.deepEqual(parseStartupSettings(undefined), {});
	});

	it("is empty when the user set none of the variables", () => {
		assert.deepEqual(startupShadowed({ fileValues: file, userEnv: { TZ: "UTC", NPMPRO_USER_ENV: "PATH" } }), []);
		assert.deepEqual(startupShadowed({ fileValues: {}, userEnv: { TZ: "UTC" } }), []);
	});

	it("lists TZ, GOA, GoAccess options (through GOACLA) and ACME_SERVER", () => {
		const out = startupShadowed({
			fileValues: file,
			userEnv: { TZ: "UTC", GOA: "false", GOACLA: "--x", ACME_SERVER: "https://other.example.test/dir" },
		});
		assert.deepEqual(out, [
			{ env: "ACME_SERVER", group: "acme", key: "server" },
			{ env: "GOA", group: "logs", key: "goaccess" },
			{ env: "GOACLA", group: "logs", key: "goaccess_keep_days" },
			{ env: "GOACLA", group: "logs", key: "goaccess_real_os" },
			{ env: "TZ", group: "advanced", key: "time_zone" },
		]);
	});

	it("only what the file holds", () => {
		assert.deepEqual(startupShadowed({ fileValues: { TZ: "UTC" }, userEnv: { TZ: "Asia/Tokyo", GOA: "true" } }), [
			{ env: "TZ", group: "advanced", key: "time_zone" },
		]);
	});

	it("honours NPMPRO_USER_ENV (a default exported by envs.sh is not set by the user)", () => {
		const userEnv = { TZ: "UTC", GOA: "false", NPMPRO_USER_ENV: "PATH GOA" };
		assert.deepEqual(startupShadowed({ fileValues: file, userEnv }), [
			{ env: "GOA", group: "logs", key: "goaccess" },
		]);
	});

	it("never holds a value and never lists ACME_EMAIL", () => {
		const out = startupShadowed({ fileValues: file, userEnv: { TZ: "UTC", ACME_EMAIL: "a@example.test" } });
		const text = JSON.stringify(out);
		assert.ok(!text.includes("Berlin") && !text.includes("ACME_EMAIL") && !text.includes("example.test"));
	});
});
