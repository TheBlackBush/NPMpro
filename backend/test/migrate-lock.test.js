import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import knexFactory from "knex";
import { knexConfigOf } from "../lib/database/knex-config.js";
import { dropDoubledLockRows } from "../migrate.js";
import { migratedSqlite, tempSqlite } from "./support/database.js";

const config = { tableName: "migrations", directory: fileURLToPath(new URL("../migrations", import.meta.url)) };

describe("A doubled knex lock row", () => {
	const ctx = {};
	before(async () => {
		ctx.db = await migratedSqlite();
	});
	after(() => ctx.db.cleanup());

	it("blocks knex, and one cleanup before the migration lets the start through", async () => {
		await ctx.db.knex("migrations_lock").insert({ is_locked: 0 });
		assert.equal((await ctx.db.knex("migrations_lock")).length, 2);
		await assert.rejects(ctx.db.knex.migrate.latest(config), { message: "Migration table is already locked" });
		await dropDoubledLockRows(ctx.db.knex);
		assert.equal((await ctx.db.knex("migrations_lock")).length, 1);
		await ctx.db.knex.migrate.latest(config);
	});

	it("leaves a held lock alone", async () => {
		await ctx.db.knex("migrations_lock").update({ is_locked: 1 });
		await ctx.db.knex("migrations_lock").insert({ is_locked: 0 });
		await dropDoubledLockRows(ctx.db.knex);
		assert.equal((await ctx.db.knex("migrations_lock")).length, 2);
	});

	it("does nothing without a lock table", async () => {
		const other = await tempSqlite();
		const knex = knexFactory(knexConfigOf(other.connection));
		try {
			await dropDoubledLockRows(knex);
			assert.equal(await knex.schema.hasTable("migrations_lock"), false);
		} finally {
			await knex.destroy();
			await other.cleanup();
		}
	});
});
