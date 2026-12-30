import assert from "node:assert/strict";
import { mkdtemp, open, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";
import Database from "better-sqlite3";

// the conversion seals the DNS credentials with the instance key, which is made below this root
const root = await mkdtemp(path.join(os.tmpdir(), "migration-database-"));
process.env.NPMPRO_TEST_ROOT = root;
const { checkDatabase, convertDatabase, openStaged, serverRefusals } = await import("../lib/migration/database.js");
const { oldInstall } = await import("./support/old-install.js");

const TRIGGER = /trigger t/u;
const VIEW = /view v/u;
const VIRTUAL = /table f/u;
const GENERATED = /column user\.g/u;
const PROXY_HOST = /proxy_host/u;
const USER_NAME = /user\.name/u;
const FUTURE = /future/u;
after(() => rm(root, { recursive: true, force: true }));

const NOTHING = /(?:)/u;
const code =
	(wanted, details = NOTHING) =>
	(error) =>
		error.code === wanted && details.test(error.details ?? "");
const withDatabase = async (change, check) => {
	const old = await oldInstall();
	try {
		const db = new Database(old.database);
		for (const sql of [change].flat()) if (sql) db.exec(sql);
		db.close();
		await check(old.database, old);
	} finally {
		await old.cleanup();
	}
};

it("refuses a database that brings SQL of its own", async () => {
	for (const [sql, name] of [
		["create trigger t after update on user begin delete from proxy_host; end", TRIGGER],
		["create view v as select * from auth", VIEW],
		["create virtual table f using fts5(x)", VIRTUAL],
		["alter table user add column g text generated always as (upper(email)) virtual", GENERATED],
	]) {
		await withDatabase(sql, (file) => assert.rejects(checkDatabase(file), code("database-unexpected", name)));
	}
});

it("refuses what is no intact database of the two projects", async () => {
	await withDatabase("drop table proxy_host", (file) =>
		assert.rejects(checkDatabase(file), code("database-unknown", PROXY_HOST)),
	);
	await withDatabase("", async (file) => {
		const { size } = await stat(file);
		const handle = await open(file, "r+");
		await handle.write(Buffer.alloc(4096, 0xff), 0, 4096, Math.floor(size / 8192) * 4096);
		await handle.close();
		await assert.rejects(checkDatabase(file), code("database-damaged"));
		await writeFile(file, "no database");
		await assert.rejects(checkDatabase(file), code("database-damaged"));
	});
	await withDatabase("update user set name = hex(zeroblob(3000000))", (file) =>
		assert.rejects(checkDatabase(file), code("too-large", USER_NAME)),
	);
});

it("refuses a migration and a forward authentication value it does not know", async () => {
	await withDatabase(
		"insert into migrations (name, batch) values ('20990101000000_future.js', 9)",
		async (file, { dir }) => {
			await checkDatabase(file);
			const knex = await openStaged(file);
			try {
				await assert.rejects(
					convertDatabase(knex, { root: dir, log: console }),
					code("newer-database", FUTURE),
				);
			} finally {
				await knex.destroy();
			}
		},
	);
});

it("leaves the old audit log behind and names the values a server refuses", async () => {
	await withDatabase(
		[
			// biome-ignore lint/security/noSecrets: an SQL statement
			"update proxy_host set advanced_config = hex(zeroblob(40000))",
			`update user set name = '${"n".repeat(300)}' where id = 2`,
		],
		async (file, { dir }) => {
			await checkDatabase(file);
			const knex = await openStaged(file);
			try {
				await convertDatabase(knex, { root: dir, log: { info: () => {}, warn: () => {}, error: () => {} } });
				assert.equal(await knex("audit_log").first(), undefined);
				assert.deepEqual((await serverRefusals(knex)).sort(), ["proxy_host.advanced_config", "user.name"]);
			} finally {
				await knex.destroy();
			}
		},
	);
});
