import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { forgetUnopenable, listSealed, openWith, resealAll, sampleSealed } from "../lib/secret-key/sealed-values.js";
import { sealedValues } from "../lib/value-registry.js";
import { migratedSqlite } from "./support/database.js";
import { boxOf, keyA, keyB, seedSealed } from "./support/sealed-seed.js";

const TOTP_BEFORE = { true: "BASE32TOTP", false: "LEGACYPLAIN" };
const CANNOT_OPEN = /cannot be opened with the current key/u;
const SEALED_TEXT = /v1:/u;
const label = (entry) => `${entry.store}.${entry.key}`;
const TABLE_ENTRIES = sealedValues().filter((entry) => !entry.store.startsWith("file:"));
const setting = async (knex, id) => JSON.parse((await knex("setting").where({ id }).first()).meta);

describe("sealed value walker", () => {
	let db;
	let ids;
	before(async () => {
		db = await migratedSqlite();
		ids = await seedSealed(db.knex);
	});
	after(() => db.cleanup());

	it("lists one value for every sealed entry of the registry that has a table, and none from a file", async () => {
		const found = await listSealed(db.knex);
		const labels = found.map(({ entry }) => label(entry));
		for (const entry of TABLE_ENTRIES) assert.ok(labels.includes(label(entry)), `${label(entry)} not listed`);
		assert.equal(labels.filter((name) => name.startsWith("file:")).length, 0);
		// the TOTP entry lists the sealed row and the legacy plain row, not the password hash
		assert.equal(found.filter(({ entry }) => entry.store === "auth").length, 2);
		assert.ok(found.every(({ value }) => typeof value === "string" && value !== ""));
	});

	it("samples at most one sealed value per entry as { value }", async () => {
		const sample = await sampleSealed(db.knex);
		assert.ok(sample.length > 0 && sample.length <= TABLE_ENTRIES.length);
		for (const item of sample) {
			assert.deepEqual(Object.keys(item), ["value"]);
			assert.ok(item.value.startsWith("v1:"));
			assert.doesNotThrow(() => openWith(keyA, item.value));
		}
		assert.equal(sample.length, TABLE_ENTRIES.length);
	});

	it("opens a sealed text and counts a legacy plain text as open", () => {
		const text = boxOf(keyA).encrypt({ a: 1 });
		assert.deepEqual(openWith(keyA, text), { a: 1 });
		assert.throws(() => openWith(keyB, text));
		assert.equal(openWith(keyB, "PLAINBASE32"), "PLAINBASE32");
	});

	it("handles every sealed entry with a table when it forgets (no entry skipped)", async () => {
		const trx = await db.knex.transaction();
		try {
			const cleared = await forgetUnopenable(trx, keyB);
			const names = new Set(cleared.map(({ entry }) => entry));
			// a webhook whose URL is lost is emptied whole, so its secrets leave with it
			const withUrl = new Set(["npmpro_webhook.secret", "npmpro_webhook.previous_secret"]);
			for (const entry of TABLE_ENTRIES.filter((one) => !withUrl.has(label(one)))) {
				assert.ok(names.has(label(entry)), `${label(entry)} not cleared`);
			}
			// what is left opens: the credential sealed {} with key B and the legacy plain TOTP row (open for any key)
			const left = await listSealed(trx);
			assert.deepEqual(
				left.map(({ entry, value }) => [label(entry), openWith(keyB, value)]),
				[
					["npmpro_dns_credential.values", {}],
					["auth.secret", "LEGACYPLAIN"],
				],
			);
		} finally {
			await trx.rollback();
		}
	});

	it("re-seals every value, so keyB opens it, keyA does not, and the payloads stay", async () => {
		const earlier = await listSealed(db.knex);
		const trx = await db.knex.transaction();
		let counts;
		try {
			counts = await resealAll(trx, keyA, keyB);
			await trx.commit();
		} catch (error) {
			await trx.rollback();
			throw error;
		}
		for (const entry of TABLE_ENTRIES) assert.ok(counts[label(entry)] >= 1, `${label(entry)} not re-sealed`);
		const later = await listSealed(db.knex);
		assert.equal(later.length, earlier.length);
		for (const item of later) {
			const old = earlier.find((one) => label(one.entry) === label(item.entry) && one.id === item.id);
			assert.throws(() => openWith(keyA, item.value), undefined, label(item.entry));
			// a TOTP secret is sealed as { totp }, the plain legacy one included
			const was =
				item.entry.store === "auth"
					? { totp: TOTP_BEFORE[old.value.startsWith("v1:")] }
					: openWith(keyA, old.value);
			assert.deepEqual(openWith(keyB, item.value), was);
		}
		assert.deepEqual((await db.knex("auth").where({ id: ids.password }).first()).secret, "$argon2id$hash");
		assert.equal((await setting(db.knex, "oidc")).plain, "x");
	});

	it("stops with no value in the message when a value cannot be opened, and changes nothing", async () => {
		const trx = await db.knex.transaction();
		try {
			await assert.rejects(resealAll(trx, keyA, keyA), (error) => {
				assert.match(error.message, CANNOT_OPEN);
				assert.doesNotMatch(error.message, SEALED_TEXT);
				return true;
			});
		} finally {
			await trx.rollback();
		}
		const [first] = await listSealed(db.knex);
		assert.doesNotThrow(() => openWith(keyB, first.value));
	});
});

