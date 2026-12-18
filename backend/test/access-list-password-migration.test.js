import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import bcrypt from "bcryptjs";
import knexFactory from "knex";
import { knexConfigOf } from "../lib/database/knex-config.js";
import { up } from "../migrations/20261218120000_hash_access_list_passwords.js";
import { fillRow, tempSqlite } from "./support/database.js";
import { migrateThrough, migrationNames } from "./support/migrations.js";

const MIGRATION = "20261218120000_hash_access_list_passwords.js";
const BCRYPT_COST_5 = /^\$2[aby]\$05\$/u;
// biome-ignore lint/security/noSecrets: a bcrypt hash sample
const EXISTING = "$2b$05$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234";
const APR1 = "$apr1$salt$hashhashhashhashhashha";
let db;
let knex;

before(async () => {
	db = await tempSqlite();
	knex = knexFactory(knexConfigOf(db.connection));
	const names = await migrationNames();
	await migrateThrough(knex, db, names[names.indexOf(MIGRATION) - 1]);
});
after(async () => {
	await knex?.destroy();
	await db?.cleanup();
});

const put = async (table, overrides) => {
	const [id] = await knex(table).insert(fillRow(await knex(table).columnInfo(), overrides));
	return typeof id === "object" ? id.id : id;
};

it(`${MIGRATION} hashes a clear text password and keeps hashes and empty values`, async () => {
	const list = await put("access_list", { name: "imported" });
	const clear = await put("access_list_auth", { access_list_id: list, username: "bob", password: "bobpass" });
	const hashed = await put("access_list_auth", { access_list_id: list, username: "amy", password: EXISTING });
	const apr1 = await put("access_list_auth", { access_list_id: list, username: "cy", password: APR1 });
	const empty = await put("access_list_auth", { access_list_id: list, username: "di", password: "" });
	await up(knex);
	const password = async (id) => (await knex("access_list_auth").where({ id }).first()).password;
	const stored = await password(clear);
	assert.match(stored, BCRYPT_COST_5);
	assert.equal(await bcrypt.compare("bobpass", stored), true);
	assert.equal(await password(hashed), EXISTING);
	assert.equal(await password(apr1), APR1);
	assert.equal(await password(empty), "");
	// a rerun changes nothing
	await up(knex);
	assert.equal(await password(clear), stored);
});
