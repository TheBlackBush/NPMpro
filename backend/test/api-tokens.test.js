import assert from "node:assert/strict";
import { after, before, it, mock } from "node:test";
import { startApi } from "./support/api.js";
import { setCookie } from "./support/auth.js";

const SESSION = "__Host-Http-token";
const SIGNED = /^__Host-Http-token=s%3A/u;
const ROOT_PATH = /; Path=\/(;|$)/u;
const HTTP_ONLY = /; HttpOnly/u;
const SECURE = /; Secure/u;
const STRICT = /; SameSite=Strict/u;
const DOMAIN = /Domain=/u;
const CLEARED = /^__Host-Http-token=;.*Expires=Thu, 01 Jan 1970/u;
const PASSWORD = "correct-horse-battery-9";
const MINUTE = 60 * 1000;
const viewer = {
	visibility: "user",
	access_lists: "view",
	certificates: "view",
	dead_hosts: "hidden",
	proxy_hosts: "view",
	redirection_hosts: "hidden",
	streams: "hidden",
};

let api;
let admin;
let accounts = 0;

// every test works with an account of its own, so a revoked session or a disabled user never reaches another test
const account = async () => {
	accounts += 1;
	const email = `Token.User${accounts}@Example.com`;
	const created = await admin.post("/users", {
		name: `Token user ${accounts}`,
		email,
		roles: [],
		auth: { type: "password", secret: PASSWORD },
	});
	if (created.status !== 201) throw new Error(`creating a user answered ${created.status}`);
	return { id: created.body.id, email };
};

before(async () => {
	api = await startApi();
	admin = await api.admin();
	// the clock is moved on by the tests: a refresh, a token that ran out and a login after a revocation need seconds
	mock.timers.enable({ apis: ["Date"], now: Date.now() });
});
after(() => {
	mock.timers.reset();
	return api?.stop();
});

it("logs in with a signed, httpOnly, secure, strict session cookie and no token in the body", async () => {
	const { email } = await account();
	const session = api.client();
	const login = await session.post("/tokens", { identity: email, secret: PASSWORD });
	assert.equal(login.status, 200);
	assert.deepEqual(Object.keys(login.body), ["expires"]);
	assert.ok(new Date(login.body.expires).getTime() > Date.now());
	const cookie = setCookie(login, SESSION);
	assert.match(cookie, SIGNED);
	assert.match(cookie, ROOT_PATH);
	assert.match(cookie, HTTP_ONLY);
	assert.match(cookie, SECURE);
	assert.match(cookie, STRICT);
	assert.doesNotMatch(cookie, DOMAIN);
	assert.equal(setCookie(login, "__Host-Http-challenge_token"), undefined);
	assert.equal((await session.get("/users/me")).status, 200);
});

it("accepts the address in any letter case", async () => {
	const { email } = await account();
	const login = await api.client().post("/tokens", { identity: email.toUpperCase(), secret: PASSWORD });
	assert.equal(login.status, 200);
	assert.ok(setCookie(login, SESSION));
});

it("answers a wrong password and an unknown address with the same 403 and the same text", async () => {
	const { email } = await account();
	const wrong = await api.client().post("/tokens", { identity: email, secret: "not-the-password-1" });
	const unknown = await api
		.client()
		.post("/tokens", { identity: "nobody@example.com", secret: "not-the-password-1" });
	assert.equal(wrong.status, 403);
	assert.equal(unknown.status, 403);
	assert.deepEqual(wrong.body, unknown.body);
	assert.equal(wrong.body.error.message, "Invalid email address, username or password");
	assert.equal(setCookie(wrong, SESSION), undefined);
	assert.equal(setCookie(unknown, SESSION), undefined);
});

