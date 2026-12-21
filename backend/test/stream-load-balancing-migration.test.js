import assert from "node:assert/strict";
import { it } from "node:test";
import { down, up } from "../migrations/20261201120000_stream_load_balancing.js";
import { migratedSqlite } from "./support/database.js";

const NOW = "2026-12-01 10:00:00";
const DOWN = /can't migrate down/u;
const SERVER_COLUMNS = [
	"id",
	"stream_id",
	"position",
	"host",
	"port",
	"weight",
	"max_fails",
	"fail_timeout",
	"backup",
	"down",
];

// 20261201120000_stream_load_balancing on SQLite; the Postgres and MySQL checks are in
// test/stream-load-balancing-servers.test.js
it("adds the balancing columns and the stream server table, and survives a rerun", async () => {
	const db = await migratedSqlite();
	try {
		const { knex } = db;
		await knex("stream").insert({
			created_on: NOW,
			modified_on: NOW,
			owner_user_id: 1,
			incoming_port: "53",
			forwarding_host: "h",
			meta: "{}",
		});
		const row = await knex("stream").first();
		assert.equal(row.npmpro_lb_method, "round_robin");
		assert.equal(row.npmpro_lb_hash_key, "");
		assert.equal(row.npmpro_lb_weight, 1);
		assert.equal(row.npmpro_lb_max_fails, 1);
		assert.equal(row.npmpro_lb_fail_timeout, 10);
		assert.equal(Number(row.npmpro_lb_backup), 0);
		assert.equal(Number(row.npmpro_lb_down), 0);

		const table = "npmpro_stream_server";
		const columns = await knex.raw(`pragma table_info(${table})`);
		assert.deepEqual(
			columns.map((c) => c.name),
			SERVER_COLUMNS,
		);
		assert.equal(columns.find((c) => c.name === "host").type.toLowerCase(), "varchar(255)");
		const indexes = await knex.raw(`pragma index_list(${table})`);
		assert.equal(indexes.find((i) => i.name === `${table}_owner_position`).unique, 1);

		const server = { stream_id: 1, position: 0, host: "a.example" };
		await knex(table).insert(server);
		await assert.rejects(knex(table).insert(server));
		const stored = await knex(table).first();
		assert.deepEqual(
			[
				stored.port,
				stored.weight,
				stored.max_fails,
				stored.fail_timeout,
				Number(stored.backup),
				Number(stored.down),
			],
			[0, 1, 1, 10, 0, 0],
		);

		await up(knex);
		assert.equal((await knex(table).count({ count: "*" }))[0].count, 1);
	} finally {
		await db.cleanup();
	}
});

it("keeps down from running", () => {
	assert.throws(() => down(), DOWN);
});
