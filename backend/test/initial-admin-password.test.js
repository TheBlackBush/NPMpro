import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

// The first administrator of an automated install is always created, whatever the password.

let api;
let setup;

// the start again with no user in the database; returns the users and the log lines
const firstStart = async (password, env = {}) => {
	for (const table of ["auth", "user_permission", "user"]) await api.db(table).delete();
	const names = ["INITIAL_ADMIN_EMAIL", "INITIAL_ADMIN_PASSWORD", "INITIAL_ADMIN_USERNAME"];
	Object.assign(process.env, {
		INITIAL_ADMIN_EMAIL: "first.person@example.com",
		INITIAL_ADMIN_PASSWORD: password,
		...env,
	});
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
const signIn = async (secret) =>
	(await api.client().post("/tokens", { identity: "first.person@example.com", secret })).status;

before(async () => {
	api = await startApi();
	({ default: setup } = await import("../setup.js"));
});
after(() => api?.stop());

it("creates the administrator when the password is a sign-in name", async () => {
	const { users } = await firstStart("First.Person");
	assert.equal(users.length, 1);
	await api.db("user").update({ npmpro_token_valid_after: 0 });
	assert.equal(await signIn("First.Person"), 200);
});
