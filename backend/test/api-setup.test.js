import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { PASSWORD, startApi } from "./support/api.js";

const localClients = [
	"127.0.0.1",
	"::1",
	"172.17.0.1",
	"192.168.1.5",
	"::ffff:192.168.1.5",
	"100.64.1.2",
	"fd00::5",
	"10.1.2.3",
	"169.254.1.1",
	"fe80::1",
];

const WARN_LEVEL = /warn/u;
const ENV_HINT = /INITIAL_ADMIN_\*/u;

const first = {
	name: "First",
	email: "First.Admin@Example.com",
	npmpro_username: "First.Admin",
	auth: { type: "password", secret: PASSWORD },
};

let api;

before(async () => {
	api = await startApi();
});
after(() => api?.stop());

// the tests run in order: the first user is made by the "first user" test, the others rely on that state
it("says setup is open while no user exists, and no login works", async () => {
	assert.equal((await api.client().get("")).body.setup, false);
	assert.equal((await api.db("user").count({ n: "*" }).first()).n, 0);
	const refused = await api.client().post("/tokens", { identity: first.email, secret: PASSWORD });
	assert.equal(refused.status, 403);
});

it("refuses a public address with the translated message and creates no user", async () => {
	const lines = [];
	const quiet = console.log;
	console.log = (...args) => lines.push(args.join(" "));
	let refused;
	try {
		refused = await api.client("198.51.100.7").post("/users/setup", first);
	} finally {
		console.log = quiet;
	}
	assert.equal(refused.status, 403);
	assert.equal(refused.body.error.message_i18n, "error.setup-local-only");
	const logged = lines.filter((line) => line.includes("198.51.100.7"));
	assert.equal(logged.length, 1);
	assert.match(logged[0], WARN_LEVEL);
	assert.match(logged[0], ENV_HINT);
	const mapped = await api.client("::ffff:198.51.100.7").post("/users/setup", first);
	assert.equal(mapped.status, 403);
	assert.equal(mapped.body.error.message_i18n, "error.setup-local-only");
	assert.equal((await api.db("user").count({ n: "*" }).first()).n, 0);
	assert.equal((await api.client().get("")).body.setup, false);
});

it("answers 400 for a payload that does not match the schema and creates nothing", async () => {
	const bodies = [
		{ email: first.email, auth: first.auth },
		{ name: "First", auth: first.auth },
		{ name: "First", email: first.email },
		{ name: "First", email: "no-at-sign", auth: first.auth },
		{ name: "First", email: first.email, auth: { type: "password", secret: "short" } },
		{ name: "First", email: first.email, auth: { type: "token", secret: PASSWORD } },
		{ name: "First", email: first.email, auth: first.auth, roles: [] },
		{ ...first, npmpro_username: "first@admin" },
		{ name: "First", email: first.email, auth: first.auth, is_disabled: true },
	];
	for (const body of bodies) {
		const refused = await api.client("10.0.0.1").post("/users/setup", body);
		assert.equal(refused.status, 400, JSON.stringify(body));
	}
	assert.equal((await api.db("user").count({ n: "*" }).first()).n, 0);
	assert.equal((await api.client().get("")).body.setup, false);
});

it("answers 429 to a public address after five refused setups", async () => {
	const quiet = console.log;
	console.log = () => undefined;
	const statuses = [];
	try {
		for (let i = 0; i < 6; i++) statuses.push((await api.client("203.0.113.9").post("/users/setup", first)).status);
	} finally {
		console.log = quiet;
	}
	assert.deepEqual(statuses, [403, 403, 403, 403, 403, 429]);
	assert.equal((await api.db("user").count({ n: "*" }).first()).n, 0);
});

it("bots refused at the same time do not block a setup from the local network", async () => {
	const quiet = console.log;
	console.log = () => undefined;
	let answers;
	try {
		const bots = Array.from({ length: 20 }, (_, i) => `198.51.100.${20 + i}`);
		answers = await Promise.all([
			...bots.map((ip) => api.client(ip).post("/users/setup", first)),
			api.client("10.0.0.3").post("/users/setup", first),
		]);
	} finally {
		console.log = quiet;
	}
	const local = answers.pop();
	assert.equal(local.status, 201, local.text);
	for (const bot of answers) assert.equal(bot.status, 403);
	await api.db("auth").delete();
	await api.db("user_permission").delete();
	await api.db("user").delete();
});

it("accepts the setup from the addresses people use on a local network", async () => {
	for (const ip of localClients) {
		const created = await api.client(ip).post("/users/setup", first);
		assert.equal(created.status, 201, ip);
		await api.db("auth").delete();
		await api.db("user_permission").delete();
		await api.db("user").delete();
	}
	assert.equal((await api.client().get("")).body.setup, false);
});

it("makes the first user an administrator, with all visibility and a hashed password", async () => {
	// two requests at once: one wins, the other is refused, so there is never a second administrator
	const rival = { name: "Rival", email: "rival@example.com", auth: first.auth };
	const [one, two] = await Promise.all([
		api.client("10.0.0.1").post("/users/setup", first),
		api.client("10.0.0.2").post("/users/setup", rival),
	]);
	assert.deepEqual([one.status, two.status], [201, 403]);
	const created = one;
	assert.equal((await api.db("user").count({ n: "*" }).first()).n, 1);
	assert.deepEqual(created.body.roles, ["admin"]);
	assert.equal(created.body.email, "first.admin@example.com");
	assert.equal(created.body.npmpro_username, "first.admin");
	assert.equal(created.body.is_disabled, false);
	const row = await api.db("user").where({ id: created.body.id }).first();
	assert.equal(row.email, "first.admin@example.com");
	assert.deepEqual(JSON.parse(row.roles), ["admin"]);
	const permissions = await api.db("user_permission").where({ user_id: created.body.id }).first();
	assert.equal(permissions.visibility, "all");
	const auth = await api.db("auth").where({ user_id: created.body.id }).first();
	assert.equal(auth.type, "password");
	assert.notEqual(auth.secret, PASSWORD);
	assert.equal(auth.secret.includes(PASSWORD), false);
	assert.equal((await api.client().get("")).body.setup, true);
	const login = await api.client().post("/tokens", { identity: first.email, secret: PASSWORD });
	assert.equal(login.status, 200);
});

it("refuses a second setup with 403 and creates no user, whatever the payload", async () => {
	const second = { name: "Second", email: "second@example.com", auth: first.auth };
	const refused = await api.client().post("/users/setup", second);
	assert.equal(refused.status, 403);
	// once set up the address is not looked at: no setup hint, no log line
	assert.equal(refused.body.error.message_i18n, undefined);
	assert.equal((await api.db("user").count({ n: "*" }).first()).n, 1);
	assert.equal(await api.db("user").where({ email: "second@example.com" }).first(), undefined);
	// the same address is refused before it is checked as taken
	const same = await api.client().post("/users/setup", first);
	assert.equal(same.status, 403);
	// the payload is not looked at once the setup is closed
	assert.equal((await api.client("10.0.0.1").post("/users/setup", {})).status, 403);
});
