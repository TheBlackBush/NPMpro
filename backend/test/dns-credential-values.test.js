import assert from "node:assert/strict";
import { it } from "node:test";
import dnsFields from "../certbot/dns-fields.json" with { type: "json" };
import dnsPlugins from "../certbot/dns-plugins.json" with { type: "json" };
import {
	buildValues,
	credentialFields,
	credentialKey,
	getFieldDefinition,
	publicView,
	secretValuesOf,
	toIni,
} from "../lib/dns-credential-values.js";

const apiKeyRequired = /API key/u;
const unknownKeyDns = /dns_other/u;
const lineBreakError = /line break/u;
const oneOfError = /one of/u;
const globalKeyRequired = /Global API key/u;
const tokenRequired = /Token/u;
const credentialsRequired = /credentials/u;
const noDefinitionError = /no field definition/u;
const eitherError = /either/u;
const secretValue = /secret"/u;
const cannotStoreError = /cannot be stored/u;
const templateLineBreak = /\r?\n/u;

const f = (pairs) => Object.entries(pairs).map(([key, value]) => ({ key, value }));

it("every field definition belongs to a known provider and its keys appear in the plugin template", () => {
	for (const [provider, def] of Object.entries(dnsFields)) {
		assert.ok(dnsPlugins[provider], `unknown provider ${provider}`);
		for (const field of def.fields) {
			assert.ok(
				dnsPlugins[provider].credentials.includes(field.key),
				`${provider}: ${field.key} not in template`,
			);
		}
	}
});

it("providers without a definition return null", () => {
	assert.equal(getFieldDefinition("google"), null);
});

it("fields build values and INI lines in definition order", () => {
	const values = buildValues("porkbun", { fields: f({ dns_porkbun_secret: "s", dns_porkbun_key: "k" }) }, null);
	assert.deepEqual(values, { fields: { dns_porkbun_key: "k", dns_porkbun_secret: "s" } });
	assert.equal(toIni(values), "dns_porkbun_key = k\ndns_porkbun_secret = s\n");
});

it("values are trimmed and empty optional fields are left out", () => {
	const values = buildValues("desec", { fields: f({ dns_desec_token: " t ", dns_desec_endpoint: "" }) }, null);
	assert.deepEqual(values, { fields: { dns_desec_token: "t" } });
});

it("a missing required field is rejected", () => {
	assert.throws(() => buildValues("namecheap", { fields: f({ dns_namecheap_username: "u" }) }, null), apiKeyRequired);
});

it("an unknown field key is rejected", () => {
	assert.throws(
		() => buildValues("vultr", { fields: f({ dns_vultr_key: "k", dns_other: "x" }) }, null),
		unknownKeyDns,
	);
});

it("a newline in a value is rejected", () => {
	assert.throws(
		() => buildValues("vultr", { fields: f({ dns_vultr_key: "k\ndns_injected = 1" }) }, null),
		lineBreakError,
	);
	assert.throws(() => buildValues("vultr", { fields: f({ dns_vultr_key: "k\rx" }) }, null), lineBreakError);
});

it("one_of requires exactly one complete group", () => {
	const token = buildValues("cloudflare", { fields: f({ dns_cloudflare_api_token: "t" }) }, null);
	assert.deepEqual(token, { fields: { dns_cloudflare_api_token: "t" } });
	assert.throws(() => buildValues("cloudflare", { fields: [] }, null), oneOfError);
	assert.throws(
		() =>
			buildValues(
				"cloudflare",
				{
					fields: f({
						dns_cloudflare_api_token: "t",
						dns_cloudflare_email: "a@b.c",
						dns_cloudflare_api_key: "k",
					}),
				},
				null,
			),
		oneOfError,
	);
	assert.throws(
		() => buildValues("cloudflare", { fields: f({ dns_cloudflare_email: "a@b.c" }) }, null),
		globalKeyRequired,
	);
});

it("an empty secret keeps the previous value of the same provider", () => {
	const previous = { fields: { dns_namecheap_username: "u", dns_namecheap_api_key: "old" } };
	const values = buildValues(
		"namecheap",
		{ fields: f({ dns_namecheap_username: "u2", dns_namecheap_api_key: "" }) },
		previous,
	);
	assert.deepEqual(values, { fields: { dns_namecheap_username: "u2", dns_namecheap_api_key: "old" } });
});