it("answers 400 for a body that does not match the schema and sets no cookie", async () => {
	const bodies = [
		{ identity: "admin@example.com" },
		{ secret: PASSWORD },
		{ identity: "", secret: PASSWORD },
		{ identity: "admin@example.com", secret: PASSWORD, extra: true },
		{ identity: "admin@example.com", secret: PASSWORD, code: "12" },
	];
	for (const body of bodies) {
		const refused = await api.client().post("/tokens", body);
		assert.equal(refused.status, 400, JSON.stringify(body));
		assert.equal(refused.headers.getSetCookie().length, 0);
	}
});

it("refuses a disabled user like a wrong password and ends the sessions it had", async () => {
	const { id, email } = await account();
	const session = api.client();
	assert.equal((await session.post("/tokens", { identity: email, secret: PASSWORD })).status, 200);
	assert.equal((await session.get("/users/me")).status, 200);
	assert.equal((await admin.put(`/users/${id}`, { is_disabled: true })).status, 200);
	assert.equal((await api.db("user").where({ id }).first()).is_disabled, 1);
	const refused = await api.client().post("/tokens", { identity: email, secret: PASSWORD });
	assert.equal(refused.status, 403);
	assert.equal(refused.body.error.message, "Invalid email address, username or password");
	assert.equal(setCookie(refused, SESSION), undefined);
	assert.equal((await session.get("/users/me")).status, 401);
});

it("runs a password check for an unknown, a disabled and a passwordless account, with the same answer", async () => {
	const { loginTiming } = await import("../lib/argon2.js");
	const spy = mock.method(loginTiming, "verifyDummy");
	try {
		const disabled = await account();
		assert.equal((await admin.put(`/users/${disabled.id}`, { is_disabled: true })).status, 200);
		const passwordless = await account();
		await api.db("auth").where({ user_id: passwordless.id }).delete();
		for (const identity of ["nobody@example.com", disabled.email, passwordless.email]) {
			const callsBefore = spy.mock.callCount();
			const answer = await api.client().post("/tokens", { identity, secret: PASSWORD });
			assert.equal(answer.status, 403, answer.text);
			assert.equal(answer.body.error.message_i18n, "error.invalid-auth");
			assert.equal(spy.mock.callCount(), callsBefore + 1, identity);
		}
	} finally {
		spy.mock.restore();
	}
});

it("signs in with the username in any letter case, and still with the email address", async () => {
	const { id, email } = await account();
	assert.equal((await admin.put(`/users/${id}`, { npmpro_username: "token.user" })).status, 200);
	for (const identity of ["token.user", " Token.USER ", email]) {
		const session = api.client();
		const login = await session.post("/tokens", { identity, secret: PASSWORD });
		assert.equal(login.status, 200, identity);
		assert.equal((await session.get("/users/me")).body.id, id);
	}
	// a removed username signs nobody in
	assert.equal((await admin.put(`/users/${id}`, { npmpro_username: null })).status, 200);
	const gone = await api.client().post("/tokens", { identity: "token.user", secret: PASSWORD });
	assert.equal(gone.status, 403);
});

it("answers every refused username like an unknown address, with one password check each", async () => {
	const { loginTiming } = await import("../lib/argon2.js");
	const named = async (npmpro_username) => {
		const user = await account();
		assert.equal((await admin.put(`/users/${user.id}`, { npmpro_username })).status, 200);
		return user;
	};
	await named("wrong-password");
	const disabled = await named("disabled-user");
	assert.equal((await admin.put(`/users/${disabled.id}`, { is_disabled: true })).status, 200);
	const passwordless = await named("passwordless");
	await api.db("auth").where({ user_id: passwordless.id }).delete();
	const attempt = (identity) => api.client().post("/tokens", { identity, secret: "not-the-password-1" });
	const expected = (await attempt("nobody@example.com")).body;
	const spy = mock.method(loginTiming, "verifyDummy");
	try {
		assert.deepEqual((await attempt("wrong-password")).body, expected);
		assert.equal(spy.mock.callCount(), 0);
		// unknown, disabled, without a password, and names that can be no username
		const names = ["nobody-here", "disabled-user", "passwordless", "x", "no such user", "wrong-password́"];
		for (const [index, name] of names.entries()) {
			const refused = await attempt(name);
			assert.equal(refused.status, 403, name);
			assert.deepEqual(refused.body, expected, name);
			assert.equal(spy.mock.callCount(), index + 1, name);
		}
	} finally {
		spy.mock.restore();
	}
});

