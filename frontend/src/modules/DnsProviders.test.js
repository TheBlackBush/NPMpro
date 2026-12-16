import assert from "node:assert/strict";
import { it } from "node:test";
import { isOffered, providerOptions, withStoredProvider } from "./DnsProviders.js";

const LIST = [
	{ id: "beget", name: "Beget (old plugin)", deprecated: true },
	{ id: "cloudflare", name: "Cloudflare", deprecated: false },
];

it("offers the providers that are not deprecated", () => {
	assert.deepEqual(providerOptions(LIST, null), [{ value: "cloudflare", label: "Cloudflare" }]);
	assert.deepEqual(providerOptions(undefined, "beget"), []);
	assert.equal(isOffered(LIST, "cloudflare"), true);
	assert.equal(isOffered(LIST, "beget"), false);
	assert.equal(isOffered(LIST, "cloudxns"), false);
	assert.equal(isOffered(undefined, "cloudflare"), false);
});

it("keeps a deprecated provider where it is stored", () => {
	assert.deepEqual(providerOptions(withStoredProvider(LIST, "beget"), "beget"), [
		{ value: "beget", label: "Beget (old plugin)" },
		{ value: "cloudflare", label: "Cloudflare" },
	]);
});

it("shows the key of a removed provider where it is stored, and offers it nowhere", () => {
	const providers = withStoredProvider(LIST, "cloudxns");
	assert.deepEqual(providerOptions(providers, "cloudxns").at(-1), { value: "cloudxns", label: "cloudxns" });
	assert.equal(providerOptions(providers, "cloudflare").length, 1);
	assert.equal(isOffered(providers, "cloudxns"), false);
	// its values are INI text, so a new secret can be entered
	assert.equal(providers.at(-1).fields, null);
});

it("adds nothing for a listed provider, no provider or a list that still loads", () => {
	assert.equal(withStoredProvider(LIST, "cloudflare"), LIST);
	assert.equal(withStoredProvider(LIST, null), LIST);
	assert.equal(withStoredProvider(LIST, ""), LIST);
	assert.equal(withStoredProvider(undefined, "cloudxns"), undefined);
});
