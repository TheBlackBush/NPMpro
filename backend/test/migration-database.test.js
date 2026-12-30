import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, open, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, it, mock } from "node:test";
import Database from "better-sqlite3";

// the conversion seals the DNS credentials with the instance key, which is made below this root
const root = await mkdtemp(path.join(os.tmpdir(), "migration-database-"));
process.env.NPMPRO_TEST_ROOT = root;
const { checkDatabase, convertDatabase, openStaged, readDropped, serverRefusals } = await import(
	"../lib/migration/database.js"
);
const { buildStage } = await import("../lib/migration/stage.js");
const { defaultSecretBox } = await import("../lib/secret-box.js");
const { oldInstall } = await import("./support/old-install.js");

const QUIET = { info: () => {}, warn: () => {}, error: () => {} };
const TRIGGER = /trigger t/u;
const VIEW = /view v/u;
const VIRTUAL = /table f/u;
const GENERATED = /column user\.g/u;
const PROXY_HOST = /proxy_host/u;
const USER_NAME = /user\.name/u;
const FUTURE = /future/u;
const ID_COLUMN = /`id` integer not null primary key autoincrement/iu;
const CREATE_TABLE = /create table [`"]?\w+[`"]?/iu;
const CHECK_ZZ = /check zz/u;
const DEFAULT_ZZ = /default zz\.a/u;
const INDEX_I = /index i/u;
const SECRET = /SUPERSE/u;
const FAILED = /The migration 2\d+_\w+\.js of the old database failed/u;
const NAMED_ERROR = /could not be converted: SyntaxError/u;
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

const unsafe = (change) => (file) => {
	const db = new Database(file);
	db.unsafeMode(true);
	change(db);
	db.close();
};
const withFile = async (change, check, options) => {
	const old = await oldInstall(options);
	try {
		change(old.database);
		await check(old.database, old);
	} finally {
		await old.cleanup();
	}
};
const staged = async (file, run) => {
	const knex = await openStaged(file);
	try {
		return await run(knex);
	} finally {
		await knex.destroy();
	}
};
const sql = (statement) => unsafe((db) => db.exec(statement));
// the column the file's author declares as text, its rows as they were
const textIds = (table, id, value) =>
	unsafe((db) => {
		const { sql: created } = db.prepare("select sql from sqlite_master where name = ?").get(table);
		db.pragma("foreign_keys = off");
		db.exec(
			created.replace(ID_COLUMN, "`id` text not null primary key").replace(CREATE_TABLE, "create table tmpx"),
		);
		db.exec(`insert into tmpx select * from ${table}; drop table ${table}; alter table tmpx rename to ${table}`);
		db.prepare(`update ${table} set id = ? where id = ?`).run(value, String(id));
	});

it("refuses an id that is no positive number, before it can become a path", async () => {
	for (const [table, value] of [
		["certificate", "x/../.."],
		["user", "1a"],
	]) {
		await withFile(textIds(table, 1, value), (file) =>
			assert.rejects(checkDatabase(file), code("database-unexpected", new RegExp(`${table}\\.id`, "u"))),
		);
	}
	await withFile(sql("update proxy_host set id = -1"), (file) =>
		assert.rejects(checkDatabase(file), code("database-unexpected")),
	);
});

it("never builds a path from such an id, also for a database that was not checked", async () => {
	const victim = await mkdtemp(path.join(root, "victim-"));
	await writeFile(path.join(victim, "fullchain.pem"), "-----BEGIN CERTIFICATE-----\na\n-----END CERTIFICATE-----\n");
	const up = `x${"/..".repeat(30)}${victim}`;
	await withFile(textIds("certificate", 2, up), async (file, { dir }) => {
		await staged(file, async (knex) => {
			await convertDatabase(knex, { root: dir, log: QUIET });
			const stageDir = path.join(dir, "stage");
			const sourceDir = path.join(dir, "source");
			await mkdir(sourceDir);
			const meta = { npmproVersion: "0", dbVersion: null, dbMigrations: [], createdBy: null, createdAt: "" };
			await assert.rejects(
				buildStage({ knex, box: defaultSecretBox, sourceDir, instanceDir: sourceDir, stageDir, meta }),
				code("database-unexpected"),
			);
		});
		assert.deepEqual(await readdir(victim), ["fullchain.pem"]);
	});
});

it("asks SQLite what a table is, not its text", async () => {
	const hidden = unsafe((db) => {
		db.exec("create virtual table f using rtree(id, a, b)");
		db.pragma("writable_schema = ON");
		db.prepare(
			"update sqlite_master set sql = replace(sql, 'CREATE VIRTUAL', 'CREATE/**/VIRTUAL') where name = 'f'",
		).run();
	});
	await withFile(hidden, (file) => assert.rejects(checkDatabase(file), code("database-unexpected", VIRTUAL)));
});

it("refuses every expression of the file before anything of it runs", async () => {
	for (const [statement, name] of [
		["create table zz (a, check (a > 0))", CHECK_ZZ],
		["create table zz (a integer /* x */ CHECK/**/(a > 0))", CHECK_ZZ],
		["create table zz (a default (1 + 1))", DEFAULT_ZZ],
		["create table zz (a default (upper('x')))", DEFAULT_ZZ],
		["create index i on proxy_host (length(domain_names))", INDEX_I],
		["create index i on proxy_host (id) where id > 0", INDEX_I],
		// biome-ignore-start lint/security/noSecrets: SQL statements
		// it fails when it is evaluated, which must not happen; the trigger is what the file is refused for
		[
			"create table zz (a, check (abs(-9223372036854775808) > a)); pragma ignore_check_constraints = on; insert into zz values (1); create trigger t after update on user begin select 1; end",
			TRIGGER,
		],
		// biome-ignore-end lint/security/noSecrets: SQL statements
	]) {
		await withFile(sql(statement), (file) =>
			assert.rejects(checkDatabase(file), code("database-unexpected", name), statement),
		);
	}
	// the word alone is nothing
	const words = `create table zz ("check" text default 'check (1)', [a check] integer default -1, c default current_timestamp) -- check (x)`;
	await withFile(sql(words), (file) => checkDatabase(file));
});

it("the staged connection trusts nothing of the schema", async () => {
	await withFile(sql(""), (file) =>
		staged(file, async (knex) => {
			assert.equal((await knex.raw("pragma trusted_schema"))[0].trusted_schema, 0);
			assert.equal((await knex.raw("pragma ignore_check_constraints"))[0].ignore_check_constraints, 1);
		}),
	);
});

it("keeps stored values out of the log and the error of a failed conversion", async () => {
	const lines = [];
	const collect = (...parts) => void lines.push(parts.join(" "));
	for (const method of ["log", "warn", "error"]) mock.method(console, method, collect);
	const log = { info: collect, warn: collect, error: collect };
	const told = (error) => [error.message, error.details, String(error.cause?.message ?? ""), ...lines].join("\n");
	const failed = async (file, dir) => {
		let failure;
		await staged(file, (knex) =>
			convertDatabase(knex, { root: dir, log }).catch((error) => {
				failure = error;
			}),
		);
		return failure;
	};
	await withFile(sql("update certificate set meta = 'SUPERSECRET' where id = 1"), async (file, { dir }) => {
		const error = await failed(file, dir);
		assert.equal(error.code, "conversion-failed");
		assert.doesNotMatch(told(error), SECRET);
		assert.match(lines.join("\n"), FAILED);
		assert.match(lines.join("\n"), NAMED_ERROR);
	});
	await withFile(
		sql("update proxy_host set npmplus_auth_request = 'SUPERSECRET'"),
		async (file, { dir }) => {
			const error = await failed(file, dir);
			assert.equal(error.code, "unknown-auth-request");
			assert.equal(error.details, "proxy host 1");
			assert.doesNotMatch(told(error), SECRET);
		},
		{ kind: "plus" },
	);
	mock.restoreAll();
});

it("refuses a journal that names another journal, and maps what the dropped switches cannot read", async () => {
	await withFile(sql(""), async (file) => {
		const magic = Buffer.from([0xd9, 0xd5, 0x05, 0xf9, 0x20, 0xa1, 0x63, 0xd7]);
		await writeFile(`${file}-journal`, Buffer.concat([Buffer.from("/etc/passwd-mj00000000"), magic]));
		await assert.rejects(checkDatabase(file), code("database-journal"));
	});
	await withFile(sql("alter table proxy_host drop column is_deleted"), async (file) => {
		await checkDatabase(file);
		await staged(file, (knex) => assert.rejects(readDropped(knex, "npm"), code("database-unknown", PROXY_HOST)));
	});
});

it("takes all four kinds, and the changes that are still in the log next to the database", async () => {
	for (const kind of ["npm-2.9.0", "npm-2.17.1", "plus", "plus-develop"]) {
		await withFile(
			sql(""),
			async (file, { dir }) => {
				await checkDatabase(file);
				await staged(file, async (knex) => {
					const dropped = await readDropped(knex, kind.startsWith("plus") ? "plus" : "npm");
					assert.equal(dropped.length > 0, kind.startsWith("npm"), kind);
					await convertDatabase(knex, { root: dir, log: QUIET });
					assert.ok(await knex("proxy_host").first(), kind);
				});
			},
			{ kind },
		);
	}
	await withFile(sql(""), async (file, { dir }) => {
		const db = new Database(file);
		db.pragma("journal_mode = WAL");
		db.pragma("wal_autocheckpoint = 0");
		db.exec("update user set name = 'only in the log' where id = 1");
		const copy = path.join(dir, "copy.sqlite");
		for (const suffix of ["", "-wal"]) await copyFile(`${file}${suffix}`, `${copy}${suffix}`);
		db.close();
		await checkDatabase(copy);
		await staged(copy, async (knex) => {
			assert.equal((await knex("user").where("id", 1).first()).name, "only in the log");
		});
	});
});