it("looks a username up only with its own letters: a Kelvin sign or an accent finds no one", async () => {
	const kate = await account();
	assert.equal((await admin.put(`/users/${kate.id}`, { npmpro_username: "kate" })).status, 200);
	const jose = await account();
	assert.equal((await admin.put(`/users/${jose.id}`, { npmpro_username: "jose" })).status, 200);
	const signIn = (identity) => api.client().post("/tokens", { identity, secret: PASSWORD });
	assert.equal((await signIn("kate")).status, 200);
	// the Kelvin sign lower-cases to k: only the format rule keeps it from finding kate
	assert.equal((await signIn("\u212Aate")).status, 403);
	// MySQL would find "jose" for "josé" without the rule
	assert.equal((await signIn("jos\u00e9")).status, 403);
	assert.equal((await signIn("jose")).status, 200);
});

it("keeps an email address and a username apart: a name without @ never reaches an address", async () => {
	const address = await account();
	const [local] = address.email.split("@");
	// another account has the local part of the address as its username
	const named = await account();
	assert.equal((await admin.put(`/users/${named.id}`, { npmpro_username: local.toLowerCase() })).status, 200);
	const signedInAs = async (identity) => {
		const session = api.client();
		assert.equal((await session.post("/tokens", { identity, secret: PASSWORD })).status, 200, identity);
		return (await session.get("/users/me")).body.id;
	};
	assert.equal(await signedInAs(local.toLowerCase()), named.id);
	assert.equal(await signedInAs(address.email), address.id);
});

it("finds an address with an international domain as typed and as Chromium's email fields save it", async () => {
	const punycode = await account();
	const typed = await account();
	await api.db("user").where({ id: punycode.id }).update({ email: "me@xn--bcher-kva.example" });
	const signIn = async (identity) => {
		const session = api.client();
		const { status } = await session.post("/tokens", { identity, secret: PASSWORD });
		return status === 200 ? (await session.get("/users/me")).body.id : status;
	};
	assert.equal(await signIn("me@xn--bcher-kva.example"), punycode.id);
	assert.equal(await signIn("Me@B\u00fccher.example"), punycode.id);
	assert.equal(await signIn("me@bucher.example"), 403);
	// the address as it was typed comes first (Safari and Firefox save it so)
	await api.db("user").where({ id: typed.id }).update({ email: "me@b\u00fccher.example" });
	assert.equal(await signIn("me@b\u00fccher.example"), typed.id);
	assert.equal(await signIn("me@xn--bcher-kva.example"), punycode.id);
});

it("signs in with the stored address only, not with text that a URL parser reads as its domain", async () => {
	const user = await account();
	const numeric = await account();
	await api.db("user").where({ id: user.id }).update({ email: "kim@strict.example" });
	await api.db("user").where({ id: numeric.id }).update({ email: "ip@127.0.0.1" });
	const signIn = async (identity) => (await api.client().post("/tokens", { identity, secret: PASSWORD })).status;
	assert.equal(await signIn("Kim@Strict.example"), 200);
	for (const identity of [
		"kim@strict.example/x",
		"kim@strict.example?q",
		"kim@strict.example#h",
		"kim@strict.example\\z",
		"kim@stri%63t.example",
		"ip@0x7f.1",
	])
		assert.equal(await signIn(identity), 403, identity);
});