it("previous values of other keys are not used", () => {
	const previous = { fields: { dns_vultr_key: "old" } };
	assert.throws(() => buildValues("duckdns", { fields: f({ dns_duckdns_token: "" }) }, previous), tokenRequired);
});

it("ini fallback is used for providers without a definition and keeps the old text when empty", () => {
	assert.deepEqual(buildValues("google", { ini: "dns_google_credentials = /x.json" }, null), {
		ini: "dns_google_credentials = /x.json",
	});
	assert.deepEqual(buildValues("google", { ini: "" }, { ini: "old" }), { ini: "old" });
	assert.throws(() => buildValues("google", { ini: "" }, null), credentialsRequired);
	assert.throws(() => buildValues("google", { fields: f({ a: "b" }) }, null), noDefinitionError);
});

it("ini is accepted for defined providers too (migrated credentials)", () => {
	assert.deepEqual(buildValues("vultr", { ini: "dns_vultr_key = k" }, null), { ini: "dns_vultr_key = k" });
	assert.equal(toIni({ ini: "dns_vultr_key = k" }), "dns_vultr_key = k\n");
});

it("passing both ini and fields is rejected", () => {
	assert.throws(() => buildValues("vultr", { ini: "x", fields: f({ dns_vultr_key: "k" }) }, null), eitherError);
});

it("publicView never contains secret values", () => {
	const view = publicView("namecheap", { fields: { dns_namecheap_username: "u", dns_namecheap_api_key: "secret" } });
	assert.deepEqual(view, {
		fields: [
			{ key: "dns_namecheap_username", value: "u", is_set: true },
			{ key: "dns_namecheap_api_key", is_set: true },
		],
		ini_set: false,
	});
	assert.ok(!secretValue.test(JSON.stringify(view)));
	assert.deepEqual(publicView("google", { ini: "x" }), { fields: [], ini_set: true });
});

it("publicView of undecryptable values marks nothing as set", () => {
	assert.deepEqual(publicView("vultr", null), { fields: [{ key: "dns_vultr_key", is_set: false }], ini_set: false });
});

it("a submitted token replaces a saved global key without restoring it", () => {
	const previous = { fields: { dns_cloudflare_email: "a@b.c", dns_cloudflare_api_key: "k" } };
	const values = buildValues("cloudflare", { fields: f({ dns_cloudflare_api_token: "t" }) }, previous);
	assert.deepEqual(values, { fields: { dns_cloudflare_api_token: "t" } });
});

it("a submitted global group does not keep a saved token", () => {
	const previous = { fields: { dns_cloudflare_api_token: "t" } };
	assert.throws(
		() =>
			buildValues(
				"cloudflare",
				{ fields: f({ dns_cloudflare_email: "a@b.c", dns_cloudflare_api_key: "" }) },
				previous,
			),
		globalKeyRequired,
	);
});

it("an empty global key keeps the saved key of the same group", () => {
	const previous = { fields: { dns_cloudflare_email: "a@b.c", dns_cloudflare_api_key: "k" } };
	const values = buildValues(
		"cloudflare",
		{ fields: f({ dns_cloudflare_email: "new@b.c", dns_cloudflare_api_key: "" }) },
		previous,
	);
	assert.deepEqual(values, { fields: { dns_cloudflare_email: "new@b.c", dns_cloudflare_api_key: "k" } });
});

it("with nothing submitted, the group saved in the previous values is kept", () => {
	const previous = { fields: { dns_cloudflare_api_token: "t" } };
	const values = buildValues(
		"cloudflare",
		{ fields: f({ dns_cloudflare_api_token: "", dns_cloudflare_email: "", dns_cloudflare_api_key: "" }) },
		previous,
	);
	assert.deepEqual(values, { fields: { dns_cloudflare_api_token: "t" } });
});

const apiKeyOf = (value) => buildValues("cloudflare", { fields: f({ dns_cloudflare_api_token: value }) }, null);

