import assert from "node:assert/strict";
import { it } from "node:test";
import { down, up } from "../migrations/20261203120000_rate_limit.js";
import { migratedSqlite } from "./support/database.js";

const NOW = "2026-12-03 10:00:00";
const DOWN = /can't migrate down/u;
const RATE_DEFAULTS = {
	npmpro_rate_limit_rate: 10,
	npmpro_rate_limit_unit: "s",
	npmpro_rate_limit_burst: 20,
	npmpro_rate_limit_excess: "nodelay",
	npmpro_rate_limit_delay: 0,
};
const HOST_DEFAULTS = {
	npmpro_rate_limit_enabled: 0,
	...RATE_DEFAULTS,
	npmpro_rate_limit_status: 429,
	npmpro_rate_limit_dry_run: 0,
	npmpro_rate_limit_exclude: "[]",
	npmpro_rate_limit_private: 0,
};
const LOCATION_DEFAULTS = { npmpro_rate_limit_mode: "host", ...RATE_DEFAULTS };
const BASE = { created_on: NOW, modified_on: NOW, owner_user_id: 1, meta: "{}" };
const HOSTS = {
	proxy_host: { ...BASE, domain_names: '["a.example"]', forward_host: "h", forward_port: 80 },
	redirection_host: { ...BASE, domain_names: '["b.example"]', forward_domain_name: "c.example" },
	dead_host: { ...BASE, domain_names: '["d.example"]' },
};

const pick = (row, keys) => Object.fromEntries(keys.map((key) => [key, row[key]]));

// 20261203120000_rate_limit on SQLite: the columns and their defaults on a fresh row of each table and a rerun that
// changes nothing; the backfill of existing rows is proven by test/rate-limit-servers.test.js (Postgres
// and MySQL, rows inserted before the migration runs)
it("adds the rate limit columns with their defaults, and survives a rerun", async () => {
	const db = await migratedSqlite();
	try {
		const { knex } = db;
		for (const [table, values] of Object.entries(HOSTS)) {
			await knex(table).insert(values);
			const row = await knex(table).first();
			assert.deepEqual(pick(row, Object.keys(HOST_DEFAULTS)), HOST_DEFAULTS, table);
		}
		await knex("npmpro_location").insert({ proxy_host_id: 1, path: "/api" });
		const location = await knex("npmpro_location").first();
		assert.deepEqual(pick(location, Object.keys(LOCATION_DEFAULTS)), LOCATION_DEFAULTS);

		await up(knex);
		const columns = await knex.raw("pragma table_info(proxy_host)");
		assert.equal(columns.filter((c) => c.name === "npmpro_rate_limit_rate").length, 1);
		assert.deepEqual(pick(await knex("dead_host").first(), Object.keys(HOST_DEFAULTS)), HOST_DEFAULTS);
	} finally {
		await db.cleanup();
	}
});

it("keeps down from running", () => {
	assert.throws(() => down(), DOWN);
});
