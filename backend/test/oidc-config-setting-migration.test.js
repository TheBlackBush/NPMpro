import assert from "node:assert/strict";
import { it } from "node:test";
import { up } from "../migrations/20261218140000_drop_oidc_config_setting.js";
import { migratedSqlite } from "./support/database.js";

const MIGRATION = "20261218140000_drop_oidc_config_setting.js";

const addSetting = (knex, id) => knex("setting").insert({ id, name: id, description: "", value: "x", meta: "{}" });

it(`${MIGRATION} deletes the old oidc-config row and keeps every other setting`, async () => {
	const db = await migratedSqlite();
	try {
		await addSetting(db.knex, "oidc-config");
		await addSetting(db.knex, "oidc");
		await up(db.knex);
		const ids = (await db.knex("setting").select("id")).map((row) => row.id);
		assert.equal(ids.includes("oidc-config"), false);
		assert.equal(ids.includes("oidc"), true);
		// a rerun on a database without the row changes nothing
		await up(db.knex);
		assert.equal((await db.knex("setting").select("id")).length, ids.length);
	} finally {
		await db.cleanup();
	}
});