it("limits the sixth failed login of an address and keeps it out even with the right password", async () => {
	const { email } = await account();
	const client = api.client();
	for (let attempt = 1; attempt <= 5; attempt += 1) {
		const refused = await client.post("/tokens", { identity: email, secret: "wrong-password-1" });
		assert.equal(refused.status, 403, `attempt ${attempt}`);
	}
	const limited = await client.post("/tokens", { identity: email, secret: "wrong-password-1" });
	assert.equal(limited.status, 429);
	assert.equal(limited.body.error.message, "Too many requests, please try again later.");
	const correct = await client.post("/tokens", { identity: email, secret: PASSWORD });
	assert.equal(correct.status, 429);
	assert.equal(setCookie(correct, SESSION), undefined);
	// another address is not affected
	assert.equal((await api.client().post("/tokens", { identity: email, secret: PASSWORD })).status, 200);
});

it("does not count successful logins against the limit", async () => {
	const { email } = await account();
	const client = api.client();
	for (let attempt = 1; attempt <= 7; attempt += 1) {
		assert.equal(
			(await client.post("/tokens", { identity: email, secret: PASSWORD })).status,
			200,
			`login ${attempt}`,
		);
	}
});

it("refreshes the session: a new cookie and a later expiry, and the old cookie keeps working until it runs out", async () => {
	const { email } = await account();
	const session = api.client();
	const login = await session.post("/tokens", { identity: email, secret: PASSWORD });
	const oldCookie = session.jar.get(SESSION);
	mock.timers.tick(5000);
	const refreshed = await session.get("/tokens");
	assert.equal(refreshed.status, 200);
	assert.deepEqual(Object.keys(refreshed.body), ["expires"]);
	assert.ok(new Date(refreshed.body.expires) > new Date(login.body.expires));
	const cookie = setCookie(refreshed, SESSION);
	assert.match(cookie, HTTP_ONLY);
	assert.match(cookie, SECURE);
	assert.match(cookie, STRICT);
	assert.notEqual(session.jar.get(SESSION), oldCookie);
	assert.equal((await session.get("/users/me")).status, 200);
	const old = api.client();
	old.jar.set(SESSION, oldCookie);
	assert.equal((await old.get("/users/me")).status, 200);
});

it("answers 401 without a session or with a cookie that is not signed by the backend", async () => {
	const anonymous = await api.client().get("/tokens");
	assert.equal(anonymous.status, 401);
	assert.equal(anonymous.body.error.message, "Invalid or expired token");
	const forged = api.client();
	forged.jar.set(SESSION, "s%3Anot-a-token.signature");
	assert.equal((await forged.get("/tokens")).status, 401);
	assert.equal((await forged.get("/users/me")).status, 401);
});

it("rejects a session after one hour", async () => {
	const { email } = await account();
	const session = api.client();
	await session.post("/tokens", { identity: email, secret: PASSWORD });
	const now = Date.now();
	try {
		mock.timers.tick(59 * MINUTE);
		assert.equal((await session.get("/users/me")).status, 200);
		mock.timers.tick(2 * MINUTE);
		const expired = await session.get("/users/me");
		assert.equal(expired.status, 401);
		assert.equal((await session.get("/tokens")).status, 401);
	} finally {
		mock.timers.setTime(now);
	}
});

it("logs out: the cookie is cleared, the old cookie stops working and the session is stored as revoked", async () => {
	const { email } = await account();
	const session = api.client();
	const other = api.client();
	await session.post("/tokens", { identity: email, secret: PASSWORD });
	await other.post("/tokens", { identity: email, secret: PASSWORD });
	const copy = session.jar.get(SESSION);
	const revokedBefore = (await api.db("session_revocation").count({ n: "*" }).first()).n;

	const logout = await session.delete("/tokens");
	assert.equal(logout.status, 200);
	assert.equal(logout.body.expires, "1970-01-01T00:00:00.000Z");
	assert.match(setCookie(logout, SESSION), CLEARED);
	assert.equal(session.jar.has(SESSION), false);
	assert.equal((await api.db("session_revocation").count({ n: "*" }).first()).n, Number(revokedBefore) + 1);

	const replay = api.client();
	replay.jar.set(SESSION, copy);
	assert.equal((await replay.get("/users/me")).status, 401);
	assert.equal((await replay.get("/tokens")).status, 401);
	// only that session ended
	assert.equal((await other.get("/users/me")).status, 200);
});

