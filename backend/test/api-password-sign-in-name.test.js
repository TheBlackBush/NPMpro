import assert from "node:assert/strict";
import { after, before, beforeEach, it } from "node:test";
import bcrypt from "bcryptjs";
import { PASSWORD, startApi } from "./support/api.js";
import { startFakeSmtp } from "./support/fake-smtp.js";

// Every way to set a password through the app refuses one that is a sign-in name of the account, and writes nothing.

const REFUSED = "error.password-is-sign-in-name";
const MESSAGE = "The password cannot be the email address, the part before the @ or the username";
const LINK = /https:\/\/npm\.example\.test\/reset-password#token=(?<token>[A-Za-z0-9_-]{43})/u;
const FIRST = { name: "First", email: "First.Person@Example.com", npmpro_username: "first-boss" };
const logs = [];
const realLog = console.log;

let api;
let admin;
let smtp;
let internalPasswordReset;
let counter = 0;

const must = (response, status = 200) => {
	if (response.status !== status) throw new Error(`answered ${response.status}: ${response.text}`);
	return response;
};
// what a refusal answers, and whether the answer repeats the password
const refusal = (response, secret) => ({
	status: response.status,
	key: response.body.error?.message_i18n,
	message: response.body.error?.message,
	echoed: response.text.includes(secret),
});
const REFUSAL = { status: 400, key: REFUSED, message: MESSAGE, echoed: false };
const auth = (secret) => ({ type: "password", secret });
const count = async (table) => (await api.db(table).count({ n: "*" }).first()).n;
const secretOf = async (userId) => (await api.db("auth").where({ user_id: userId, type: "password" }).first())?.secret;
// the names of a new account, and the passwords that are one of them
const account = () => {
	counter += 1;
	const body = {
		name: `Person ${counter}`,
		email: `person.${counter}@example.com`,
		npmpro_username: `operator-${counter}`,
		roles: [],
	};
	return { body, names: [body.email.toUpperCase(), `Person.${counter}`, `OPERATOR-${counter}`] };
};
const tokenOf = (raw) =>
	raw
		.replace(/[=]\r?\n/gu, "")
		.replace(/[=](?<hex>[0-9A-F]{2})/gu, (_, ...rest) => String.fromCharCode(Number.parseInt(rest.at(-1).hex, 16)))
		.match(LINK)?.groups.token;
const mailedTo = (email) => smtp.messages.filter((raw) => raw.includes(`To: ${email}`));
// sends each password in turn: the answers, the audit rows they wrote and the passwords their log lines hold
const refuse = async (secrets, send) => {
	const audit = await count("audit_log");
	const from = logs.length;
	const answers = [];
	for (const secret of secrets) answers.push(refusal(await send(secret), secret));
	const text = logs.slice(from).join("\n").toLowerCase();
	return {
		answers,
		audited: (await count("audit_log")) - audit,
		logged: secrets.filter((secret) => text.includes(secret.toLowerCase())),
	};
};
const refusedAll = (secrets) => ({ answers: secrets.map(() => REFUSAL), audited: 0, logged: [] });

before(async () => {
	api = await startApi({ env: { NPMPRO_TEST_SMTP: "loopback" } });
	console.log = (...args) => logs.push(args.join(" "));
	({ default: internalPasswordReset } = await import("../internal/password-reset.js"));
	smtp = await startFakeSmtp();
});
// a refused request counts toward the limits of its address: each test signs in anew
beforeEach(async () => {
	if (!admin) return;
	admin = api.client();
	must(await admin.post("/tokens", { identity: "admin@example.com", secret: PASSWORD }));
});
after(async () => {
	console.log = realLog;
	await smtp?.close();
	await api?.stop();
});

// the tests run in order: the setup ones need a database without users
it("setup refuses a sign-in name as the password and creates nothing", async () => {
	const secrets = ["first.person@example.com", "FIRST.PERSON", "First-Boss"];
	const send = (secret) => api.client("10.0.0.1").post("/users/setup", { ...FIRST, auth: auth(secret) });
	assert.deepEqual(await refuse(secrets, send), refusedAll(secrets));
	for (const table of ["user", "auth", "user_permission", "audit_log"]) assert.equal(await count(table), 0, table);
});

it("setup cannot be told to allow one", async () => {
	const body = { ...FIRST, auth: auth("first.person"), allowSignInName: true };
	const answer = await api.client("10.0.0.1").post("/users/setup", body);
	assert.equal(answer.status, 400);
	assert.equal(await count("user"), 0);
});

