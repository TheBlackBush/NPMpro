import assert from "node:assert/strict";
import { it } from "node:test";
import { down, up } from "../migrations/20261130120000_load_balancing.js";
import { migratedSqlite } from "./support/database.js";

const NOW = "2026-11-30 10:00:00";
const DOWN = /can't migrate down/u;
const SERVER_COLUMNS = ["id", "position", "host", "port", "weight", "max_fails", "fail_timeout", "backup", "down"];

const names = (columns) => columns.map((c) => c.name);

// 20261130120000_load_balancing on SQLite; the Postgres and MySQL checks are in
// test/load-balancing-servers.test.js
it("adds the balancing columns and both server tables, and survives a rerun", async () => {
	const db = await migratedSqlite();
	try {
		const { knex } = db;
		await knex("proxy_host").insert({
			created_on: NOW,
			modified_on: NOW,
			owner_user_id: 1,
			domain_names: "[]",
			forward_host: "h",
			forward_port: 80,
			meta: "{}",
		});
		await knex("npmpro_location").insert({ proxy_host_id: 1, path: "/a" });
		for (const table of ["proxy_host", "npmpro_location"]) {
			const row = await knex(table).first();
			assert.equal(row.npmpro_lb_method, "round_robin");
			assert.equal(row.npmpro_lb_hash_key, "");
			assert.equal(row.npmpro_lb_weight, 1);
			assert.equal(row.npmpro_lb_max_fails, 1);
			assert.equal(row.npmpro_lb_fail_timeout, 10);
			assert.equal(Number(row.npmpro_lb_backup), 0);
			assert.equal(Number(row.npmpro_lb_down), 0);
		}

		for (const [table, owner] of [
			["npmpro_proxy_host_server", "proxy_host_id"],
			["npmpro_location_server", "location_id"],
		]) {
			const columns = await knex.raw(`pragma table_info(${table})`);
			assert.deepEqual(names(columns), [SERVER_COLUMNS[0], owner, ...SERVER_COLUMNS.slice(1)]);
			assert.equal(columns.find((c) => c.name === "host").type.toLowerCase(), "varchar(255)");
			const indexes = await knex.raw(`pragma index_list(${table})`);
			assert.equal(indexes.find((i) => i.name === `${table}_owner_position`).unique, 1);

			const row = { [owner]: 1, position: 0, host: "a.example" };
			await knex(table).insert(row);
			await assert.rejects(knex(table).insert(row));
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
		}

		await up(knex);
		assert.equal((await knex("npmpro_proxy_host_server").count({ count: "*" }))[0].count, 1);
		assert.equal((await knex("npmpro_location_server").count({ count: "*" }))[0].count, 1);
	} finally {
		await db.cleanup();
	}
});

it("keeps down from running", () => {
	assert.throws(() => down(), DOWN);
});