describe("forgetting what a key cannot open", () => {
	let db;
	let ids;
	before(async () => {
		db = await migratedSqlite();
		// everything is sealed with key A, except the email password and the webhook secret, which key B opens
		ids = await seedSealed(db.knex, { default: keyA, "setting:email.password": keyB, "webhook.secret": keyB });
	});
	after(() => db.cleanup());

	it("clears only what the key cannot open, to the empty states", async () => {
		const trx = await db.knex.transaction();
		let cleared;
		try {
			cleared = await forgetUnopenable(trx, keyB);
			await trx.commit();
		} catch (error) {
			await trx.rollback();
			throw error;
		}
		const names = cleared.map(({ entry }) => entry);
		assert.ok(!names.includes("setting:email.password"));
		assert.ok(!names.includes("npmpro_webhook.secret"));
		assert.ok(names.includes("npmpro_webhook.url"));
		// settings: the key is gone, the others stay
		assert.equal((await setting(db.knex, "oidc")).client_secret, undefined);
		assert.equal((await setting(db.knex, "crowdsec")).api_key, undefined);
		assert.equal((await setting(db.knex, "crowdsec")).captcha_secret_key, undefined);
		assert.equal((await setting(db.knex, "traffic-state")).visitor_key, undefined);
		assert.equal((await setting(db.knex, "geoip")).plain, "x");
		assert.ok((await setting(db.knex, "email")).password.startsWith("v1:"));
		// DNS credential: sealed {} with the current key
		const dns = await db.knex("npmpro_dns_credential").where({ id: ids.dns }).first();
		assert.deepEqual(openWith(keyB, dns.values), {});
		// DDNS record: no secret, disabled with the reason
		const ddns = await db.knex("npmpro_ddns_record").where({ id: ids.ddns }).first();
		assert.equal(ddns.secret, null);
		assert.equal(Number(ddns.enabled), 0);
		assert.equal(ddns.state, "disabled");
		assert.equal(JSON.parse(ddns.meta).error_i18n, "error.ddns-custom-url-missing");
		// webhook: unusable and off, reason restore
		const hook = await db.knex("npmpro_webhook").where({ id: ids.webhook }).first();
		assert.equal(Number(hook.enabled), 0);
		assert.equal(hook.disabled_reason, "restore");
		assert.deepEqual([hook.url, hook.url_hint, hook.secret, hook.previous_secret], ["", "", "", null]);
		// schedule: no passphrase, paused
		const schedule = await db.knex("npmpro_backup_schedule").where({ id: ids.schedule }).first();
		assert.equal(schedule.passphrase, null);
		assert.equal(Number(schedule.enabled), 0);
		assert.equal(schedule.next_run_at, null);
		// ACME account: EAB columns null
		const acme = await db.knex("npmpro_acme_account").where({ id: ids.acme }).first();
		assert.deepEqual([acme.eab_kid, acme.eab_hmac_key], [null, null]);
		// TOTP: the sealed factor is deleted and its user is listed, the legacy plain one and the password stay
		assert.equal(await db.knex("auth").where({ id: ids.totp }).first(), undefined);
		assert.ok(await db.knex("auth").where({ id: ids.pending }).first());
		assert.ok(await db.knex("auth").where({ id: ids.password }).first());
		assert.deepEqual(
			cleared.filter(({ entry }) => entry === "auth.secret"),
			[{ entry: "auth.secret", id: ids.totp, userId: ids.user }],
		);
	});

	it("clears nothing a second time", async () => {
		const trx = await db.knex.transaction();
		try {
			assert.deepEqual(await forgetUnopenable(trx, keyB), []);
		} finally {
			await trx.rollback();
		}
	});

	it("drops only a previous webhook secret that cannot be opened", async () => {
		const other = await migratedSqlite();
		try {
			const made = await seedSealed(other.knex, { default: keyB, "webhook.previous": keyA });
			const trx = await other.knex.transaction();
			try {
				const cleared = await forgetUnopenable(trx, keyB);
				assert.deepEqual(
					cleared.map(({ entry }) => entry),
					["npmpro_webhook.previous_secret"],
				);
				await trx.commit();
			} catch (error) {
				await trx.rollback();
				throw error;
			}
			const hook = await other.knex("npmpro_webhook").where({ id: made.webhook }).first();
			assert.equal(Number(hook.enabled), 1);
			assert.equal(hook.previous_secret, null);
			assert.equal(hook.previous_secret_until, null);
			assert.ok(hook.url.startsWith("v1:"));
		} finally {
			await other.cleanup();
		}
	});
});
