import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SECRET_KEYS, scrub } from "../lib/logs/scrub.js";

const HIDDEN = "[hidden]";
// biome-ignore lint/security/noSecrets: a fake token for the tests
const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
const PEM = (kind) => `-----BEGIN ${kind}-----\nMIIEvQIBADANBgkq\nhkiG9w0BAQEFAASC\n-----END ${kind}-----`;

const SECRET_ROWS = [
	["Authorization: Bearer abc.def.ghi", "abc.def.ghi"],
	["authorization: Basic dXNlcjpwYXNz", "dXNlcjpwYXNz"],
	[`got ${JWT} here`, JWT],
	// biome-ignore lint/security/noSecrets: fake values for the tests
	["password=hunter2", "hunter2"],
	["client_secret=xyz&x=1", "xyz"],
	["'password' => 'm1'", "m1"],
	['"license_key": "MM-KEY"', "MM-KEY"],
	['{"apiKey":"k1"}', "k1"],
	["smtp_password: 'p w'", "p w"],
	["https://user:pw@example.com/path", "user:pw"],
	["https://x.example/cb?code=abc&state=1", "code=abc"],
	[`key follows\n${PEM("PRIVATE KEY")}\nafter`, "MIIEvQIBADANBgkq"],
	[PEM("EC PRIVATE KEY"), "hkiG9w0BAQEFAASC"],
	['password="a \\"b\\" c" next', "b"],
	["password='it''s' x", "s'"],
	["-----BEGIN PRIVATE KEY-----\nMIIabcsecretbody\nmore", "MIIabcsecretbody"],
	["X-Api-Key: v8k2", "v8k2"],
	["api-key=v8k2", "v8k2"],
	["private-key=v8k2", "v8k2"],
	["secret_key=v8k2", "v8k2"],
	["secretKey=v8k2", "v8k2"],
	["curl -H Bearer xxxxxxxx1234", "xxxxxxxx1234"],
	['Authorization: "Bearer abc def"', "def"],
	[`GET https://x.example/a/${JWT}/b`, JWT],
];

const SAME_ROWS = [
	"token_valid_after updated",
	"Password changed for user 3",
	"Certificate #4 renewed for example.com",
	"GET https://example.com/plain/path done",
];

describe("scrub", () => {
	for (const [input, secret] of SECRET_ROWS) {
		it(`hides the secret in ${JSON.stringify(input.slice(0, 40))}`, () => {
			const out = scrub(input);
			assert.ok(!out.includes(secret), out);
			assert.ok(out.includes(HIDDEN), out);
		});
	}

	for (const input of SAME_ROWS) {
		it(`leaves ${JSON.stringify(input)} unchanged`, () => {
			assert.equal(scrub(input), input);
		});
	}

	it("keeps the key name and the text around the value", () => {
		// biome-ignore lint/security/noSecrets: fake values for the tests
		assert.equal(scrub("password=hunter2 next"), "password=[hidden] next");
		// biome-ignore lint/security/noSecrets: fake values for the tests
		assert.equal(scrub("client_secret=xyz&x=1"), "client_secret=[hidden]&x=1");
		assert.equal(scrub('"license_key": "MM-KEY"'), '"license_key": "[hidden]"');
		assert.equal(scrub("smtp_password: 'p w'"), "smtp_password: '[hidden]'");
		assert.equal(scrub("dbToken=abc"), "dbToken=[hidden]");
	});

	it("rewrites URL userinfo and the whole query", () => {
		assert.equal(scrub("https://user:pw@example.com/path"), "https://[hidden]@example.com/path");
		assert.equal(scrub("https://x.example/cb?code=abc&state=1 ok"), "https://x.example/cb?[hidden] ok");
	});

	it("hides the whole PEM block and keeps surrounding lines", () => {
		const out = scrub(`before\n${PEM("PRIVATE KEY")}\nafter`);
		assert.equal(out, `before\n${HIDDEN}\nafter`);
	});

	it("hides the whole value of an escaped or doubled quote", () => {
		// biome-ignore lint/security/noSecrets: fake values for the tests
		assert.equal(scrub('password="a \\"b\\" c" next'), 'password="[hidden]" next');
		assert.equal(scrub('{"password":"a\\"b"}'), '{"password":"[hidden]"}');
		// biome-ignore lint/security/noSecrets: fake values for the tests
		assert.equal(scrub("password='it''s' x"), "password='[hidden]' x");
	});

	it("hides the rest of the line after a quote that never closes", () => {
		// biome-ignore lint/security/noSecrets: fake values for the tests
		assert.equal(scrub('password="abc def'), 'password="[hidden]');
		// biome-ignore lint/security/noSecrets: fake values for the tests
		assert.equal(scrub("password='abc"), "password='[hidden]");
		// biome-ignore lint/security/noSecrets: fake values for the tests
		assert.equal(scrub('x password="abc def\nnext line'), 'x password="[hidden]\nnext line');
	});

	it("hides a PEM without an END line to the end of the text", () => {
		assert.equal(scrub("a -----BEGIN PRIVATE KEY-----\nMIIabc\nmore"), `a ${HIDDEN}`);
	});

	it("is stable when applied twice", () => {
		for (const [input] of SECRET_ROWS) {
			assert.equal(scrub(scrub(input)), scrub(input));
		}
	});

	it("lists the secret keys", () => {
		for (const key of [
			"password",
			"api_key",
			"apiKey",
			"licenseKey",
			"clientSecret",
			"privateKey",
			"credentials",
		]) {
			assert.ok(SECRET_KEYS.includes(key), key);
		}
	});

	it("scrubs a 16 KB adversarial line quickly", () => {
		const lines = [
			"a".repeat(16384),
			"password".repeat(2048),
			`${"https://".repeat(2048)}`,
			`-----BEGIN PRIVATE KEY-----${"x".repeat(16000)}`,
			"eyJ".repeat(5000),
			`${"a=".repeat(8000)}`,
			`token${"=".repeat(16000)}`,
			`Authorization: ${" ".repeat(16000)}`,
			`${"?a=b".repeat(4000)}`,
			"-----BEGIN PRIVATE KEY-----".repeat(600),
			"Bearer ".repeat(2000),
			`Authorization: "${"a ".repeat(8000)}`,
			`password="${"\\".repeat(16000)}`,
			`password='${"'".repeat(16000)}`,
			"api-".repeat(4000),
			`password="${"a ".repeat(8000)}`,
			`password='${"a ".repeat(8000)}`,
			'password="'.repeat(2000),
			"x-api-key".repeat(1800),
		];
		for (const line of lines) {
			const start = performance.now();
			scrub(line);
			assert.ok(performance.now() - start < 100, line.slice(0, 20));
		}
	});
});
