import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { PASSWORD, startApi } from "./support/api.js";
import { newAdmin } from "./support/auth.js";

const RULE = /2 to 32 letters/u;

let api;
let admin;
let accounts = 0;

// a user of its own for every test, and never more than four refused requests on one client (the limiter)
const create = async (overrides = {}) => {
	accounts += 1;
	const email = `named${accounts}@example.com`;
	const auth = { type: "password", secret: PASSWORD };
	const created = await admin.post("/users", { name: `Named ${accounts}`, email, auth, ...overrides });
	if (created.status !== 201) throw new Error(`creating a user answered ${created.status}: ${created.text}`);
	return created.body;
};
const stored = async (id) => (await api.db("user").where({ id }).first()).npmpro_username;
const IN_USE = [400, "This username is already in use", "error.username-in-use"];
const refusal = ({ status, body }) => [status, body.error?.message, body.error?.message_i18n];

before(async () => {
	api = await startApi();
	admin = await api.admin();
});
after(() => api?.stop());

it("saves the username of a new user in lower case, and every answer has the field", async () => {
	const jane = await create({ npmpro_username: " Jane.Doe " });
	assert.equal(jane.npmpro_username, "jane.doe");
	assert.equal(await stored(jane.id), "jane.doe");
	assert.equal((await admin.get(`/users/${jane.id}`)).body.npmpro_username, "jane.doe");
	const none = await create();
	assert.equal(none.npmpro_username, null);
	assert.equal((await create({ npmpro_username: "" })).npmpro_username, null);
	assert.equal((await create({ npmpro_username: null })).npmpro_username, null);
	const list = (await admin.get("/users")).body;
	assert.equal(list.find((user) => user.id === jane.id).npmpro_username, "jane.doe");
	assert.equal(list.find((user) => user.id === none.id).npmpro_username, null);
	const audit = await api.db("audit_log").where({ object_type: "user", object_id: jane.id }).first();
	assert.equal(JSON.parse(audit.meta).npmpro_username, "jane.doe");
});

it("refuses a username that is not valid, says what is, and does not repeat it", async () => {
	for (const username of ["a", "two words", "jane@example.com", "jos\u00e9", ".dot", "x".repeat(33)]) {
		const session = await newAdmin(api, admin);
		const refused = await session.post("/users", {
			name: "Bad",
			email: "bad@example.com",
			npmpro_username: username,
		});
		assert.equal(refused.status, 400, username);
		assert.match(refused.body.error.message, RULE);
		assert.equal(refused.body.error.message.includes(`"${username}"`), false);
	}
	assert.equal(await api.db("user").where({ email: "bad@example.com" }).first(), undefined);
});

it("refuses the username of another user in any letter case, also of a disabled one", async () => {
	const taken = await create({ npmpro_username: "taken" });
	const other = await create();
	const session = await newAdmin(api, admin);
	const copy = { name: "Copy", email: "copy@example.com", npmpro_username: "TAKEN" };
	assert.deepEqual(refusal(await session.post("/users", copy)), IN_USE);
	assert.deepEqual(refusal(await session.put(`/users/${other.id}`, { npmpro_username: "Taken" })), IN_USE);
	assert.equal((await admin.put(`/users/${taken.id}`, { is_disabled: true })).status, 200);
	assert.deepEqual(refusal(await session.put(`/users/${other.id}`, { npmpro_username: "taken" })), IN_USE);
	assert.equal(await stored(other.id), null);
	assert.equal(await api.db("user").where({ email: "copy@example.com" }).first(), undefined);
	// their own username again is no clash
	assert.equal((await admin.put(`/users/${taken.id}`, { npmpro_username: "TAKEN" })).status, 200);
});

it("lets users change and remove their own username, not another user's, and keeps their session", async () => {
	const account = await api.limited({ visibility: "user" });
	const other = await create({ npmpro_username: "untouched" });
	const own = await account.put("/users/me", { npmpro_username: "Own-Name" });
	assert.equal(own.status, 200, own.text);
	assert.equal(own.body.npmpro_username, "own-name");
	assert.equal((await account.get("/users/me")).body.npmpro_username, "own-name");
	const audit = await api
		.db("audit_log")
		.where({ object_type: "user", object_id: account.user.id, action: "updated" })
		.orderBy("id", "desc")
		.first();
	assert.equal(JSON.parse(audit.meta).npmpro_username, "own-name");
	// a save without the field leaves it alone
	assert.equal((await account.put("/users/me", { name: "Still Named" })).body.npmpro_username, "own-name");
	assert.equal((await account.put(`/users/${other.id}`, { npmpro_username: "hijacked" })).status, 403);
	assert.equal(await stored(other.id), "untouched");
	assert.equal((await account.put("/users/me", { npmpro_username: "" })).body.npmpro_username, null);
	assert.equal(await stored(account.user.id), null);
	assert.equal((await account.get("/users/me")).status, 200);
	// a removed username is free again
	assert.equal((await admin.put(`/users/${other.id}`, { npmpro_username: "own-name" })).status, 200);
	assert.equal((await admin.put(`/users/${other.id}`, { npmpro_username: null })).body.npmpro_username, null);
});

it("finds a user by a part of the username", async () => {
	const user = await create({ npmpro_username: "needle-in-hay" });
	const found = await admin.get("/users?query=EDLE-in");
	assert.deepEqual(
		found.body.map(({ id }) => id),
		[user.id],
	);
});
