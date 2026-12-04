import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { SECRET_KEYS, scrub } from "../lib/logs/scrub.js";
import { sealedValues } from "../lib/value-registry.js";

const PLUGINS = JSON.parse(readFileSync(new URL("../certbot/dns-plugins.json", import.meta.url), "utf8"));
const CREDENTIAL_KEY = /(?:key|secret|token|pass|passwd|password|auth|credentials?)$/iu;
const INI_LINE = /^\s*(?<key>[A-Za-z0-9_.-]+)\s*=\s*(?<value>\S.*)$/u;
const QUOTES = /^"|"$/gu;
// the whole value is gone: only the separator and [hidden], quoted when the value was
const HIDDEN_VALUE = /^\s*=\s*(?<quote>"?)\[hidden\]\k<quote>$/u;

/** Every `key = value` line of the DNS plugins' credential examples whose key names a secret. */
const credentialLines = () =>
	Object.entries(PLUGINS).flatMap(([plugin, { credentials = "" }]) =>
		credentials.split("\n").flatMap((line) => {
			const pair = INI_LINE.exec(line)?.groups;
			return pair && CREDENTIAL_KEY.test(pair.key) ? [{ plugin, line, ...pair }] : [];
		}),
	);

const HIDDEN = "[hidden]";
// biome-ignore lint/security/noSecrets: a fake value for the tests
const FAKE_VALUE = "abcdefgh1234";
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
	// biome-ignore lint/security/noSecrets: fake values for the tests
	["dns_cloudflare_api_key = 0123456789abcdef", "0123456789abcdef"],
	["dns_linode_key=v8k2", "v8k2"],
	["x dns_wedos_auth: v8k2", "v8k2"],
	["dns_eurodns_apiKey = v8k2", "v8k2"],
	["dns_easydns_userkey=v8k2", "v8k2"],
	["{ client_secret: [ 'S1' ], user: 'u' }", "S1"],
	["{ password: { value: 'S2' } }", "S2"],
	["credentials: 'a = S3\\n' +   'b = S3'", "S3"],
	["x dns_arvan_key = Apikey 5fb4e76f-ac91", "5fb4e76f"],
	["x dns_mchost24_api_token=<insert token S4>", "S4"],
	["POST /api/x?code=abc&state=1: Error", "code=abc"],
];

const SAME_ROWS = [
	"token_valid_after updated",
	"Password changed for user 3",
	"Certificate #4 renewed for example.com",
	"GET https://example.com/plain/path done",
	"monkey: 3",
	"passive=yes",
	"author: Jane",
	"keyboard: us",
	"Certificate key file written",
	"the auth step failed: timeout",
	"key: 3",
	"bypass=1",
	"oauth: on",
	"Did you mean /api/x? yes",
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

	it("hides the query of a path-only URL", () => {
		assert.equal(scrub("POST /api/x?code=abc&state=1: Error"), "POST /api/x?[hidden]: Error");
		assert.equal(scrub("GET /?dns_x_api_key=v"), "GET /?[hidden]");
		assert.equal(scrub('"/a/b?x=1"'), '"/a/b?[hidden]"');
		assert.equal(scrub("Did you mean /api/x? yes"), "Did you mean /api/x? yes");
		assert.equal(scrub("and/or?x=1"), "and/or?x=1");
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

	it("hides the value of every DNS credential key of the plugin list", () => {
		const lines = credentialLines();
		assert.ok(lines.length > 100, `${lines.length} lines`);
		const kept = lines.filter(({ line, key, value }) => {
			const out = scrub(line);
			const after = out.slice(out.indexOf(key) + key.length);
			return !(out.includes(key) && HIDDEN_VALUE.test(after) && !after.includes(value.replace(QUOTES, "")));
		});
		assert.deepEqual(
			kept.map(({ plugin, line }) => `${plugin}: ${line.trim()}`),
			[],
		);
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

	it("scrubs a 16 KB adversarial line in linear time", () => {
		const fill = (part) => part.repeat(Math.ceil(16384 / part.length));
		const lines = [
			"a://",
			"ab://x",
			"/a",
			" /a",
			"-----BEGIN PRIVATE KEY-----",
			"-----BEGIN PRIVATE KEY-----x-----END PRIVATE KEY-----",
			"dns_a_key = ",
			"password: [",
			"password: {",
			"password: <",
			"password: 'a' + ",
			"x_key=",
			"monkey: ",
			"GET /x?a: ",
		].map(fill);
		const median = (line) => {
			const runs = [];
			for (let i = 0; i < 7; i++) {
				const start = performance.now();
				scrub(line);
				runs.push(performance.now() - start);
			}
			return runs.toSorted((a, b) => a - b)[3];
		};
		for (const line of lines) {
			assert.ok(line.length >= 16000 && line.length <= 16384 + 64, `${line.slice(0, 12)} ${line.length}`);
			const took = median(line);
			assert.ok(took < 10, `${line.slice(0, 20)}: ${took.toFixed(1)} ms`);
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

describe("scrub and the registry", () => {
	it("hides the value of every sealed name (values and url never reach a log)", () => {
		const names = new Set(sealedValues().map((entry) => entry.key));
		for (const name of names) {
			if (name === "values" || name === "url") continue;
			const out = scrub(`${name}=${FAKE_VALUE}`);
			assert.equal(out.includes(FAKE_VALUE), false, name);
		}
		assert.ok(SECRET_KEYS.includes("eab_kid"));
		assert.ok(SECRET_KEYS.includes("passphrase"));
	});
});
