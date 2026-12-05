import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { acmeServerShadowed, shadowedOf } from "../lib/shadowed-settings.js";

describe("shadowedOf", () => {
	it("runtime group: a locked key with a different saved value is hidden, an equal one is not", () => {
		const out = shadowedOf({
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
			assert.deepEqual(shadowedOf({ stored, envValues, locked: [secret, plain], secretKeys: [secret] }), [
				secret,
			]);
			assert.deepEqual(
				shadowedOf({
					stored: { ...stored, [plain]: "other" },
					envValues,
					locked: [secret, plain],
					secretKeys: [secret],
				}),
				[plain, secret].sort((a, b) => a.localeCompare(b)),
			);
			assert.deepEqual(
				shadowedOf({
					stored: { [plain]: "same" },
					envValues,
					locked: [secret, plain],
					secretKeys: [secret],
				}),
				[],
			);
		});
	}

	it("does not list a list value saved in another order, but lists one with another member", () => {
		const envValues = { editions: ["GeoLite2-City", "GeoLite2-Country"], trusted_ips: ["10.0.0.1"] };
		const locked = ["editions", "trusted_ips"];
		assert.deepEqual(
			shadowedOf({ stored: { editions: ["GeoLite2-Country", "GeoLite2-City"] }, envValues, locked }),
			[],
		);
		assert.deepEqual(
			shadowedOf({ stored: { editions: ["GeoLite2-Country", "GeoLite2-ASN"] }, envValues, locked }),
			["editions"],
		);
		assert.deepEqual(shadowedOf({ stored: { trusted_ips: ["10.0.0.1", "10.0.0.2"] }, envValues, locked }), [
			"trusted_ips",
		]);
	});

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

describe("acmeServerShadowed", () => {
	const SAVED = "https://ca.example.test/dir";
	const ENTRY = [{ env: "ACME_SERVER", group: "acme", key: "server" }];

	it("lists the saved CA when ACME_SERVER names another one, names only", () => {
		const out = acmeServerShadowed({ saved: SAVED, userEnv: { ACME_SERVER: "https://other.example.test/dir" } });
		assert.deepEqual(out, ENTRY);
		assert.ok(!JSON.stringify(out).includes("example.test"));
	});

	it("is empty for an equal CA, no saved CA, or a variable the user did not set", () => {
		assert.deepEqual(acmeServerShadowed({ saved: SAVED, userEnv: { ACME_SERVER: SAVED } }), []);
		assert.deepEqual(acmeServerShadowed({ saved: null, userEnv: { ACME_SERVER: SAVED } }), []);
		assert.deepEqual(acmeServerShadowed({ saved: SAVED, userEnv: {} }), []);
		assert.deepEqual(
			acmeServerShadowed({ saved: SAVED, userEnv: { ACME_SERVER: "https://x.test/d", NPMPRO_USER_ENV: "PATH" } }),
			[],
		);
	});
});
