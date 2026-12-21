import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { oidcCallbackUrl, oidcMissingFields } from "./OidcStatus.js";

describe("oidcCallbackUrl", () => {
	it("builds the backend's address, port included", () => {
		assert.equal(oidcCallbackUrl("npm.example.com"), "https://npm.example.com/api/oidc/callback");
		assert.equal(oidcCallbackUrl("npm.example.com:8443"), "https://npm.example.com:8443/api/oidc/callback");
	});
	it("is empty without a domain and trims spaces", () => {
		assert.equal(oidcCallbackUrl(""), "");
		assert.equal(oidcCallbackUrl("  "), "");
		assert.equal(oidcCallbackUrl(" a.example "), "https://a.example/api/oidc/callback");
	});
	it("falls back while the field is not a string", () => {
		assert.equal(oidcCallbackUrl(undefined, "https://x/api/oidc/callback"), "https://x/api/oidc/callback");
		assert.equal(oidcCallbackUrl(undefined), "");
	});
});

describe("oidcMissingFields", () => {
	const full = { issuerUrl: "https://i", clientId: "c", clientSecretSet: true, redirectDomain: "d.example" };
	it("is empty when the connection is complete", () => {
		assert.deepEqual(oidcMissingFields(full), []);
	});
	it("lists every empty value in the form's order", () => {
		assert.deepEqual(oidcMissingFields({}), ["issuerUrl", "clientId", "clientSecret", "redirectDomain"]);
		assert.deepEqual(oidcMissingFields({ ...full, redirectDomain: "" }), ["redirectDomain"]);
	});
	it("counts an undecryptable secret as missing", () => {
		assert.deepEqual(oidcMissingFields({ ...full, secretError: true }), ["clientSecret"]);
	});
});
