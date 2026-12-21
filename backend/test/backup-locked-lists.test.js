import assert from "node:assert/strict";
import { it } from "node:test";
import { lockedAccessLists } from "../lib/backup/locked-lists.js";
import { migratedSqlite } from "./support/database.js";

const NOW = "2026-12-18 10:00:00";

it("names a list with a user without a password and skips an id the merge could not map", async () => {
	const db = await migratedSqlite();
	try {
		const { knex } = db;
		const stamps = { created_on: NOW, modified_on: NOW, meta: "{}" };
		await knex("access_list").insert({ ...stamps, owner_user_id: 1, name: "locked" });
		await knex("access_list_auth").insert({ ...stamps, access_list_id: 1, username: "bob", password: "" });
		assert.deepEqual(await lockedAccessLists(knex, [1, undefined]), [{ id: 1, name: "locked", users: ["bob"] }]);
		assert.deepEqual(await lockedAccessLists(knex, [undefined]), []);
	} finally {
		await db.cleanup();
	}
});
