import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import knexFactory from "knex";
import { runMigrations } from "../lib/database/schema.js";
import { ENGINES, resetEngine } from "./support/servers.js";

const NOW = "2026-11-30 10:00:00";

const count = async (knex, table) => Number((await knex(table).count({ count: "*" }))[0].count);

// 20261130120000_load_balancing on the real database servers: the migration runs through the whole chain, the
// defaults are filled, (owner, position) is unique, the owner must exist, deleting the owner removes its servers and
// a rerun changes nothing
for (const [name, label] of [
	["postgres", "Postgres"],
	["mysql", "MySQL"],
]) {
	const engine = ENGINES[name];
	const ctx = {};
	describe(`Load balancing tables on ${label}`, { skip: engine.skip, timeout: 120_000 }, () => {
		before(async () => {
			await resetEngine(name);
			ctx.knex = knexFactory({ client: engine.client, connection: engine.connection() });
			await runMigrations(ctx.knex);
			// MySQL in strict mode keeps no default for text and json columns: these bare rows go in without it
			await ctx.knex.transaction(async (trx) => {
				if (name === "mysql") await trx.raw("SET SESSION sql_mode = ''");
				await trx("proxy_host").insert({
					created_on: NOW,
					modified_on: NOW,
					owner_user_id: 1,
					domain_names: "[]",
					forward_host: "h",
					forward_port: 80,
					meta: "{}",
				});
				const host = await trx("proxy_host").first();
				await trx("npmpro_location").insert({ proxy_host_id: host.id, path: "/a" });
			});
			ctx.hostId = (await ctx.knex("proxy_host").first()).id;
			ctx.locationId = (await ctx.knex("npmpro_location").first()).id;
			const { up } = await import("../migrations/20261130120000_load_balancing.js");
			await up(ctx.knex);
		});
		after(() => ctx.knex?.destroy());

		it("fills the balancing defaults of an existing host and location", async () => {
			const { knex } = ctx;
			for (const table of ["proxy_host", "npmpro_location"]) {
				const row = await knex(table).first();
				assert.equal(row.npmpro_lb_method, "round_robin");
				assert.equal(row.npmpro_lb_hash_key, "");
				assert.equal(Number(row.npmpro_lb_weight), 1);
				assert.equal(Number(row.npmpro_lb_max_fails), 1);
				assert.equal(Number(row.npmpro_lb_fail_timeout), 10);
				assert.equal(Number(row.npmpro_lb_backup), 0);
				assert.equal(Number(row.npmpro_lb_down), 0);
			}
		});

		for (const [table, owner, idKey] of [
			["npmpro_proxy_host_server", "proxy_host_id", "hostId"],
			["npmpro_location_server", "location_id", "locationId"],
		]) {
			it(`keeps the rules of ${table}`, async () => {
				const { knex } = ctx;
				const row = { [owner]: ctx[idKey], position: 0, host: "a.example" };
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
				await assert.rejects(knex(table).insert({ ...row, [owner]: 999_999, position: 1 }));
				await knex(table).insert({ ...row, position: 1, host: "b.example" });
				const { up } = await import("../migrations/20261130120000_load_balancing.js");
				await up(knex);
				assert.equal(await count(knex, table), 2);
			});
		}

		it("removes the servers with their owner", async () => {
			const { knex } = ctx;
			await knex("npmpro_location_server").where({ location_id: ctx.locationId }).delete();
			assert.equal(await count(knex, "npmpro_location_server"), 0);
			await knex("npmpro_location_server").insert({
				location_id: ctx.locationId,
				position: 0,
				host: "c.example",
			});
			await knex("npmpro_location").where({ id: ctx.locationId }).delete();
			assert.equal(await count(knex, "npmpro_location_server"), 0);
			await knex("proxy_host").where({ id: ctx.hostId }).delete();
			assert.equal(await count(knex, "npmpro_proxy_host_server"), 0);
		});
	});
}
