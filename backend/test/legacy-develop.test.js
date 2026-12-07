import "./support/secret-key-env.js";
import assert from "node:assert/strict";
import { it } from "node:test";
import knexFactory from "knex";
import { knexConfigOf } from "../lib/database/knex-config.js";
import {
	DEVELOP_KNOWN,
	DEVELOP_ONLY,
	inspectMigrations,
	prepareMigrations,
	RESTORED_OLD,
} from "../lib/database/legacy-develop.js";
import errs from "../lib/error.js";
import { migratedSqlite, tempSqlite } from "./support/database.js";
import { DEVELOP_MIGRATION_NAMES, developSqlite } from "./support/legacy-develop.js";
import { schemaSnapshot } from "./support/migrations.js";

const quiet = { info() {}, warn() {} };
const recorder = () => {
	const lines = [];
	return { lines, log: { info: (line) => lines.push(line), warn: (line) => lines.push(line) } };
};

// every row of every table, sorted, plus the schema text
const dump = async (knex) => {
	const tables = await knex("sqlite_master")
		.where({ type: "table" })
		.whereNot("name", "like", "sqlite_%")
		.pluck("name");
	const rows = {};
	for (const table of tables.sort()) rows[table] = await knex(table).select().orderByRaw("1");
	return { schema: await schemaSnapshot(knex), rows };
};

it("names the 13 develop migrations, the known 14 and the five old rows", () => {
	assert.deepEqual(DEVELOP_ONLY, DEVELOP_MIGRATION_NAMES);
	assert.deepEqual(DEVELOP_KNOWN, ["20260906220000_user_permission_meta.js", ...DEVELOP_ONLY]);
	assert.deepEqual(RESTORED_OLD, [
		"14022026145603_http3_support.js",
		"20260161994605_reset_button_values.js",
		"202602081406011_new_proxy_buttons.js",
		"202602142050081_new_and_split_proxy_buttons.js",
		"20261402145603_http3_support.js",
	]);
});

it("leaves an NPMpro database untouched (also one from nginx-proxy-manager 2.17)", async () => {
	const db = await migratedSqlite();
	try {
		const before = await dump(db.knex);
		let backups = 0;
		const result = await prepareMigrations(db.knex, { log: quiet, backup: async () => backups++ });
		assert.deepEqual(result, { converted: false });
		assert.equal(backups, 0);
		assert.deepEqual(await dump(db.knex), before);
	} finally {
		await db.cleanup();
	}
});

it("detects a develop database and backs it up once before converting", async () => {
	const db = await developSqlite();
	try {
		assert.deepEqual(await inspectMigrations(db.knex), { develop: true, unknown: [] });
		let backups = 0;
		const result = await prepareMigrations(db.knex, { log: quiet, backup: async () => backups++ });
		assert.deepEqual(result, { converted: true });
		assert.equal(backups, 1);
		const names = await db.knex("migrations").pluck("name");
		for (const name of DEVELOP_ONLY) assert.equal(names.includes(name), false, name);
		for (const name of RESTORED_OLD) assert.equal(names.filter((n) => n === name).length, 1, name);
		// a second start finds nothing to do
		assert.deepEqual(await prepareMigrations(db.knex, { log: quiet, backup: async () => backups++ }), {
			converted: false,
		});
		assert.equal(backups, 1);
	} finally {
		await db.cleanup();
	}
});

it("refuses a database with a migration it has no file for, before changing anything", async () => {
	for (const make of [migratedSqlite, developSqlite]) {
		const db = await make();
		try {
			await db
				.knex("migrations")
				.insert({ name: "20991231000000_from_the_future.js", batch: 99, migration_time: new Date() });
			const before = await dump(db.knex);
			const { log, lines } = recorder();
			let backups = 0;
			await assert.rejects(
				prepareMigrations(db.knex, { log, backup: async () => backups++ }),
				(err) =>
					err instanceof errs.UnknownMigrationsError &&
					err.public === true &&
					err.names.join() === "20991231000000_from_the_future.js" &&
					err.message.includes("20991231000000_from_the_future.js") &&
					err.message.includes("No data was changed"),
			);
			assert.equal(backups, 0);
			assert.deepEqual(lines, []);
			assert.deepEqual(await dump(db.knex), before);
		} finally {
			await db.cleanup();
		}
	}
});

it("does nothing on an empty database (a fresh install)", async () => {
	const db = await tempSqlite();
	const knex = knexFactory(knexConfigOf(db.connection));
	try {
		assert.deepEqual(await inspectMigrations(knex), { develop: false, unknown: [] });
		assert.deepEqual(await prepareMigrations(knex, { log: quiet, backup: async () => {} }), { converted: false });
	} finally {
		await knex.destroy();
		await db.cleanup();
	}
});
