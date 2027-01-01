import assert from "node:assert/strict";
import { access, copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import knexFactory from "knex";
import { verify } from "../lib/argon2.js";
import { knexConfigOf } from "../lib/database/knex-config.js";
import { migratedSqlite } from "./support/database.js";
import { EMAIL, runReset, secretOf, seedUser, stillOld } from "./support/password-reset-run.js";

const RE_RESET_SQLITE = /Password for user locked@example\.com has been reset \(SQLite\)\./u;
const RE_MFA = /MFA for user locked@example\.com has been disabled \(SQLite\)\./u;
const RE_NO_USER = /No user found with email nobody@example\.com/u;
const RE_MISSING = /Cannot connect to the sqlite database .*database\.sqlite: the file does not exist/u;
const RE_FAILED = /^Password reset failed: /u;
const RE_PROMPT = /New password/u;
// the stored hash (argon2 parameters, nonce and tag)
const RE_HASH = /nonce|"tag"|argon2/u;
const RE_SQL = /update|secret/iu;
const RE_TRIGGER_FAILED = /^Password reset failed: SQLITE_CONSTRAINT_TRIGGER: blocked by a test trigger$/u;
const NEW_PASSWORD = "brand-new-password-9";
const RE_UNSAFE = /^Warning: this password is not safe, set another one\.$/gmu;
const MOVED = "database-20261201-000000.sqlite";

// the tool must write to the database the backend opens: here the one database.json names, not database.sqlite
describe("password-reset.js", () => {
	const ctx = {};
	before(async () => {
		ctx.root = await mkdtemp(path.join(tmpdir(), "password-reset-"));
		const data = path.join(ctx.root, "data", "npmpro");
		await mkdir(data, { recursive: true });
		ctx.dbs = {};
		for (const name of ["database.sqlite", MOVED]) {
			const template = await migratedSqlite(name);
			await template.knex.destroy();
			await copyFile(template.file, path.join(data, name));
			await template.cleanup();
			const knex = knexFactory(knexConfigOf({ engine: "sqlite", file: path.join(data, name) }));
			await seedUser(knex);
			ctx.dbs[name] = knex;
		}
		await writeFile(
			path.join(data, "database.json"),
			JSON.stringify({ version: 1, engine: "sqlite", file: path.join(data, MOVED) }),
		);
	});
	after(async () => {
		for (const knex of Object.values(ctx.dbs)) await knex.destroy();
		await rm(ctx.root, { recursive: true, force: true });
	});

	it("sets the password in the database database.json names and leaves database.sqlite alone", async () => {
		const out = runReset({ root: ctx.root, input: `${NEW_PASSWORD}\n` });
		assert.equal(out.status, 0, out.stdout + out.stderr);
		assert.match(out.stdout, RE_RESET_SQLITE);
		assert.equal(await verify(NEW_PASSWORD, await secretOf(ctx.dbs[MOVED])), true);
		assert.equal(await stillOld(ctx.dbs["database.sqlite"]), true);
	});

	it("warns about no strong password", () => {
		const out = runReset({ root: ctx.root, input: `${NEW_PASSWORD}\n` });
		assert.equal(out.status, 0, out.stdout + out.stderr);
		assert.doesNotMatch(out.stdout + out.stderr, RE_UNSAFE);
	});

	// what a run with this password did
	const run = async (password) => {
		const out = runReset({ root: ctx.root, input: `${password}\n` });
		// the email address is printed in the line about the reset, as before
		const rest = (out.stdout + out.stderr).replaceAll(EMAIL, "").toLowerCase();
		return {
			status: out.status,
			warnings: out.stdout.match(RE_UNSAFE)?.length ?? 0,
			echoed: rest.includes(password.toLowerCase()),
			stored: await verify(password, await secretOf(ctx.dbs[MOVED])),
		};
	};
	const WARNED = { status: 0, warnings: 1, echoed: false, stored: true };

	it("sets a sign-in name or a weak password and warns once", async () => {
		// a strong password by itself: only the name of the account makes it a poor one
		const name = ["Xq7v", "Rm2k", "Lw9t"].join("");
		await ctx.dbs[MOVED]("user").where({ email: EMAIL }).update({
			name,
			npmpro_username: "zk4-pvn8-rty3",
		});
		for (const password of [EMAIL.toUpperCase(), "ZK4-pvn8-rty3", name, "qwertyuiop"]) {
			assert.deepEqual(await run(password), WARNED);
		}
	});

	it("turns off two-factor authentication there", async () => {
		const knex = ctx.dbs[MOVED];
		const { id } = await knex("user").where({ email: EMAIL }).first();
		const stamp = "2026-10-29 10:00:00";
		await knex("auth").insert({
			user_id: id,
			type: "totp",
			secret: "x",
			meta: "{}",
			created_on: stamp,
			modified_on: stamp,
		});
		const out = runReset({ root: ctx.root, args: [EMAIL, "--disable-mfa"], input: "\n" });
		assert.equal(out.status, 0, out.stdout + out.stderr);
		assert.match(out.stdout, RE_MFA);
		assert.equal((await knex("auth").where({ user_id: id, type: "totp" })).length, 0);
	});

	it("says so and exits 1 for an unknown user", () => {
		const out = runReset({ root: ctx.root, args: ["nobody@example.com"], input: `${NEW_PASSWORD}\n` });
		assert.equal(out.status, 1);
		assert.match(out.stdout, RE_NO_USER);
	});

	it("refuses a missing SQLite file and does not create it", async () => {
		const root = await mkdtemp(path.join(tmpdir(), "password-reset-empty-"));
		await mkdir(path.join(root, "data", "npmpro"), { recursive: true });
		const out = runReset({ root, input: `${NEW_PASSWORD}\n` });
		assert.equal(out.status, 1);
		assert.match(out.stderr, RE_MISSING);
		// refused before the password is asked for
		assert.doesNotMatch(out.stdout, RE_PROMPT);
		await assert.rejects(access(path.join(root, "data", "npmpro", "database.sqlite")));
		await rm(root, { recursive: true, force: true });
	});

	it("works on a database from before the username column", async () => {
		const knex = ctx.dbs[MOVED];
		await knex.schema.alterTable("user", (table) => {
			table.dropUnique(["npmpro_username"], "user_npmpro_username_uq");
		});
		await knex.schema.alterTable("user", (table) => {
			table.dropColumn("npmpro_username");
		});
		assert.equal(await knex.schema.hasColumn("user", "npmpro_username"), false);
		assert.deepEqual(await run("qwertyuiop"), WARNED);
	});

	it("prints the driver code and message, never the SQL or its values", async () => {
		const knex = ctx.dbs[MOVED];
		await knex.raw(
			"CREATE TRIGGER block_reset BEFORE UPDATE ON auth BEGIN SELECT RAISE(ABORT, 'blocked by a test trigger'); END",
		);
		try {
			const out = runReset({ root: ctx.root, input: `${NEW_PASSWORD}\n` });
			assert.equal(out.status, 1);
			const lines = out.stderr.split("\n").filter(Boolean);
			assert.equal(lines.length, 1, out.stderr);
			assert.match(lines[0], RE_TRIGGER_FAILED);
			assert.doesNotMatch(lines[0], RE_HASH);
			assert.doesNotMatch(lines[0], RE_SQL);
		} finally {
			await knex.raw("DROP TRIGGER block_reset");
		}
	});

	it("prints one line and exits 1 when the database cannot be reached", () => {
		const env = {
			DB_POSTGRES_HOST: "127.0.0.1",
			DB_POSTGRES_PORT: "1",
			DB_POSTGRES_USER: "u",
			DB_POSTGRES_PASSWORD: "p",
			DB_POSTGRES_NAME: "n",
		};
		const out = runReset({ root: ctx.root, env, input: `${NEW_PASSWORD}\n` });
		assert.equal(out.status, 1);
		const lines = out.stderr.split("\n").filter(Boolean);
		assert.equal(lines.length, 1, out.stderr);
		assert.match(lines[0], RE_FAILED);
	});
});
