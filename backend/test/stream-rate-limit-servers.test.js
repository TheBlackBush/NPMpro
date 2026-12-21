import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import knexFactory from "knex";
import { migrateRest, migrateThrough, migrationNames } from "./support/migrations.js";
import { ENGINES, resetEngine } from "./support/servers.js";

const MIGRATION = "20261204120000_stream_rate_limit.js";
const NOW = "2026-12-04 10:00:00";

// 20261204120000_stream_rate_limit on the real database servers: the chain runs up to the migration before it, a bare
// stream is inserted without the new columns, then the migration runs, so its defaults must backfill the existing row;
// a rerun changes nothing
for (const [name, label] of [
	["postgres", "Postgres"],
	["mysql", "MySQL"],
]) {
	const engine = ENGINES[name];
	const ctx = {};
	describe(`Stream rate limit columns on ${label}`, { skip: engine.skip, timeout: 120_000 }, () => {
		before(async () => {
			await resetEngine(name);
			ctx.knex = knexFactory({ client: engine.client, connection: engine.connection() });
			ctx.dir = await mkdtemp(path.join(os.tmpdir(), "npmpro-stream-rate-limit-"));
			const db = { dir: ctx.dir };
			const names = await migrationNames();
			await migrateThrough(ctx.knex, db, names[names.indexOf(MIGRATION) - 1]);
			ctx.before = await ctx.knex.schema.hasColumn("stream", "npmpro_rate_limit_connections");
			// MySQL in strict mode keeps no default for text and json columns: the bare row goes in without it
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

		it("had no stream rate limit column before the migration", () => {
			assert.equal(ctx.before, false);
		});

		it("fills the defaults of an existing stream row", async () => {
			const row = await ctx.knex("stream").first();
			assert.equal(Number(row.npmpro_rate_limit_enabled), 0);
			assert.equal(Number(row.npmpro_rate_limit_connections), 10);
			assert.equal(Number(row.npmpro_rate_limit_dry_run), 0);
		});
	});
}
