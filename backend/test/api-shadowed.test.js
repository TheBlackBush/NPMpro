import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, it } from "node:test";
import { adminToken } from "./support/admin-token.js";
import { startApi } from "./support/api.js";

// `shadowed` in the settings answers and in the Environment page: the locked keys that hold a saved value the
// environment variable hides (names only). An equal saved value is not hidden; a saved secret always is.

const ZONES = existsSync("/usr/share/zoneinfo/Europe/Berlin") && existsSync("/usr/share/zoneinfo/America/New_York");
const ENV = {
	SMTP_PASSWORD: "env-mail-password",
	SMTP_HOST: "smtp.env.example",
	SMTP_USERNAME: "same-user",
	OIDC_CLIENT_ID: "env-client",
	OIDC_SKIP_MFA: "true",
	TRUST_IP: "10.0.0.1",
	CROWDSEC_LAPI_URL: "http://env.lapi.example:8080",
	CROWDSEC_API_KEY: "env-crowdsec-key",
	GEOIP_ACCOUNT_ID: "222222",
	GEOIP_LICENSE_KEY: "env-geoip-key",
	...(ZONES ? { TZ: "Europe/Berlin" } : {}),
};
const SAVED = {
	email: { password: "sealed-fake", host: "smtp.saved.example", username: "same-user" },
	oidc: { client_id: "saved-client", skip_mfa: true },
	network: { trusted_ips: ["192.0.2.1"] },
	// a stored secret is listed whenever one is saved, even an old plain value equal to the variable
	crowdsec: { api_url: "http://saved.lapi.example:8080", api_key: "env-crowdsec-key" },
	geoip: { account_id: "111111", license_key: "sealed-geoip-fake" },
	advanced: ZONES ? { time_zone: "America/New_York" } : {},
};

const SECRET_VALUES =
	/env-mail-password|sealed-fake|smtp\.saved\.example|env-crowdsec-key|env-geoip-key|sealed-geoip-fake|saved\.lapi/u;
let api;
let admin;
let token;

const save = async (id, meta) => {
	await api.db("setting").where({ id }).delete();
	await api.db("setting").insert({ id, name: id, description: id, value: id, meta: JSON.stringify(meta) });
};

before(async () => {
	api = await startApi({ env: ENV });
	admin = await api.admin();
	token = await adminToken(api);
	for (const [id, meta] of Object.entries(SAVED)) await save(id, meta);
	(await import("../lib/runtime-config.js")).invalidate();
});
after(() => api?.stop());

it("every settings answer lists the keys a variable hides and nothing else", async () => {
	const email = await admin.get("/settings/email");
	assert.deepEqual(email.body.shadowed, ["host", "password"]);
	assert.doesNotMatch(JSON.stringify(email.body), SECRET_VALUES);
	assert.deepEqual((await admin.get("/settings/oidc")).body.shadowed, ["client_id"]);
	assert.deepEqual((await admin.get("/settings/runtime/network")).body.shadowed, ["trusted_ips"]);
	assert.deepEqual((await admin.get("/settings/runtime/advanced")).body.shadowed, ZONES ? ["time_zone"] : []);
	const crowdsec = (await admin.get("/settings/crowdsec")).body;
	assert.deepEqual(crowdsec.shadowed, ["api_key", "api_url"]);
	assert.doesNotMatch(JSON.stringify(crowdsec), SECRET_VALUES);
	const geoip = (await admin.get("/settings/geoip")).body;
	assert.deepEqual(geoip.shadowed, ["account_id", "license_key"]);
	assert.doesNotMatch(JSON.stringify(geoip), SECRET_VALUES);
	for (const path of [
		"/settings/notifications",
		"/settings/monitoring",
		"/settings/runtime/nginx",
		"/settings/runtime/logs",
	]) {
		assert.deepEqual((await admin.get(path)).body.shadowed, [], path);
	}
});

it("a saved value equal to the variable is not hidden", async () => {
	const email = (await admin.get("/settings/email")).body;
	assert.ok(email.locked.includes("username"));
	assert.ok(!email.shadowed.includes("username"));
	const oidc = (await admin.get("/settings/oidc")).body;
	assert.ok(oidc.locked.includes("skip_mfa"));
	assert.ok(!oidc.shadowed.includes("skip_mfa"));
});

it("an API token reads the same keys and its token_hidden is unchanged", async () => {
	for (const path of ["/settings/email", "/settings/oidc"]) {
		const session = (await admin.get(path)).body;
		const viaToken = await token.get(path);
		assert.equal(viaToken.status, 200, path);
		assert.ok(session.shadowed.length > 0, path);
		assert.deepEqual(viaToken.body.shadowed, session.shadowed, path);
		assert.ok(Array.isArray(viaToken.body.token_hidden), path);
		assert.ok(!viaToken.body.token_hidden.includes("shadowed"), path);
	}
});

it("the Environment page marks the locked settings that hide a saved value", async () => {
	const { locked_runtime: locked } = (await admin.get("/settings/environment")).body;
	const flag = (group, key) => locked.find((entry) => entry.group === group && entry.key === key)?.shadowed;
	assert.equal(flag("email", "password"), true);
	assert.equal(flag("email", "host"), true);
	assert.equal(flag("email", "username"), false);
	assert.equal(flag("oidc", "client_id"), true);
	assert.equal(flag("oidc", "skip_mfa"), false);
	assert.equal(flag("network", "trusted_ips"), true);
	assert.equal(flag("crowdsec", "api_key"), true);
	assert.equal(flag("geoip", "license_key"), true);
	assert.ok(locked.every((entry) => typeof entry.shadowed === "boolean"));
	const viaToken = (await token.get("/settings/environment")).body;
	assert.ok(viaToken.locked_runtime.every((entry) => typeof entry.shadowed === "boolean"));
	assert.equal(viaToken.locked_runtime.find((e) => e.group === "email" && e.key === "password").shadowed, true);
});
