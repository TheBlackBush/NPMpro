import assert from "node:assert/strict";
import { it } from "node:test";
import { shadowedNames } from "./ShadowedNote.js";

const LOCKED_BY = {
	clientId: "OIDC_CLIENT_ID",
	issuerUrl: "OIDC_ISSUER_URL",
	trustedIps: "TRUST_IP",
	trustCloudflare: "TRUST_CLOUDFLARE",
	timeZone: "TZ",
};

it("names the variables of the shadowed keys, sorted", () => {
	assert.deepEqual(shadowedNames(["issuer_url", "client_id"], LOCKED_BY), ["OIDC_CLIENT_ID", "OIDC_ISSUER_URL"]);
});

it("reads camelCase and snake_case keys alike", () => {
	assert.deepEqual(shadowedNames(["clientId"], LOCKED_BY), ["OIDC_CLIENT_ID"]);
	assert.deepEqual(shadowedNames(["client_id"], LOCKED_BY), ["OIDC_CLIENT_ID"]);
});

it("keeps only the keys of the card when it names them", () => {
	const shadowed = ["client_id", "issuer_url", "time_zone"];
	assert.deepEqual(shadowedNames(shadowed, LOCKED_BY, ["clientId", "issuerUrl"]), [
		"OIDC_CLIENT_ID",
		"OIDC_ISSUER_URL",
	]);
	assert.deepEqual(shadowedNames(shadowed, LOCKED_BY, ["timeZone"]), ["TZ"]);
	assert.deepEqual(shadowedNames(shadowed, LOCKED_BY, ["trustedIps"]), []);
});

it("lists a variable once when two keys share it", () => {
	assert.deepEqual(
		shadowedNames(["trusted_ips", "trust_cloudflare"], { ...LOCKED_BY, trustCloudflare: "TRUST_IP" }),
		["TRUST_IP"],
	);
});

it("skips a key without a variable name", () => {
	assert.deepEqual(shadowedNames(["client_id", "scopes"], LOCKED_BY), ["OIDC_CLIENT_ID"]);
});

it("gives nothing for an empty or missing list", () => {
	assert.deepEqual(shadowedNames([], LOCKED_BY), []);
	assert.deepEqual(shadowedNames(undefined, LOCKED_BY), []);
	assert.deepEqual(shadowedNames(["client_id"], undefined), []);
});
