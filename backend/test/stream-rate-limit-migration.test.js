import assert from "node:assert/strict";
import { it } from "node:test";
import { down, up } from "../migrations/20261204120000_stream_rate_limit.js";
import { migratedSqlite } from "./support/database.js";

const NOW = "2026-12-04 10:00:00";
const DOWN = /can't migrate down/u;

// 20261204120000_stream_rate_limit on SQLite; the Postgres and MySQL checks are in
// test/stream-rate-limit-servers.test.js
it("fills the defaults of an existing stream and survives a rerun", async () => {
	const db = await migratedSqlite();
	try {
		const { knex } = db;
		await knex.schema.alterTable("stream", (t) => {
			t.dropColumn("npmpro_rate_limit_enabled");
			t.dropColumn("npmpro_rate_limit_connections");
			t.dropColumn("npmpro_rate_limit_dry_run");
		});
		await knex("stream").insert({
			created_on: NOW,
			modified_on: NOW,
			owner_user_id: 1,
			incoming_port: "53",
			forwarding_host: "h",
			meta: "{}",
		});
		await up(knex);
		const row = await knex("stream").first();
		assert.equal(Number(row.npmpro_rate_limit_enabled), 0);
		assert.equal(row.npmpro_rate_limit_connections, 10);
		assert.equal(Number(row.npmpro_rate_limit_dry_run), 0);

		await up(knex);
		assert.equal((await knex("stream").count({ count: "*" }))[0].count, 1);
	} finally {
		await db.cleanup();
	}
});

it("keeps down from running", () => {
	assert.throws(() => down(), DOWN);
});
