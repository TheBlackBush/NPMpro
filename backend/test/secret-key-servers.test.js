import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import knexFactory from "knex";
import { runMigrations } from "../lib/database/schema.js";
import { forgetUnopenable, listSealed, openWith, resealAll } from "../lib/secret-key/sealed-values.js";
import { keyA, keyB, seedSealed } from "./support/sealed-seed.js";
import { ENGINES, resetEngine } from "./support/servers.js";

const opensWith = (key, items) =>
	items.every(({ entry, value }) => {
		try {
			openWith(key, value);
			return true;
		} catch {
			return entry.store === "auth" && !value.startsWith("v1:");
		}
	});

// the sealed value walker on the real database servers: the same seed, re-seal and forget as on SQLite, inside one
// transaction each; an error after some rows were written rolls every value back
for (const [name, label] of [
	["postgres", "Postgres"],
	["mysql", "MySQL"],
]) {
	const engine = ENGINES[name];
	const ctx = {};
	describe(`Sealed value walker on ${label}`, { skip: engine.skip, timeout: 180_000 }, () => {
		before(async () => {
			await resetEngine(name);
			ctx.knex = knexFactory({ client: engine.client, connection: engine.connection() });
			await runMigrations(ctx.knex);
			ctx.ids = await seedSealed(ctx.knex, { default: keyA });
		});
		// the next file of the real-server step drops single tables: leave the database empty
		after(async () => {
			await ctx.knex?.destroy();
			await resetEngine(name);
		});

		it("lists a value for every sealed entry", async () => {
			const found = await listSealed(ctx.knex);
			assert.ok(found.length >= 14);
			assert.ok(opensWith(keyA, found));
		});

		it("rolls every value back when an error follows the first writes", async () => {
			const earlier = await listSealed(ctx.knex);
			await assert.rejects(
				ctx.knex.transaction(async (trx) => {
					const counts = await resealAll(trx, keyA, keyB);
					assert.ok(Object.values(counts).reduce((sum, count) => sum + count, 0) > 5);
					assert.ok(opensWith(keyB, await listSealed(trx)));
					throw new Error("forced after the rows");
				}),
				{ message: "forced after the rows" },
			);
			const later = await listSealed(ctx.knex);
			assert.deepEqual(later, earlier);
			assert.ok(opensWith(keyA, later));
		});

		it("re-seals every value in one transaction", async () => {
			const trx = await ctx.knex.transaction();
			try {
				await resealAll(trx, keyA, keyB);
				await trx.commit();
			} catch (error) {
				await trx.rollback();
				throw error;
			}
			const found = await listSealed(ctx.knex);
			assert.ok(opensWith(keyB, found));
			// key A opens none of the sealed texts now
			assert.equal(
				found.filter(({ value }) => value.startsWith("v1:") && opensWith(keyA, [{ entry: {}, value }])).length,
				0,
			);
		});

		it("forgets what the key cannot open and keeps the rest, in one transaction", async () => {
			// a fresh seed: everything with key A, except the email password and the webhook secret, which key B opens
			await resetEngine(name);
			await runMigrations(ctx.knex);
			const ids = await seedSealed(ctx.knex, {
				default: keyA,
				"setting:email.password": keyB,
				"webhook.secret": keyB,
			});
			const trx = await ctx.knex.transaction();
			let cleared;
			try {
				cleared = await forgetUnopenable(trx, keyB);
				await trx.commit();
			} catch (error) {
				await trx.rollback();
				throw error;
			}
			const names = cleared.map(({ entry }) => entry);
			assert.ok(names.includes("npmpro_webhook.url"));
			assert.ok(!names.includes("setting:email.password"));
			const hook = await ctx.knex("npmpro_webhook").where({ id: ids.webhook }).first();
			assert.equal(Number(hook.enabled), 0);
			assert.equal(hook.disabled_reason, "restore");
			const ddns = await ctx.knex("npmpro_ddns_record").where({ id: ids.ddns }).first();
			assert.equal(ddns.secret, null);
			assert.equal(Number(ddns.enabled), 0);
			const schedule = await ctx.knex("npmpro_backup_schedule").where({ id: ids.schedule }).first();
			assert.equal(schedule.passphrase, null);
			assert.equal(Number(schedule.enabled), 0);
			assert.equal(await ctx.knex("auth").where({ id: ids.totp }).first(), undefined);
			assert.ok(opensWith(keyB, await listSealed(ctx.knex)));
		});
	});
}