it("toIni quotes values that certbot would misparse", () => {
	assert.equal(toIni({ fields: { k: "a#b" } }), 'k = "a#b"\n');
	assert.equal(toIni({ fields: { k: "a,b" } }), 'k = "a,b"\n');
	assert.equal(toIni({ fields: { k: 'say "hi"' } }), `k = 'say "hi"'\n`);
	assert.equal(toIni({ fields: { k: `it's "x"` } }), `k = """it's "x""""\n`);
	assert.equal(toIni({ fields: { k: "plain" } }), "k = plain\n");
});

it("buildValues rejects values that cannot be quoted and any control character", () => {
	assert.throws(() => apiKeyOf(`a"""b'c`), cannotStoreError);
	assert.throws(() => apiKeyOf("a\tb"), lineBreakError);
});

const endpointChangeError = /requires entering .* again/u;

it("a changed endpoint needs the secrets again, an unchanged one keeps them", () => {
	const previous = {
		fields: { dns_pdns_endpoint: "https://pdns.example", dns_pdns_api_key: "old", dns_pdns_server_id: "localhost" },
	};
	const moved = f({
		dns_pdns_endpoint: "https://elsewhere.example",
		dns_pdns_api_key: "",
		dns_pdns_server_id: "localhost",
	});
	assert.throws(() => buildValues("powerdns", { fields: moved }, previous), endpointChangeError);
	const movedWithKey = f({
		dns_pdns_endpoint: "https://elsewhere.example",
		dns_pdns_api_key: "new",
		dns_pdns_server_id: "localhost",
	});
	assert.equal(buildValues("powerdns", { fields: movedWithKey }, previous).fields.dns_pdns_api_key, "new");
	const same = f({ dns_pdns_endpoint: "https://pdns.example", dns_pdns_api_key: "", dns_pdns_server_id: "other" });
	assert.equal(buildValues("powerdns", { fields: same }, previous).fields.dns_pdns_api_key, "old");
});

it("text fields marked endpoint count as endpoints too", () => {
	const previous = {
		fields: { dns_rfc2136_server: "192.0.2.1", dns_rfc2136_name: "key.", dns_rfc2136_secret: "old" },
	};
	const moved = f({ dns_rfc2136_server: "198.51.100.7", dns_rfc2136_name: "key.", dns_rfc2136_secret: "" });
	assert.throws(() => buildValues("rfc2136", { fields: moved }, previous), endpointChangeError);
	const ovh = {
		fields: {
			dns_ovh_endpoint: "ovh-eu",
			dns_ovh_application_key: "a",
			dns_ovh_application_secret: "s",
			dns_ovh_consumer_key: "c",
		},
	};
	const ovhMoved = f({ dns_ovh_endpoint: "ovh-ca", dns_ovh_application_key: "a" });
	assert.throws(() => buildValues("ovh", { fields: ovhMoved }, ovh), endpointChangeError);
	// a new credential has nothing saved to carry over
	assert.throws(() => buildValues("rfc2136", { fields: moved }, null), /required/u);
});

it("credentialFields reads a fields credential as is and an ini credential line by line", () => {
	assert.deepEqual(credentialFields({ fields: { a: "1" } }), { a: "1" });
	assert.deepEqual(credentialFields({ ini: "dns_cloudflare_api_token = T\n# c\n; d\n\nbad line\nk=v=w\n" }), {
		dns_cloudflare_api_token: "T",
		k: "v=w",
	});
	assert.deepEqual(credentialFields(null), {});
});

it("secretValuesOf returns the secret field values, or every value without a field list", () => {
	assert.deepEqual(secretValuesOf("cloudflare", { dns_cloudflare_email: "a@b.c", dns_cloudflare_api_key: "K" }), [
		"K",
	]);
	assert.deepEqual(secretValuesOf("google", { a: "x", b: "", c: "y" }), ["x", "y"]);
});

it("credentialFields and toIni are inverses for quoted values and drop inline comments", () => {
	const fields = {
		a: "plain",
		b: "has#hash",
		c: "com,ma",
		d: 'say "hi"',
		e: "it's",
		f: " lead",
		g: "trail ",
		h: `both "x" and 'y'`,
		i: "# starts",
	};
	assert.deepEqual(credentialFields({ ini: toIni({ fields }) }), fields);
	assert.deepEqual(credentialFields({ ini: "k = v # note\nq = \"a#b\" # note\nr = 'x'\n" }), {
		k: "v",
		q: "a#b",
		r: "x",
	});
});

