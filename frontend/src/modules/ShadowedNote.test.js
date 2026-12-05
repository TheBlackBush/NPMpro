import assert from "node:assert/strict";
import { it } from "node:test";
import { ruleShadowedNames, shadowedNames } from "./ShadowedNote.js";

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

it("sign-in rules: merges the OIDC rule keys with the email answer's allow_password_reset only", () => {
	const oidc = {
		shadowed: ["skip_mfa", "client_id"],
		lockedBy: { skipMfa: "OIDC_SKIP_MFA", clientId: "OIDC_CLIENT_ID" },
	};
	const email = {
		shadowed: ["allow_password_reset", "host"],
		lockedBy: { allowPasswordReset: "PASSWORD_RESET_X", host: "SMTP_HOST" },
	};
	assert.deepEqual(ruleShadowedNames(oidc, email), ["OIDC_SKIP_MFA", "PASSWORD_RESET_X"]);
});

it("sign-in rules: falls back to PASSWORD_RESET, lists a shared variable once, copes with no email answer", () => {
	const oidc = { shadowed: ["skip_mfa"], lockedBy: { skipMfa: "PASSWORD_RESET" } };
	const email = { shadowed: ["allow_password_reset"], lockedBy: {} };
	assert.deepEqual(ruleShadowedNames(oidc, email), ["PASSWORD_RESET"]);
	assert.deepEqual(ruleShadowedNames({ shadowed: [], lockedBy: {} }, email), ["PASSWORD_RESET"]);
	assert.deepEqual(ruleShadowedNames({ shadowed: ["skip_mfa"], lockedBy: { skipMfa: "OIDC_SKIP_MFA" } }, undefined), [
		"OIDC_SKIP_MFA",
	]);
	assert.deepEqual(ruleShadowedNames({ shadowed: [], lockedBy: {} }, { shadowed: [], lockedBy: {} }), []);
});