it("answers a logout without a session or with a broken cookie with 200 and clears the cookie", async () => {
	const none = await api.client().delete("/tokens");
	assert.equal(none.status, 200);
	assert.equal(none.body.expires, "1970-01-01T00:00:00.000Z");
	assert.match(setCookie(none, SESSION), CLEARED);
	const broken = api.client();
	broken.jar.set(SESSION, "s%3Agarbage.garbage");
	const done = await broken.delete("/tokens");
	assert.equal(done.status, 200);
	assert.match(setCookie(done, SESSION), CLEARED);
});

it("answers a logout with a signed cookie whose token ran out with 200, clears the cookie and stores no revocation", async () => {
	const { email } = await account();
	const session = api.client();
	await session.post("/tokens", { identity: email, secret: PASSWORD });
	const now = Date.now();
	try {
		mock.timers.tick(2 * 60 * MINUTE);
		assert.equal((await session.get("/users/me")).status, 401);
		const revokedBefore = (await api.db("session_revocation").count({ n: "*" }).first()).n;
		const logout = await session.delete("/tokens");
		assert.equal(logout.status, 200);
		assert.equal(logout.body.expires, "1970-01-01T00:00:00.000Z");
		assert.match(setCookie(logout, SESSION), CLEARED);
		assert.equal((await api.db("session_revocation").count({ n: "*" }).first()).n, revokedBefore);
	} finally {
		mock.timers.setTime(now);
	}
});

it("a valid session of a deleted user gets 401, not data", async () => {
	const user = await api.limited(viewer);
	assert.equal((await user.get("/nginx/proxy-hosts")).status, 200);
	assert.equal((await admin.delete(`/users/${user.user.id}`)).status, 200);
	const refused = await user.get("/nginx/proxy-hosts");
	assert.equal(refused.status, 401);
	assert.equal(refused.body.error.message, "Invalid or expired token");
	assert.equal((await user.get("/users/me")).status, 401);
	assert.equal(await api.db("user").where({ id: user.user.id }).first(), undefined);
});

it("a valid session of a disabled user gets 401, not data", async () => {
	const user = await api.limited(viewer);
	assert.equal((await user.get("/nginx/proxy-hosts")).status, 200);
	assert.equal((await admin.put(`/users/${user.user.id}`, { is_disabled: true })).status, 200);
	const refused = await user.get("/nginx/proxy-hosts");
	assert.equal(refused.status, 401);
	assert.equal(refused.body.error.message, "Invalid or expired token");
});

it("a valid session gets 401 after its sessions were revoked, and a new login works", async () => {
	const user = await api.limited(viewer);
	assert.equal((await user.get("/nginx/proxy-hosts")).status, 200);
	assert.equal((await admin.delete(`/users/${user.user.id}/sessions`)).status, 200);
	const refused = await user.get("/nginx/proxy-hosts");
	assert.equal(refused.status, 401);
	assert.equal(refused.body.error.message, "Invalid or expired token");
	// tokens carry whole seconds: a login in the second of the revocation would be revoked too
	mock.timers.tick(2000);
	const again = api.client();
	assert.equal((await again.post("/tokens", { identity: user.user.email, secret: PASSWORD })).status, 200);
	assert.equal((await again.get("/nginx/proxy-hosts")).status, 200);
});

it("a session cookie with a broken signature gets 401", async () => {
	const { email } = await account();
	const session = api.client();
	await session.post("/tokens", { identity: email, secret: PASSWORD });
	const cookie = session.jar.get(SESSION);
	// a changed character breaks the signature
	const tampered = api.client();
	tampered.jar.set(SESSION, `${cookie.slice(0, -2)}${cookie.endsWith("AA") ? "BB" : "AA"}`);
	assert.equal((await tampered.get("/users/me")).status, 401);
});
