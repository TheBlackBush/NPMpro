import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import knexFactory from "knex";
import { up } from "../migrations/20261228120000_crowdsec_bot_detection_off.js";
import { ENGINES, resetEngine } from "./support/servers.js";

const COLUMN = "npmpro_crowdsec_bot_detection_off";
const TABLES = ["proxy_host", "npmpro_location"];
const SQLITE = {
	skip: false,
	client: "better-sqlite3",
	connection: () => ({ filename: ":memory:" }),
};

// 20261228120000_crowdsec_bot_detection_off on SQLite and on the real database servers (a file of its own, see
// oidc-identity-servers.test.js): rows from before the migration get 0, and a rerun changes nothing
for (const [name, label] of [
	["sqlite", "SQLite"],
	["postgres", "Postgres"],
	["mysql", "MySQL"],
]) {
	const engine = ENGINES[name] ?? SQLITE;
	const ctx = {};
	describe(`Bot detection column on ${label}`, { skip: engine.skip, timeout: 120_000 }, () => {
		before(async () => {
			if (name !== "sqlite") await resetEngine(name);
			ctx.knex = knexFactory({
				client: engine.client,
				connection: engine.connection(),
				useNullAsDefault: name === "sqlite",
			});
			for (const table of TABLES) {
				await ctx.knex.schema.createTable(table, (t) => {
					t.increments().primary();
					t.string("label").notNull();
				});
				await ctx.knex(table).insert({ label: "old" });
			}
			await up(ctx.knex);
			for (const table of TABLES) await ctx.knex(table).insert({ label: "on", [COLUMN]: 1 });
			await up(ctx.knex);
		});
		after(async () => {
			await ctx.knex?.destroy();
			if (name !== "sqlite") await resetEngine(name);
		});

		for (const table of TABLES) {
			it(`${table}: 0 for a row from before, a set value survives a rerun, never null`, async () => {
				const rows = await ctx.knex(table).orderBy("id");
				assert.deepEqual(
					rows.map((row) => [row.label, Number(row[COLUMN])]),
					[
						["old", 0],
						["on", 1],
					],
				);
				assert.equal((await ctx.knex(table).columnInfo())[COLUMN].nullable, false);
			});
		}
	});
}
