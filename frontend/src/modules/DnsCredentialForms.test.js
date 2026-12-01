import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	defaultGroup,
	keepFetched,
	MAX_SHOWN_ZONES,
	MAX_TEST_DOMAINS,
	pickOptions,
	toPayload,
	valuesBody,
	valuesSignature,
} from "./DnsCredentialForms.js";

const grouped = {
	id: "x",
	oneOf: ["token", "key"],
	fields: [
		{ key: "token", group: "token" },
		{ key: "email", group: "key" },
		{ key: "apiKey", group: "key" },
		{ key: "zone" },
	],
};
const plain = { id: "p", fields: [{ key: "user" }, { key: "pass" }] };
const iniOnly = { id: "i" };
const base = { name: "n", provider: "x", useIni: false, oneOfGroup: "key", ini: "a=1", domains: ["a.com", "b.com"] };

describe("defaultGroup", () => {
	it("is empty without groups", () => {
		assert.equal(defaultGroup(undefined, null), "");
		assert.equal(defaultGroup(plain, null), "");
	});
	it("takes the group of a saved field, else the first group", () => {
		assert.equal(defaultGroup(grouped, { fields: [{ key: "email", isSet: true }] }), "key");
		assert.equal(defaultGroup(grouped, { fields: [{ key: "zone", value: "z" }] }), "token");
		assert.equal(defaultGroup(grouped, null), "token");
	});
});

describe("toPayload", () => {
	const values = { ...base, fieldValues: { token: "t", email: "e", apiKey: "k", zone: "z" } };
	it("sends the fields of the active group only", () => {
		const body = toPayload(values, 5, grouped);
		assert.deepEqual(body.fields, [
			{ key: "email", value: "e" },
			{ key: "apiKey", value: "k" },
			{ key: "zone", value: "z" },
		]);
		assert.equal(body.id, 5);
		assert.equal("ini" in body, false);
		assert.equal("fetchedDomains" in body, false);
	});
	it("has no id for a new credential and blank for a missing value", () => {
		const body = toPayload({ ...values, fieldValues: {} }, "new", plain);
		assert.equal(body.id, undefined);
		assert.deepEqual(body.fields, [
			{ key: "user", value: "" },
			{ key: "pass", value: "" },
		]);
	});
	it("sends the INI text of an INI credential or a provider without fields", () => {
		assert.equal(toPayload({ ...values, useIni: true }, 1, grouped).ini, "a=1");
		assert.equal(toPayload(values, 1, iniOnly).ini, "a=1");
		assert.equal("fields" in toPayload(values, 1, iniOnly), false);
	});
	it("names the fetched chips that are still in the domains", () => {
		const body = toPayload(values, 1, grouped, new Set(["b.com", "gone.com"]));
		assert.deepEqual(body.fetchedDomains, ["b.com"]);
		assert.deepEqual(body.domains, ["a.com", "b.com"]);
		const many = Array.from({ length: 150 }, (_, n) => `n${n}.example`);
		const cut = valuesBody({ ...values, domains: many }, 7, grouped, { domains: true }).domains;
		assert.deepEqual(cut, many.slice(0, MAX_TEST_DOMAINS));
		assert.equal(MAX_TEST_DOMAINS, 100);
	});
});

describe("valuesBody", () => {
	const values = { ...base, fieldValues: { email: "e", apiKey: "" } };
	it("has no id for a new credential and no domains by default", () => {
		const body = valuesBody(values, "new", grouped);
		assert.equal("id" in body, false);
		assert.equal("domains" in body, false);
		assert.equal(body.provider, "x");
		assert.deepEqual(body.fields[0], { key: "email", value: "e" });
	});
	it("has the id of a saved credential and the domains on request", () => {
		const body = valuesBody(values, 7, grouped, { domains: true });
		assert.equal(body.id, 7);
		assert.deepEqual(body.domains, ["a.com", "b.com"]);
	});
	it("sends the INI text for an INI credential", () => {
		assert.deepEqual(valuesBody({ ...values, useIni: true }, "new", grouped), { provider: "x", ini: "a=1" });
	});
});

describe("valuesSignature", () => {
	const values = { ...base, fieldValues: { email: "e" } };
	it("is equal for equal values and ignores the name and domains", () => {
		assert.equal(valuesSignature(values), valuesSignature({ ...values, fieldValues: { email: "e" } }));
		assert.equal(valuesSignature(values), valuesSignature({ ...values, name: "other" }));
		assert.equal(valuesSignature(values), valuesSignature({ ...values, domains: ["z.com"] }));
	});
	it("changes with provider, group, a field or the INI", () => {
		const sig = valuesSignature(values);
		assert.notEqual(sig, valuesSignature({ ...values, provider: "y" }));
		assert.notEqual(sig, valuesSignature({ ...values, oneOfGroup: "token" }));
		assert.notEqual(sig, valuesSignature({ ...values, fieldValues: { email: "f" } }));
		assert.notEqual(sig, valuesSignature({ ...values, ini: "a=2" }));
		assert.notEqual(sig, valuesSignature({ ...values, useIni: true }));
	});
});

describe("pickOptions", () => {
	const zone = (name, state = "free", credentialName = null) => ({ name, state, credentialName });
	it("is empty without an answer", () => {
		assert.deepEqual(pickOptions(undefined, ""), { options: [], hidden: 0 });
	});
	it("sorts by label and marks the zones of another credential disabled", () => {
		const { options, hidden } = pickOptions(
			{ zones: [zone("b.com"), zone("a.com", "other", "Mine"), zone("xn--bcher-kva.example")] },
			"",
		);
		assert.deepEqual(
			options.map((o) => [o.value, o.label, o.disabled, o.credentialName]),
			[
				["a.com", "a.com", true, "Mine"],
				["b.com", "b.com", false, null],
				["xn--bcher-kva.example", "bücher.example", false, null],
			],
		);
		assert.equal(hidden, 0);
	});
	it("filters by a query", () => {
		const { options } = pickOptions({ zones: [zone("a.com"), zone("b.org")] }, "ORG");
		assert.deepEqual(
			options.map((o) => o.value),
			["b.org"],
		);
	});
	it("cuts to the limit and counts the rest", () => {
		const zones = Array.from({ length: 150 }, (_, i) => zone(`z${String(i).padStart(3, "0")}.com`));
		const all = pickOptions({ zones }, "");
		assert.equal(all.options.length, MAX_SHOWN_ZONES);
		assert.equal(all.hidden, 50);
		const some = pickOptions({ zones }, "z14");
		assert.equal(some.options.length, 10);
		assert.equal(some.hidden, 0);
	});
});

describe("keepFetched", () => {
	it("drops the names no longer in the field", () => {
		assert.deepEqual([...keepFetched(new Set(["a.com", "b.com"]), ["b.com", "c.com"])], ["b.com"]);
		assert.deepEqual([...keepFetched(new Set(["a.com"]), undefined)], []);
	});
});
