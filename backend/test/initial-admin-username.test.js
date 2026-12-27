import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { PASSWORD, startApi } from "./support/api.js";

const WARNING = /INITIAL_ADMIN_USERNAME is not a valid username/u;

let api;
let setup;

// the start again with no user in the database and these variables; returns the user and the log lines
const firstStart = async (env) => {
	for (const table of ["auth", "user_permission", "user"]) await api.db(table).delete();
	const names = ["INITIAL_ADMIN_EMAIL", "INITIAL_ADMIN_PASSWORD", "INITIAL_ADMIN_USERNAME"];
	for (const name of names) delete process.env[name];
	Object.assign(process.env, env);
	const lines = [];
	const quiet = console.log;
	console.log = (...args) => lines.push(args.join(" "));
	try {
		await setup();
	} finally {
		console.log = quiet;
		for (const name of names) delete process.env[name];
	}
	return { users: await api.db("user"), log: lines.join("\n") };
};
const both = { INITIAL_ADMIN_EMAIL: "first@example.com", INITIAL_ADMIN_PASSWORD: PASSWORD };

before(async () => {
	api = await startApi();
	({ default: setup } = await import("../setup.js"));
});
after(() => api?.stop());

it("gives the first administrator the username, and signs in with it", async () => {
	const { users, log } = await firstStart({ ...both, INITIAL_ADMIN_USERNAME: " Boss.One " });
	assert.equal(users.length, 1);
	assert.equal(users[0].npmpro_username, "boss.one");
	assert.doesNotMatch(log, WARNING);
	assert.equal(log.toLowerCase().includes("boss.one"), false);
	assert.equal((await api.client().post("/tokens", { identity: "boss.one", secret: PASSWORD })).status, 200);
});

it("creates the administrator without a username when it is not valid, and logs that without the value", async () => {
	const { users, log } = await firstStart({ ...both, INITIAL_ADMIN_USERNAME: "boss@example.com" });
	assert.equal(users.length, 1);
	assert.equal(users[0].email, "first@example.com");
	assert.equal(users[0].npmpro_username, null);
	assert.match(log, WARNING);
	assert.equal(log.includes("boss@example.com"), false);
});

it("does nothing without the other two variables, and an empty one is no username", async () => {
	assert.deepEqual((await firstStart({ INITIAL_ADMIN_USERNAME: "alone" })).users, []);
	const { users, log } = await firstStart({ ...both, INITIAL_ADMIN_USERNAME: "" });
	assert.equal(users[0].npmpro_username, null);
	assert.doesNotMatch(log, WARNING);
});
