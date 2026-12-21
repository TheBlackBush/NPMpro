import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import knexFactory from "knex";
import { runMigrations } from "../lib/database/schema.js";
import { ENGINES, resetEngine } from "./support/servers.js";

const NOW = "2026-12-01 10:00:00";

const count = async (knex, table) => Number((await knex(table).count({ count: "*" }))[0].count);

// 20261201120000_stream_load_balancing on the real database servers: the migration runs through the whole chain, the
// defaults are filled, (stream, position) is unique, the stream must exist, deleting the stream removes its servers
// and a rerun changes nothing
for (const [name, label] of [
	["postgres", "Postgres"],
	["mysql", "MySQL"],
]) {
	const engine = ENGINES[name];
	const ctx = {};
	describe(`Stream load balancing table on ${label}`, { skip: engine.skip, timeout: 120_000 }, () => {
		before(async () => {
			await resetEngine(name);
			ctx.knex = knexFactory({ client: engine.client, connection: engine.connection() });
			await runMigrations(ctx.knex);
			// MySQL in strict mode keeps no default for text and json columns: this bare row goes in without it
			await ctx.knex.transaction(async (trx) => {
				if (name === "mysql") await trx.raw("SET SESSION sql_mode = ''");
				await trx("stream").insert({
					created_on: NOW,
					modified_on: NOW,
					owner_user_id: 1,
					incoming_port: "53",
					forwarding_host: "h",
					meta: "{}",
				});
			});
			ctx.streamId = (await ctx.knex("stream").first()).id;
			const { up } = await import("../migrations/20261201120000_stream_load_balancing.js");
			await up(ctx.knex);
		});
		after(() => ctx.knex?.destroy());

		it("fills the balancing defaults of an existing stream", async () => {
			const row = await ctx.knex("stream").first();
			assert.equal(row.npmpro_lb_method, "round_robin");
			assert.equal(row.npmpro_lb_hash_key, "");
			assert.equal(Number(row.npmpro_lb_weight), 1);
			assert.equal(Number(row.npmpro_lb_max_fails), 1);
			assert.equal(Number(row.npmpro_lb_fail_timeout), 10);
			assert.equal(Number(row.npmpro_lb_backup), 0);
			assert.equal(Number(row.npmpro_lb_down), 0);
		});

		it("keeps the rules of npmpro_stream_server", async () => {
			const { knex } = ctx;
			const table = "npmpro_stream_server";
			const row = { stream_id: ctx.streamId, position: 0, host: "a.example" };
			await knex(table).insert(row);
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
			await assert.rejects(knex(table).insert(row));
			await assert.rejects(knex(table).insert({ ...row, stream_id: 999_999, position: 1 }));
			await knex(table).insert({ ...row, position: 1, host: "b.example" });
			const { up } = await import("../migrations/20261201120000_stream_load_balancing.js");
			await up(knex);
			assert.equal(await count(knex, table), 2);
		});

		it("removes the servers with their stream", async () => {
			const { knex } = ctx;
			await knex("stream").where({ id: ctx.streamId }).delete();
			assert.equal(await count(knex, "npmpro_stream_server"), 0);
		});
	});
}