it("a new user with a sign-in name as the password is refused and not created, nor can a request allow it", async () => {
	admin = await api.admin();
	must(await admin.put("/settings/notifications", { public_url: "https://npm.example.test" }));
	must(
		await admin.put("/settings/email", {
			host: "127.0.0.1",
			port: smtp.port,
			security: "none",
			from_address: "npmpro@example.com",
			allow_password_reset: true,
		}),
	);
	const counts = [await count("user"), await count("auth"), await count("audit_log")];
	const { body, names } = account();
	const send = (secret) => admin.post("/users", { ...body, auth: auth(secret) });
	assert.deepEqual(await refuse(names, send), refusedAll(names));
	const forced = await admin.post("/users", { ...body, auth: auth(names[1]), allowSignInName: true });
	assert.equal(forced.status, 400);
	assert.deepEqual([await count("user"), await count("auth"), await count("audit_log")], counts);
	// a name with something after it is advice only
	must(await admin.post("/users", { ...body, auth: auth(`${names[1]}2027`) }), 201);
});

it("an administrator cannot set a sign-in name of the other user as their password", async () => {
	const { body, names } = account();
	const user = must(await admin.post("/users", { ...body, auth: auth(PASSWORD) }), 201).body;
	const hash = await secretOf(user.id);
	const send = (secret) => admin.put(`/users/${user.id}/auth`, auth(secret));
	assert.deepEqual(await refuse(names, send), refusedAll(names));
	assert.equal(await secretOf(user.id), hash);
	// the administrator's own names are no sign-in names of this user
	must(await admin.put(`/users/${user.id}/auth`, auth("admin@example.com")));
});

it("the own password is refused after the current password is checked", async () => {
	const { body, names } = account();
	const user = must(await admin.post("/users", { ...body, auth: auth(PASSWORD) }), 201).body;
	await api.db("user").where({ id: user.id }).update({ npmpro_token_valid_after: 0 });
	const own = api.client();
	must(await own.post("/tokens", { identity: body.email, secret: PASSWORD }));
	const hash = await secretOf(user.id);
	const wrong = await own.put("/users/me/auth", { ...auth(names[0]), current: "not-my-password-1" });
	assert.equal(wrong.status, 403);
	const send = (secret) => own.put("/users/me/auth", { ...auth(secret), current: PASSWORD });
	assert.deepEqual(await refuse(names, send), refusedAll(names));
	assert.equal(await secretOf(user.id), hash);
});

it("a refused reset link stays usable", async () => {
	const { body, names } = account();
	const user = must(await admin.post("/users", { ...body, auth: auth(PASSWORD) }), 201).body;
	const hash = await secretOf(user.id);
	must(await api.client().post("/password-reset", { email: body.email }), 202);
	await internalPasswordReset.settled();
	const token = tokenOf(mailedTo(body.email).at(-1));
	const client = api.client();
	const send = (password) => client.post("/password-reset/confirm", { token, password });
	assert.deepEqual(await refuse(names, send), refusedAll(names));
	assert.equal(await secretOf(user.id), hash);
	assert.equal((await api.db("npmpro_password_token").where({ user_id: user.id }).first()).used_on, null);
	must(await client.post("/password-reset/confirm", { token, password: "a-brand-new-password-7" }));
	assert.notEqual(await secretOf(user.id), hash);
});

it("a refused invitation link stays usable", async () => {
	const { body, names } = account();
	const user = must(await admin.post("/users", { ...body, invite: true }), 201).body;
	const token = tokenOf(mailedTo(body.email).at(-1));
	const client = api.client();
	const send = (password) => client.post("/password-reset/confirm", { token, password });
	assert.deepEqual(await refuse(names, send), refusedAll(names));
	assert.equal(await secretOf(user.id), undefined);
	must(await client.post("/password-reset/confirm", { token, password: "a-brand-new-password-7" }));
	assert.ok(await secretOf(user.id));
});

it("an existing password that is a sign-in name keeps working, also through the old hash upgrade", async () => {
	const { body, names } = account();
	const user = must(await admin.post("/users", { ...body, auth: auth(PASSWORD) }), 201).body;
	await api.db("user").where({ id: user.id }).update({ npmpro_token_valid_after: 0 });
	await api
		.db("auth")
		.where({ user_id: user.id, type: "password" })
		.update({ secret: await bcrypt.hash(names[2], 4) });
	must(await api.client().post("/tokens", { identity: body.email, secret: names[2] }));
	assert.equal((await secretOf(user.id)).startsWith("$2"), false);
	must(await api.client().post("/tokens", { identity: body.email, secret: names[2] }));
});

it("no username used as a password reached the log at any time", () => {
	const text = logs.join("\n").toLowerCase();
	// the capture works: the lines above would else prove nothing
	assert.notEqual(text, "");
	const names = Array.from({ length: counter }, (_, index) => `operator-${index + 1}`);
	assert.deepEqual(
		["first-boss", ...names].filter((name) => text.includes(name)),
		[],
	);
});
