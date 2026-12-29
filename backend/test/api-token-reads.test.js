import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { adminToken } from "./support/admin-token.js";
import { startApi } from "./support/api.js";

// What an API token reads from the settings answers: personal values and account ids are null and named in
// token_hidden; a session reads them in full and gets no token_hidden key

const FIRST_ADMIN = ["INITIAL_ADMIN_EMAIL", "INITIAL_ADMIN_USERNAME"];
const ACME = "https://acme-v02.api.letsencrypt.org/directory";

let api;
let admin;
let token;

before(async () => {
	api = await startApi({ env: { NPMPRO_TEST_SMTP: "loopback" } });
	admin = await api.admin();
	token = await adminToken(api);
	await token.get("/users/me");
	const save = async (path, body) => {
		const res = await admin.put(path, body);
		if (res.status !== 200) throw new Error(`${path}: ${res.status} ${res.text}`);
	};
	await save("/settings/oidc", { enabled: false, client_id: "client-123" });
	await save("/settings/email", {
		host: "127.0.0.1",
		security: "none",
		username: "mailer",
		from_address: "noreply@example.com",
		from_name: "Sender",
		reply_to: "help@example.com",
	});
	await save("/settings/notifications", { alerts_addresses: ["ops@example.com"] });
	await save("/settings/geoip", { account_id: "987654" });
	const now = "2026-12-04 10:00:00";
	const row = { state: "registered", account_id: "a".repeat(32), created_on: now, modified_on: now };
	await api.db("npmpro_acme_account").insert({ ...row, server: ACME, email: "own@example.com" });
	await api
		.db("npmpro_acme_account")
		.insert({ ...row, server: "https://ca.lan/dir", email: "other@example.com", account_id: "b".repeat(32) });
});
after(async () => {
	await api?.stop();
});

// the answer of a session and of the token, and whether the session answer has token_hidden
const both = async (path) => {
	const [asSession, asToken] = [await admin.get(path), await token.get(path)];
	return { asSession, asToken };
};
const read = (path, check) => async () => {
	const { asSession, asToken } = await both(path);
	// plain throws: an assertion outside it() is a lint warning
	for (const res of [asSession, asToken])
		if (res.status !== 200) throw new Error(`${path}: ${res.status} ${res.text}`);
	if ("token_hidden" in asSession.body) throw new Error(`${path}: a session answer has token_hidden`);
	check(asSession.body, asToken.body);
};

it(
	"GET /settings/oidc",
	read("/settings/oidc", (session, tokenBody) => {
		assert.equal(session.client_id, "client-123");
		assert.equal(tokenBody.client_id, null);
		assert.deepEqual(tokenBody.token_hidden, ["client_id"]);
		assert.deepEqual(
			{ ...tokenBody, client_id: session.client_id, token_hidden: undefined },
			{ ...session, token_hidden: undefined },
		);
	}),
);

it(
	"GET /settings/email",
	read("/settings/email", (session, tokenBody) => {
		assert.equal(session.username, "mailer");
		for (const key of ["username", "from_address", "from_name", "reply_to"])
			assert.equal(tokenBody[key], null, key);
		assert.deepEqual(tokenBody.token_hidden, ["from_address", "from_name", "reply_to", "username"]);
		assert.equal(tokenBody.host, "127.0.0.1");
	}),
);

it(
	"GET /settings/notifications",
	read("/settings/notifications", (session, tokenBody) => {
		assert.deepEqual(session.alerts_addresses, ["ops@example.com"]);
		assert.equal(tokenBody.alerts_addresses, null);
		assert.deepEqual(tokenBody.token_hidden, ["alerts_addresses"]);
	}),
);

it(
	"GET /settings/geoip",
	read("/settings/geoip", (session, tokenBody) => {
		assert.equal(session.account_id, "987654");
		assert.equal(tokenBody.account_id, null);
		assert.deepEqual(tokenBody.token_hidden, ["account_id"]);
	}),
);

it(
	"GET /settings/acme",
	read("/settings/acme", (session, tokenBody) => {
		assert.equal(session.email, "own@example.com");
		assert.equal(session.account.email, "own@example.com");
		assert.equal(tokenBody.email, null);
		assert.equal(tokenBody.account.email, null);
		assert.equal(tokenBody.accounts.length, 2);
		for (const account of tokenBody.accounts) assert.equal(account.email, null);
		assert.deepEqual(tokenBody.token_hidden, ["account.email", "accounts[].email", "email"]);
	}),
);

it(
	"GET /settings",
	read("/settings", (session, tokenBody) => {
		const sessionOidc = session.find((row) => row.id === "oidc");
		const tokenOidc = tokenBody.find((row) => row.id === "oidc");
		assert.equal(sessionOidc.meta.client_id, "client-123");
		assert.equal(tokenOidc.meta.client_id, null);
		assert.deepEqual(tokenOidc.token_hidden, ["meta.client_id"]);
		const geoip = tokenBody.find((row) => row.id === "geoip");
		assert.equal(geoip.meta.account_id, null);
		for (const row of session) assert.equal("token_hidden" in row, false);
		const other = tokenBody.find((row) => row.id === "default-site");
		assert.equal("token_hidden" in other, false);
	}),
);

it("GET /settings/environment is the same for a token except the first-start email and username, which are shown as set or not set", async () => {
	const [asSession, asToken] = [await admin.get("/settings/environment"), await token.get("/settings/environment")];
	assert.equal(asToken.status, 200, asToken.text);
	const without = (groups) =>
		groups.map((group) => ({
			...group,
			items: group.items.filter((entry) => !FIRST_ADMIN.includes(entry.name)),
		}));
	assert.deepEqual(without(asToken.body.groups), without(asSession.body.groups));
	assert.equal("token_hidden" in asSession.body, false);
	assert.deepEqual(asToken.body.token_hidden, FIRST_ADMIN);
});

it("the PUT answers a session gets are unchanged", async () => {
	const oidc = await admin.put("/settings/oidc", { client_id: "client-123" });
	assert.equal(oidc.body.client_id, "client-123");
	assert.equal("token_hidden" in oidc.body, false);
	const email = await admin.put("/settings/email", { username: "mailer" });
	assert.equal(email.body.username, "mailer");
	assert.equal("token_hidden" in email.body, false);
	const notifications = await admin.put("/settings/notifications", { alerts_addresses: ["ops@example.com"] });
	assert.deepEqual(notifications.body.alerts_addresses, ["ops@example.com"]);
	assert.equal("token_hidden" in notifications.body, false);
	const geoip = await admin.put("/settings/geoip", { account_id: "987654" });
	assert.equal(geoip.body.account_id, "987654");
	assert.equal("token_hidden" in geoip.body, false);
	const acme = await admin.put("/settings/acme", {});
	assert.equal(acme.status, 200, acme.text);
	assert.equal(acme.body.email, "own@example.com");
	assert.equal("token_hidden" in acme.body, false);
});

it("a token PUT of ACME settings reads the same filtered answer", async () => {
	const res = await token.put("/settings/acme", {});
	assert.equal(res.status, 200, res.text);
	assert.equal(res.body.email, null);
	assert.deepEqual(res.body.token_hidden, ["account.email", "accounts[].email", "email"]);
});
