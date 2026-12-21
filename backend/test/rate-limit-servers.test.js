import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import knexFactory from "knex";
import { migrateRest, migrateThrough, migrationNames } from "./support/migrations.js";
import { ENGINES, resetEngine } from "./support/servers.js";

const MIGRATION = "20261203120000_rate_limit.js";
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

// 20261203120000_rate_limit on the real database servers: the chain runs up to the migration before it, bare rows are
// inserted without the new columns, then the migration runs, so its defaults must backfill existing rows of every
// table; a rerun changes nothing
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
			ctx.dir = await mkdtemp(path.join(os.tmpdir(), "npmpro-rate-limit-"));
			const db = { dir: ctx.dir };
			const names = await migrationNames();
			await migrateThrough(ctx.knex, db, names[names.indexOf(MIGRATION) - 1]);
			ctx.before = [
				await ctx.knex.schema.hasColumn("proxy_host", "npmpro_rate_limit_rate"),
				await ctx.knex.schema.hasColumn("npmpro_location", "npmpro_rate_limit_mode"),
			];
			// MySQL in strict mode keeps no default for text and json columns: these bare rows go in without it
			await ctx.knex.transaction(async (trx) => {
				if (name === "mysql") await trx.raw("SET SESSION sql_mode = ''");
				for (const [table, row] of Object.entries(HOSTS)) await trx(table).insert({ ...row, meta: "{}" });
				await trx("npmpro_location").insert({ proxy_host_id: 1, path: "/api" });
			});
			await migrateRest(ctx.knex, db);
			const { up } = await import(`../migrations/${MIGRATION}`);
			await up(ctx.knex);
		});
		// the next file of the real-server step drops single tables: leave the database empty, not fully migrated
		after(async () => {
			await ctx.knex?.destroy();
			if (ctx.dir) await rm(ctx.dir, { recursive: true, force: true });
			await resetEngine(name);
		});

		it("had no rate limit column before the migration", () => {
			assert.deepEqual(ctx.before, [false, false]);
		});

		for (const table of Object.keys(HOSTS)) {
			it(`fills the defaults of an existing ${table} row`, async () => {
				const row = await ctx.knex(table).first();
				assert.deepEqual(values(row, RATE_KEYS), RATE_DEFAULTS);
				assert.equal(Number(row.npmpro_rate_limit_enabled), 0);
				assert.equal(Number(row.npmpro_rate_limit_status), 429);
				assert.equal(Number(row.npmpro_rate_limit_dry_run), 0);
				assert.equal(Number(row.npmpro_rate_limit_private), 0);
				// Postgres hands a parsed array, MySQL and SQLite a string
				const exclude = row.npmpro_rate_limit_exclude;
				assert.notEqual(exclude, undefined);
				assert.notEqual(exclude, null);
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
