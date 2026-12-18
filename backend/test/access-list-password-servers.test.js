import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import bcrypt from "bcryptjs";
import knexFactory from "knex";
import { fillRow } from "./support/database.js";
import { migrateRest, migrateThrough, migrationNames } from "./support/migrations.js";
import { ENGINES, resetEngine } from "./support/servers.js";

const MIGRATION = "20261218120000_hash_access_list_passwords.js";
const BCRYPT_COST_5 = /^\$2[aby]\$05\$/u;
// biome-ignore lint/security/noSecrets: a bcrypt hash sample
const EXISTING = "$2b$05$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234";

// 20261218120000_hash_access_list_passwords on the real database servers: the chain runs up to the migration before
// it, a clear text password, a hash and an empty one go in, then the rest of the chain runs
for (const [name, label] of [
	["postgres", "Postgres"],
	["mysql", "MySQL"],
]) {
	const engine = ENGINES[name];
	const ctx = {};
	describe(`Access list password migration on ${label}`, { skip: engine.skip, timeout: 120_000 }, () => {
		before(async () => {
			await resetEngine(name);
			ctx.knex = knexFactory({ client: engine.client, connection: engine.connection() });
			ctx.dir = await mkdtemp(path.join(os.tmpdir(), "npmpro-access-passwords-"));
			const db = { dir: ctx.dir };
			const names = await migrationNames();
			await migrateThrough(ctx.knex, db, names[names.indexOf(MIGRATION) - 1]);
			const put = async (table, overrides) => {
				const [id] = await ctx
					.knex(table)
					.insert(fillRow(await ctx.knex(table).columnInfo(), overrides), ["id"]);
				return typeof id === "object" ? id.id : id;
			};
			const list = await put("access_list", { name: "imported" });
			ctx.clear = await put("access_list_auth", { access_list_id: list, username: "bob", password: "bobpass" });
			ctx.hashed = await put("access_list_auth", { access_list_id: list, username: "amy", password: EXISTING });
			ctx.empty = await put("access_list_auth", { access_list_id: list, username: "di", password: "" });
			await migrateRest(ctx.knex, db);
		});
		after(async () => {
			await ctx.knex?.destroy();
			if (ctx.dir) await rm(ctx.dir, { recursive: true, force: true });
			await resetEngine(name);
		});

		it("hashes the clear text password and leaves a hash and an empty value alone", async () => {
			const password = async (id) => (await ctx.knex("access_list_auth").where({ id }).first()).password;
			const stored = await password(ctx.clear);
			assert.match(stored, BCRYPT_COST_5);
			assert.equal(await bcrypt.compare("bobpass", stored), true);
			assert.equal(await password(ctx.hashed), EXISTING);
			assert.equal(await password(ctx.empty), "");
		});
	});
}
