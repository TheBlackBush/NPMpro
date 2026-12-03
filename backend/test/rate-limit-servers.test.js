import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import knexFactory from "knex";
import { runMigrations } from "../lib/database/schema.js";
import { ENGINES, resetEngine } from "./support/servers.js";

const NOW = "2026-12-03 10:00:00";
const RATE_DEFAULTS = [10, "s", 20, "nodelay", 0];
const RATE_KEYS = [
	"npmpro_rate_limit_rate",
	"npmpro_rate_limit_unit",
	"npmpro_rate_limit_burst",
	"npmpro_rate_limit_excess",
	"npmpro_rate_limit_delay",
];
const BASE = { created_on: NOW, modified_on: NOW, owner_user_id: 1 };
const HOSTS = {
	proxy_host: { ...BASE, domain_names: '["a.example"]', forward_host: "h", forward_port: 80 },
	redirection_host: { ...BASE, domain_names: '["b.example"]', forward_domain_name: "c.example" },
	dead_host: { ...BASE, domain_names: '["d.example"]' },
};

const values = (row, keys) => keys.map((key) => row[key]);

// 20261203120000_rate_limit on the real database servers: bare rows are inserted before the migration runs again, so
// the defaults must fill existing rows of every table, and a rerun changes nothing
for (const [name, label] of [
	["postgres", "Postgres"],
	["mysql", "MySQL"],
]) {
	const engine = ENGINES[name];
	const ctx = {};
	describe(`Rate limit columns on ${label}`, { skip: engine.skip, timeout: 120_000 }, () => {
		before(async () => {
			await resetEngine(name);
			ctx.knex = knexFactory({ client: engine.client, connection: engine.connection() });
			await runMigrations(ctx.knex);
			// MySQL in strict mode keeps no default for text and json columns: these bare rows go in without it
			await ctx.knex.transaction(async (trx) => {
				if (name === "mysql") await trx.raw("SET SESSION sql_mode = ''");
				for (const [table, row] of Object.entries(HOSTS)) await trx(table).insert({ ...row, meta: "{}" });
				await trx("npmpro_location").insert({ proxy_host_id: 1, path: "/api" });
			});
			const { up } = await import("../migrations/20261203120000_rate_limit.js");
			await up(ctx.knex);
		});
		after(() => ctx.knex?.destroy());

		for (const table of Object.keys(HOSTS)) {
			it(`fills the defaults of an existing ${table} row`, async () => {
				const row = await ctx.knex(table).first();
				assert.deepEqual(values(row, RATE_KEYS), RATE_DEFAULTS);
				assert.equal(Number(row.npmpro_rate_limit_enabled), 0);
				assert.equal(Number(row.npmpro_rate_limit_status), 429);
				assert.equal(Number(row.npmpro_rate_limit_dry_run), 0);
				assert.equal(Number(row.npmpro_rate_limit_private), 0);
				// Postgres hands a parsed array, MySQL and SQLite a string
				const exclude = row.npmpro_rate_limit_exclude ?? "[]";
				assert.deepEqual(typeof exclude === "string" ? JSON.parse(exclude) : exclude, []);
			});
		}

		it("fills the defaults of an existing location row", async () => {
			const row = await ctx.knex("npmpro_location").first();
			assert.equal(row.npmpro_rate_limit_mode, "host");
			assert.deepEqual(values(row, RATE_KEYS), RATE_DEFAULTS);
		});
	});
}
