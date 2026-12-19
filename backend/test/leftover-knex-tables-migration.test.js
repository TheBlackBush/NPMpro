import assert from "node:assert/strict";
import { it } from "node:test";
import { compareSchemas } from "../lib/database/schema.js";
import errs from "../lib/error.js";
import { up } from "../migrations/20261218130000_drop_leftover_knex_tables.js";
import { migratedSqlite } from "./support/database.js";

const MIGRATION = "20261218130000_drop_leftover_knex_tables.js";

// the two tables an nginx-proxy-manager database carries next to NPMpro's own `migrations`
const addLeftovers = async (knex) => {
	await knex.schema.createTable("knex_migrations", (t) => {
		t.increments();
		t.string("name");
		t.integer("batch");
	});
	await knex.schema.createTable("knex_migrations_lock", (t) => {
		t.increments("index");
		t.integer("is_locked");
	});
};

it(`${MIGRATION} drops the empty leftover tables so a database move passes the schema check`, async () => {
	const source = await migratedSqlite();
	const target = await migratedSqlite();
	try {
		await addLeftovers(source.knex);
		await assert.rejects(
			compareSchemas(source.knex, target.knex),
			(error) => error instanceof errs.DatabaseMoveError && error.message.includes("knex_migrations"),
		);
		await up(source.knex);
		assert.equal(await source.knex.schema.hasTable("knex_migrations"), false);
		assert.equal(await source.knex.schema.hasTable("knex_migrations_lock"), false);
		assert.equal(await source.knex.schema.hasTable("migrations"), true, "NPMpro's own table stays");
		await compareSchemas(source.knex, target.knex);
		// a rerun on a database without them changes nothing
		await up(source.knex);
	} finally {
		await source.cleanup();
		await target.cleanup();
	}
});

it(`${MIGRATION} keeps a knex_migrations table that has rows`, async () => {
	const db = await migratedSqlite();
	try {
		await addLeftovers(db.knex);
		await db.knex("knex_migrations").insert({ name: "x.js", batch: 1 });
		await up(db.knex);
		assert.equal(await db.knex.schema.hasTable("knex_migrations"), true);
		assert.equal(await db.knex.schema.hasTable("knex_migrations_lock"), true);
	} finally {
		await db.cleanup();
	}
});
