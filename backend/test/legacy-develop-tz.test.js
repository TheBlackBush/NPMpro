import "./support/secret-key-env.js";
import assert from "node:assert/strict";
import { it } from "node:test";
import { convertDevelopDatabase } from "../lib/database/legacy-develop.js";
import { developSqlite, FIXTURE } from "./support/legacy-develop.js";

process.env.TZ = "Europe/Berlin";

it("SQLite follows the process zone (the precondition of the date tests)", async () => {
	const db = await developSqlite({ rows: false });
	try {
		const [row] = await db.knex.raw("select datetime('2026-07-01 10:00:00', 'localtime') as local");
		assert.equal(row.local, "2026-07-01 12:00:00");
	} finally {
		await db.cleanup();
	}
});

it("with TZ=Europe/Berlin the develop dates are UTC, and the conversion gives the local times back", async () => {
	const db = await developSqlite();
	try {
		const before = await db.knex("proxy_host").where("id", FIXTURE.hosts.buttons).first();
		assert.equal(before.created_on, "2026-07-01 08:00:00");
		const certificate = await db.knex("certificate").where("id", FIXTURE.certificates.dns).first();
		assert.equal(certificate.expires_on, "2026-01-15 09:00:00");
		await convertDevelopDatabase(db.knex, { log: { info() {}, warn() {} } });
		const after = await db.knex("proxy_host").where("id", FIXTURE.hosts.buttons).first();
		assert.equal(after.created_on, FIXTURE.localTimes.summer);
		const expires = (await db.knex("certificate").where("id", FIXTURE.certificates.dns).first()).expires_on;
		assert.equal(expires, FIXTURE.localTimes.winter);
	} finally {
		await db.cleanup();
	}
});
