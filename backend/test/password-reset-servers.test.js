import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import knexFactory from "knex";
import { verify } from "../lib/argon2.js";
import { runMigrations } from "../lib/database/schema.js";
import { runReset, secretOf, seedUser, stillOld } from "./support/password-reset-run.js";
import { ENGINES, resetEngine } from "./support/servers.js";

const NEW_PASSWORD = "brand-new-password-9";

// the command on the real servers: the DB_* variables name the database, there is no SQLite file at all
for (const [name, label] of [
	["postgres", "PostgreSQL"],
	["mysql", "MySQL or MariaDB"],
]) {
	const engine = ENGINES[name];
	const ctx = {};
	describe(`password-reset.js on ${label}`, { skip: engine.skip, timeout: 180_000 }, () => {
		before(async () => {
			await resetEngine(name);
			ctx.root = await mkdtemp(path.join(tmpdir(), "password-reset-servers-"));
			await mkdir(path.join(ctx.root, "data", "npmpro"), { recursive: true });
			ctx.knex = knexFactory({ client: engine.client, connection: engine.connection() });
			await runMigrations(ctx.knex);
			await seedUser(ctx.knex);
		});
		after(async () => {
			await ctx.knex?.destroy();
			await resetEngine(name);
			await rm(ctx.root, { recursive: true, force: true });
		});

		it("sets the password in the server database and names the engine", async () => {
			assert.equal(await stillOld(ctx.knex), true);
			const out = runReset({ root: ctx.root, env: engine.dbEnv(), input: `${NEW_PASSWORD}\n` });
			assert.equal(out.status, 0, out.stdout + out.stderr);
			assert.ok(out.stdout.includes(`has been reset (${label}).`), out.stdout);
			assert.equal(await verify(NEW_PASSWORD, await secretOf(ctx.knex)), true);
		});
	});
}
