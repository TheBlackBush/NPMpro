import "./support/secret-key-env.js";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { DEVELOP_MIGRATION_NAMES, developSqlite } from "./support/legacy-develop.js";
import { pragmaStructure, structureOf } from "./support/migrations.js";

const REFERENCE = new URL("./fixtures/develop-structure.json", import.meta.url);

it("the fixture has the structure the upstream develop migrations build", async () => {
	const db = await developSqlite({ rows: false });
	try {
		const actual = await pragmaStructure(db.knex);
		const expected = JSON.parse(await readFile(REFERENCE, "utf8"));
		assert.deepEqual(actual, expected);
	} finally {
		await db.cleanup();
	}
});

it("the fixture lists the 13 develop migrations and not the five rows the image deletes", async () => {
	const db = await developSqlite();
	try {
		const names = await db.knex("migrations").pluck("name");
		for (const name of DEVELOP_MIGRATION_NAMES) assert.ok(names.includes(name), name);
		assert.equal(names.includes("20260161994605_reset_button_values.js"), false);
		assert.equal(names.includes("20260906220000_user_permission_meta.js"), true);
		const admin = await db.knex("user").where("id", 1).first();
		assert.equal(admin.npmplus_is_admin, 1);
		assert.equal(admin.roles, "[]");
		assert.deepEqual(
			(await db.knex("proxy_host").orderBy("id").pluck("npmplus_proxy_response_buffering")).slice(0, 6),
			["off_auto", "on_auto", "on_forced", "ram_only_auto", "ram_only_forced", "off_forced"],
		);
	} finally {
		await db.cleanup();
	}
});

it("structureOf describes tables, columns and migrations of the fixture", async () => {
	const db = await developSqlite({ rows: false });
	try {
		const structure = await structureOf(db.knex);
		assert.ok(structure.tables.includes("npmplus_location"));
		assert.equal(structure.columns.user.npmplus_token_valid_after.defaultValue, "<migration time>");
		assert.ok(structure.indexes.includes("auth_user_id_type_index"));
		assert.ok(structure.migrations.includes("20261204114207_revoked_sessions.js"));
	} finally {
		await db.cleanup();
	}
});
