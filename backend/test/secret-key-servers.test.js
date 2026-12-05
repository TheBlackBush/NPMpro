import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { after, before, describe, it } from "node:test";
import knexFactory from "knex";
import { connectionFileOf, sealWith } from "../lib/database/connection-file.js";
import { runMigrations } from "../lib/database/schema.js";
import { createInstanceKey } from "../lib/instance-key.js";
import { checkInstanceKey } from "../lib/instance-key-check.js";
import { createSecretBox } from "../lib/secret-box.js";
import { runSecretKey } from "../lib/secret-key/command.js";
import { forgetUnopenable, listSealed, openWith, resealAll, sampleSealed } from "../lib/secret-key/sealed-values.js";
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

// the command on the real servers: rotate and forget with the full seed, database.json holding a server password
for (const [name, label] of [
	["postgres", "Postgres"],
	["mysql", "MySQL"],
]) {
	const engine = ENGINES[name];
	const ctx = {};
	describe(`secret-key.js on ${label}`, { skip: engine.skip, timeout: 180_000 }, () => {
		before(async () => {
			await resetEngine(name);
			ctx.knex = knexFactory({ client: engine.client, connection: engine.connection() });
			await runMigrations(ctx.knex);
			ctx.dir = fs.mkdtempSync(path.join(os.tmpdir(), "secret-key-servers-"));
			ctx.data = path.join(ctx.dir, "data", "npmpro");
			fs.mkdirSync(ctx.data, { recursive: true });
			ctx.key = randomBytes(32);
			fs.writeFileSync(path.join(ctx.data, "secret.key"), ctx.key, { mode: 0o600 });
		});
		after(async () => {
			await ctx.knex?.destroy();
			fs.rmSync(ctx.dir, { recursive: true, force: true });
			await resetEngine(name);
		});

		const quiet = () => ({ write: () => true });
		const log = { info: () => {}, warn: () => {}, error: () => {} };
		const instance = () => {
			const instanceKey = createInstanceKey({ env: {}, dataDir: ctx.data, fs, log });
			instanceKey.resolve();
			return instanceKey;
		};
		let tick = 0;
		const command = (action, { input = "", args = [] } = {}) =>
			runSecretKey({
				action,
				args,
				stdin: Readable.from(input === "" ? [] : [input]),
				stdout: quiet(),
				stderr: quiet(),
				knex: ctx.knex,
				instanceKey: instance(),
				service: { stop: () => {}, start: () => {} },
				fs,
				now: () => new Date(Date.UTC(2026, 11, 6, 10, 11, tick++)),
				backupDir: path.join(ctx.dir, "data", "backups", "database"),
				env: {},
			});

		it("rotates every registry sealed entry, legacy plain TOTP and database.json in one transaction", async () => {
			await seedSealed(ctx.knex, { default: ctx.key });
			const box = createSecretBox({ forEncrypt: () => ctx.key, current: () => ctx.key });
			const content = connectionFileOf(
				{
					engine: "postgres",
					host: "db",
					port: 5432,
					user: "u",
					name: "n",
					password: "dbpass",
					ssl: { enabled: false },
				},
				{ seal: sealWith(box) },
			);
			fs.writeFileSync(path.join(ctx.data, "database.json"), `${JSON.stringify(content)}\n`, { mode: 0o600 });
			await checkInstanceKey({
				knex: ctx.knex,
				instanceKey: instance(),
				walker: { sampleSealed, openWith },
				fs,
				log,
			});
			const earlier = await listSealed(ctx.knex);

			assert.equal(await command("rotate"), 0);

			const newKey = fs.readFileSync(path.join(ctx.data, "secret.key"));
			assert.ok(!newKey.equals(ctx.key));
			const later = await listSealed(ctx.knex);
			assert.equal(later.length, earlier.length);
			assert.ok(later.every(({ value }) => value.startsWith("v1:")));
			assert.ok(later.every(({ value }) => openWith(newKey, value) !== undefined));
			assert.ok(!fs.existsSync(path.join(ctx.data, "database.json.next")));
			const password = JSON.parse(fs.readFileSync(path.join(ctx.data, "database.json"), "utf8")).password;
			assert.equal(
				createSecretBox({ forEncrypt: () => newKey, current: () => newKey }).decrypt(password).password,
				"dbpass",
			);
			ctx.key = newKey;
		});

		it("forgets what the new key cannot open and audits counts", async () => {
			const earlier = await listSealed(ctx.knex);
			// a value sealed with another key: the first webhook text
			const other = createSecretBox({ forEncrypt: () => keyB, current: () => keyB });
			await ctx
				.knex("setting")
				.where({ id: "email" })
				.update({ meta: JSON.stringify({ password: other.encrypt({ place: "x" }) }) });
			assert.equal(await command("forget", { args: ["--yes"] }), 0);
			const later = await listSealed(ctx.knex);
			assert.equal(later.length, earlier.length - 1);
			const rows = await ctx.knex("audit_log").where({ action: "updated", object_type: "setting" });
			assert.equal(rows.length, 1);
			const meta = typeof rows[0].meta === "string" ? JSON.parse(rows[0].meta) : rows[0].meta;
			assert.deepEqual(meta.forgot, { "setting:email.password": 1 });
		});
	});
}
