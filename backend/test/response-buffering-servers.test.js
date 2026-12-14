import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import knexFactory from "knex";
import { migrateRest, migrateThrough, migrationNames } from "./support/migrations.js";
import { ENGINES, resetEngine } from "./support/servers.js";

const MIGRATION = "20261213120000_response_buffering_modes.js";
const BUFFERING = "npmpro_proxy_response_buffering";
const NOW = "2026-12-13 10:00:00";
const TEXT_COLUMN = /char/iu;
const DEFAULT_MODE = /on_auto/u;

// 20261213120000_response_buffering_modes on the real database servers: the chain runs up to the migration before it,
// two hosts and two locations get the old 0 and 1, then the rest of the chain runs; the integer column becomes a
// string with the old values mapped, and a rerun changes nothing
for (const [name, label] of [
	["postgres", "Postgres"],
	["mysql", "MySQL"],
]) {
	const engine = ENGINES[name];
	const ctx = {};
	describe(`Response buffering modes on ${label}`, { skip: engine.skip, timeout: 120_000 }, () => {
		before(async () => {
			await resetEngine(name);
			ctx.knex = knexFactory({ client: engine.client, connection: engine.connection() });
			ctx.dir = await mkdtemp(path.join(os.tmpdir(), "npmpro-response-buffering-"));
			const db = { dir: ctx.dir };
			const names = await migrationNames();
			await migrateThrough(ctx.knex, db, names[names.indexOf(MIGRATION) - 1]);
			ctx.typeBefore = (await ctx.knex("proxy_host").columnInfo())[BUFFERING].type;
			// MySQL in strict mode keeps no default for text and json columns: the bare rows go in without it
			await ctx.knex.transaction(async (trx) => {
				if (name === "mysql") await trx.raw("SET SESSION sql_mode = ''");
				const host = (mode, port) => ({
					created_on: NOW,
					modified_on: NOW,
					owner_user_id: 1,
					domain_names: '["a.example.com"]',
					forward_host: "h",
					forward_port: port,
					meta: "{}",
					[BUFFERING]: mode,
				});
				const [on] = await trx("proxy_host").insert(host(1, 81), ["id"]);
				const [off] = await trx("proxy_host").insert(host(0, 82), ["id"]);
				ctx.on = typeof on === "object" ? on.id : on;
				ctx.off = typeof off === "object" ? off.id : off;
				await trx("npmpro_location").insert({ proxy_host_id: ctx.off, path: "/live", [BUFFERING]: 1 });
				await trx("npmpro_location").insert({ proxy_host_id: ctx.on, path: "/plain", [BUFFERING]: 0 });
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

		it("had an integer column before the migration", () => {
			assert.doesNotMatch(ctx.typeBefore, TEXT_COLUMN);
		});

		it("maps 1 to off_auto and 0 to on_auto on hosts and locations, also after a rerun", async () => {
			const host = async (id) => (await ctx.knex("proxy_host").where("id", id).first())[BUFFERING];
			assert.equal(await host(ctx.on), "off_auto");
			assert.equal(await host(ctx.off), "on_auto");
			const locations = await ctx.knex("npmpro_location").orderBy("path").pluck(BUFFERING);
			assert.deepEqual(locations, ["off_auto", "on_auto"]);
		});

		it("leaves a NOT NULL string column with the default on_auto on both tables", async () => {
			for (const table of ["proxy_host", "npmpro_location"]) {
				const info = (await ctx.knex(table).columnInfo())[BUFFERING];
				assert.match(info.type, TEXT_COLUMN, table);
				assert.equal(info.nullable, false, table);
				assert.match(String(info.defaultValue), DEFAULT_MODE, table);
			}
		});
	});
}