it("credentialKey is the sorted pairs of credentialFields, equal for any spelling, null without a field", () => {
	assert.equal(credentialKey({ fields: { b: "2", a: "1" } }), "a=1\nb=2");
	assert.equal(credentialKey({ ini: "# c\nb = '2'\na = 1 # x" }), "a=1\nb=2");
	assert.equal(credentialKey({ ini: 'a = "#1"\na = 3' }), "a=3");
	assert.equal(credentialKey({ ini: "# only a comment" }), null);
	assert.equal(credentialKey({ fields: {} }), null);
});

const iniOf = (ini, previous = null) => buildValues("acmedns", { ini }, previous);
const namelessLine = (line) => ({
	message: `Line ${line} has no name. Write it as name = value.`,
	message_i18n: "error.dns-credential-line",
	message_values: { line },
});

it("the template of every provider passes the line check", () => {
	const providers = Object.entries(dnsPlugins);
	assert.ok(providers.length >= 90, `${providers.length} providers`);
	for (const [provider, { credentials }] of providers) {
		assert.doesNotThrow(() => buildValues(provider, { ini: credentials }, null), provider);
		const crlf = credentials.split(templateLineBreak).join("\r\n");
		assert.doesNotThrow(() => buildValues(provider, { ini: crlf }, null), provider);
	}
});

it("comments, sections and JSON text are accepted", () => {
	const json = '\n  {\n\t"type": "service_account",\n\t"private_key": "abc"\n}\n';
	assert.deepEqual(iniOf(json), { ini: json.trim() });
	for (const ini of [
		"# a note without a name\n\n  # indented\nk = v",
		"[default]\nk = v\n[[nested]] # a note\nk = v\n [ spaced ] \nk = v",
		"k =\r\n\r\n# c\r\nother=v",
	]) {
		assert.deepEqual(iniOf(ini), { ini });
	}
});

it("the lines of a triple quoted value need no name", () => {
	for (const quote of ['"""', "'''"]) {
		const ini = `k = ${quote}first\nsecond\n\nlast${quote} # note\nother = v`;
		assert.deepEqual(iniOf(ini), { ini });
		assert.throws(() => iniOf(`k = ${quote}v${quote}\nbare`), namelessLine(2));
		assert.throws(() => iniOf(`k = ${quote}\nfirst\n${quote}\nbare`), namelessLine(4));
		// never closed: certbot reports that itself
		assert.doesNotThrow(() => iniOf(`k = ${quote}\nfirst\nsecond`));
	}
});

it("a line without a name is refused with its number only", () => {
	for (const line of ["TOKEN-SECRET", "= TOKEN-SECRET", "  =TOKEN-SECRET", "; TOKEN-SECRET", "[TOKEN-SECRET"]) {
		assert.throws(
			() => iniOf(`k = v\n${line}\n`),
			(err) => {
				assert.deepEqual(
					{ message: err.message, message_i18n: err.message_i18n, message_values: err.message_values },
					namelessLine(2),
				);
				assert.equal(`${err.stack}${JSON.stringify(err)}`.includes("TOKEN-SECRET"), false);
				return true;
			},
		);
	}
});

it("the line number counts the text as typed, leading blank lines included", () => {
	assert.throws(() => iniOf("\n\r\n  \nbare"), namelessLine(4));
});

it("the saved text is kept and not checked again", () => {
	const previous = { ini: "k = v\nbare\n" };
	assert.deepEqual(iniOf("k = v\nbare", previous), { ini: "k = v\nbare" });
	assert.deepEqual(iniOf("", previous), previous);
	assert.throws(() => iniOf("k = w\nbare", previous), namelessLine(2));
});

it("leaves the text of the providers that read it with configparser unchecked", () => {
	for (const ini of [
		"[spaceship]\n; my keys\napi_key=a\napi_secret=b",
		"[spaceship]\napi_key: a\napi_secret: b",
		"[x]\na = b\n  c",
	]) {
		for (const provider of ["spaceship", "oci"]) assert.deepEqual(buildValues(provider, { ini }, null), { ini });
	}
});

it("counts a lone carriage return as a line end", () => {
	assert.throws(() => buildValues("acmedns", { ini: "k = v\rbare" }, null), {
		message_i18n: "error.dns-credential-line",
		message_values: { line: 2 },
	});
});
