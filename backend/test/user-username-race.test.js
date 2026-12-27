import assert from "node:assert/strict";
import { after, before, it, mock } from "node:test";
import { PASSWORD, startApi } from "./support/api.js";

const DRIVER = /UNIQUE|constraint|insert into|update `user`/iu;

let api;
let admin;
let internalUser;

before(async () => {
	api = await startApi();
	admin = await api.admin();
	({ default: internalUser } = await import("../internal/user.js"));
});
after(() => api?.stop());

// the check before the write is answered "free" once, as it is for two saves at the same moment
const passOneCheck = () => mock.method(internalUser, "isUsernameAvailable", async () => true, { times: 1 });
const user = (email, extra) => ({ name: "Race", email, auth: { type: "password", secret: PASSWORD }, ...extra });

it("the unique index refuses the second of two saves with the clean message, and nothing of it stays", async () => {
	assert.equal((await admin.post("/users", user("one@example.com", { npmpro_username: "race" }))).status, 201);
	const two = await admin.post("/users", user("two@example.com"));

	for (const save of [
		() => admin.post("/users", user("three@example.com", { npmpro_username: "race" })),
		() => admin.put(`/users/${two.body.id}`, { name: "Changed", npmpro_username: "race" }),
	]) {
		const check = passOneCheck();
		const refused = await save();
		check.mock.restore();
		assert.equal(refused.status, 400, refused.text);
		assert.equal(refused.body.error.message, "This username is already in use");
		assert.equal(refused.body.error.message_i18n, "error.username-in-use");
		assert.doesNotMatch(refused.text, DRIVER);
	}
	assert.equal(await api.db("user").where({ email: "three@example.com" }).first(), undefined);
	const row = await api.db("user").where({ id: two.body.id }).first();
	assert.equal(row.name, "Race");
	assert.equal(row.npmpro_username, null);
});

it("two real saves at once: one gets the username, the other the message", async () => {
	const answers = await Promise.all(
		["a", "b"].map((who) => admin.post("/users", user(`${who}@example.com`, { npmpro_username: "both" }))),
	);
	const statuses = answers.map(({ status }) => status);
	assert.ok(statuses.includes(201) && statuses.includes(400), statuses.join());
	assert.equal((await api.db("user").where({ npmpro_username: "both" })).length, 1);
});

it("passes another failure of the write on", async () => {
	const access = { canAdmin: () => undefined, canUser: () => undefined, token: { getUserId: () => 1 } };
	const permissions = mock.method(internalUser, "isUsernameAvailable", async () => {
		await api.db.schema.renameTable("user_permission", "user_permission_away");
		return true;
	});
	try {
		await assert.rejects(
			internalUser.create(access, { name: "X", email: "x@example.com", npmpro_username: "other-failure" }),
			(err) => err.message_i18n === undefined,
		);
	} finally {
		permissions.mock.restore();
		await api.db.schema.renameTable("user_permission_away", "user_permission");
	}
	assert.equal(await api.db("user").where({ email: "x@example.com" }).first(), undefined);
});

// a save whose check answers "free" once, with a database that then refuses the write
const failedWrite = async (email, extra, trouble, repair) => {
	await api.db.raw(trouble);
	const check = passOneCheck();
	try {
		return await admin.post("/users", user(email, extra));
	} finally {
		check.mock.restore();
		await api.db.raw(repair);
	}
};

it("passes on a unique violation of something else while the username is free", async () => {
	assert.equal((await admin.post("/users", user("solo@example.com", { name: "Solo" }))).status, 201);
	const refused = await failedWrite(
		"free@example.com",
		{ name: "Solo", npmpro_username: "still-free" },
		"CREATE UNIQUE INDEX one_name ON user (name) WHERE name = 'Solo'",
		"DROP INDEX one_name",
	);
	assert.equal(refused.status, 500, refused.text);
	assert.equal(refused.body.error.message_i18n, undefined);
});

it("passes on a failure that is no unique violation while the username is taken", async () => {
	assert.equal((await admin.post("/users", user("held@example.com", { npmpro_username: "held" }))).status, 201);
	const refused = await failedWrite(
		"late@example.com",
		{ npmpro_username: "held" },
		"CREATE TRIGGER refuse BEFORE INSERT ON user BEGIN SELECT raise(abort, 'boom'); END",
		"DROP TRIGGER refuse",
	);
	assert.equal(refused.status, 500, refused.text);
	assert.equal(refused.body.error.message_i18n, undefined);
});
