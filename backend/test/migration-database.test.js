import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, open, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, it, mock } from "node:test";
import Database from "better-sqlite3";

// the conversion seals the DNS credentials with the instance key, which is made below this root
const root = await mkdtemp(path.join(os.tmpdir(), "migration-database-"));
process.env.NPMPRO_TEST_ROOT = root;
const { checkDatabase, convertDatabase, describeFailure, openStaged, readDropped, serverRefusals } = await import(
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
const REFUSED = { name: "MigrationError", code: /^database-(?:unexpected|damaged)$/u };
const SCHEMA = /^sqlite_schema$/u;
const THIS_FILE = /migration-database\.test\.js/u;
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

// the schema as a hostile author can store it: its rows say something else than what SQLite makes of them
const forged = (statement, ...updates) =>
	unsafe((db) => {
		db.exec(statement);
		db.pragma("writable_schema = ON");
		for (const update of updates) {
			if (db.prepare(update).run().changes === 0) throw new Error(`nothing changed: ${update}`);
		}
	});
const typed = (type, name) => `update sqlite_master set type = ${type} where name = '${name}'`;
const renamed = (from, to) =>
	`update sqlite_master set name = replace(name, '${from}', '${to}'), tbl_name = replace(tbl_name, '${from}', '${to}'), sql = replace(sql, '${from}', '${to}') where tbl_name = '${from}'`;

it("takes tables and indexes only, whatever the schema calls the rest", async () => {
	const trigger = "create trigger tt after update on user begin select 1; end";
	const indexed =
		"create table evilzz (a); insert into evilzz values (1), (2), (3); create index ix on evilzz (hex(a))";
	const cases = {
		...Object.fromEntries(
			["'TRIGGER'", "'Trigger'", "'trigger '", "'table'", "'index'", "'x'", "null", "cast('table' as blob)"].map(
				(type) => [`trigger typed ${type}`, forged(trigger, typed(type, "tt"))],
			),
		),
		"trigger named and typed as a table": forged(
			"create trigger user after update on user begin select 1; end",
			"update sqlite_master set type = 'table' where type = 'trigger'",
		),
		...Object.fromEntries(
			["'VIEW'", "'View'", "'table'"].map((type) => [
				`view typed ${type}`,
				forged("create view vv as select 1 a", typed(type, "vv")),
			]),
		),
		"virtual table typed TABLE": forged("create virtual table vv using fts5(x)", typed("'TABLE'", "vv")),
		"table typed Table": forged(indexed, typed("'Table'", "evilzz")),
		"index typed INDEX": forged(indexed, typed("'INDEX'", "ix")),
		"index of a table with another name": forged(
			indexed,
			"update sqlite_master set name = 'harmless', tbl_name = 'harmless' where name = 'evilzz'",
		),
		"table named sqlite_": forged(indexed, renamed("evilzz", "sqlite_evilzz")),
		"table named SQLITE_": forged(indexed, renamed("evilzz", "SQLITE_evilzz")),
		"table named sqlite_stat1x": forged("create table evilzz (a)", renamed("evilzz", "sqlite_stat1x")),
		"table named sqlite_autoindex_": forged("create table evilzz (a)", renamed("evilzz", "sqlite_autoindex_x")),
		"generated column in a table named sqlite_": forged(
			"create table evilzz (a, b generated always as (hex(a)) stored)",
			renamed("evilzz", "sqlite_evilzz"),
		),
		"index on an internal table": forged(
			"analyze; create table evilzz (tbl, idx, stat); create index ix on evilzz (hex(tbl))",
			"update sqlite_master set tbl_name = 'sqlite_stat1', sql = replace(sql, 'evilzz', 'sqlite_stat1') where name = 'ix'",
		),
		"quoted names": sql(`create table "ev'il""zz" (a default (1 + 1))`),
		"text after the end SQLite reads": forged(
			"create table evilzz (a)",
			"update sqlite_master set sql = sql || char(0) || '[[[[' where name = 'evilzz'",
		),
	};
	const accepted = [];
	for (const [name, change] of Object.entries(cases)) {
		await withFile(change, async (file) => {
			// SQLite itself calls some of them damaged
			await assert.rejects(checkDatabase(file), REFUSED, name).catch(() => accepted.push(name));
		});
	}
	assert.deepEqual(accepted, []);
});

it("a table cannot take the place of what the check asks", async () => {
	for (const name of ["pragma_table_list", "PRAGMA_table_xinfo", "pragma_index_list"]) {
		const statement = `create table ${name} (schema, type, name); insert into ${name} select 'main', 'table', name from sqlite_master where type = 'table'; create table evilzz (a, b generated always as (hex(a)))`;
		await withFile(sql(statement), (file) =>
			assert.rejects(checkDatabase(file), code("database-unexpected", new RegExp(name, "u")), name),
		);
	}
});

it("takes the tables SQLite itself keeps", async () => {
	await withFile(sql("analyze"), async (file) => {
		await checkDatabase(file);
		const db = new Database(file, { readonly: true });
		const names = db.prepare("select name from sqlite_master where name like 'sqlite%'").pluck().all();
		db.close();
		for (const name of ["sqlite_sequence", "sqlite_stat1"]) assert.ok(names.includes(name), name);
	});
});

it("refuses a schema too large to look at", async () => {
	const comment = "/* a */".repeat(700_000);
	await withFile(sql(`create table zz (a ${comment})`), (file) =>
		assert.rejects(checkDatabase(file), code("too-large", SCHEMA)),
	);
	const many = Array.from({ length: 5001 }, (_, n) => `create table zz${n} (a);`).join("");
	await withFile(sql(`begin; ${many} commit`), (file) =>
		assert.rejects(checkDatabase(file), code("too-large", SCHEMA)),
	);
});

it("looks at the schema first, with nothing of it trusted", async () => {
	// the integrity check would find that the index does not hold what its expression says
	const change = forged(
		"create index i on proxy_host (length(domain_names))",
		"update sqlite_master set sql = replace(sql, 'length(domain_names)', 'length(domain_names) + 1') where name = 'i'",
	);
	await withFile(change, (file) => assert.rejects(checkDatabase(file), code("database-unexpected", INDEX_I)));
	await withFile(sql(""), async (file) => {
		const asked = [];
		const { pragma } = Database.prototype;
		const spy = mock.method(Database.prototype, "pragma", function record(text, ...rest) {
			asked.push(text);
			return pragma.call(this, text, ...rest);
		});
		try {
			await checkDatabase(file);
		} finally {
			spy.mock.restore();
		}
		assert.deepEqual(asked.slice(0, 2), ["trusted_schema = OFF", "ignore_check_constraints = ON"]);
	});
});

it("a full disk during the check or the conversion is named as one", async () => {
	await withFile(sql(""), async (file, { dir }) => {
		await staged(file, async (knex) => {
			const [{ page_count: pages }] = await knex.raw("pragma page_count");
			await knex.raw(`pragma max_page_count = ${pages}`);
			await assert.rejects(convertDatabase(knex, { root: dir, log: QUIET }), code("no-space"));
		});
	});
});

it("logs the place of an error, not the lines of its message", () => {
	const error = new SyntaxError("Unexpected token\n    at SUPERSECRET\n    at x (SUPERSECRET:1:1)");
	const told = describeFailure(error);
	assert.doesNotMatch(told, SECRET);
	assert.match(told, THIS_FILE);
	// knex puts the statement in front of the message, the stack keeps the first one
	error.message = `insert - ${error.message}`;
	assert.doesNotMatch(describeFailure(error), SECRET);
});

const hostNote = async (options) => {
	const old = await oldInstall(options);
	try {
		await checkDatabase(old.database);
		return await staged(old.database, (knex) => convertDatabase(knex, { root: old.dir, log: QUIET }));
	} finally {
		await old.cleanup();
	}
};

it("names the hosts the conversion switches off, of every type", async () => {
	const alter = async (knex) => {
		// 0 is the dummy certificate of that image, null is none
		for (const table of ["redirection_host", "dead_host", "stream"])
			await knex(table).update({ certificate_id: 0 });
		await knex("proxy_host").whereIn("id", [2, 3]).update({ certificate_id: 0 });
		await knex("stream").update({ incoming_port: "5000" });
		// off before: nothing changes for it
		await knex("proxy_host").where("id", 3).update({ enabled: 0 });
	};
	assert.deepEqual(await hostNote({ kind: "plus-develop", alter }), [
		{
			code: "switched-off",
			names: ["two.develop.test", "redirect.develop.test", "dead.develop.test", "stream 5000"],
		},
	]);
	assert.deepEqual(await hostNote({ kind: "plus-develop" }), []);
	for (const kind of ["npm-2.9.0", "npm-2.17.1", "plus"]) assert.deepEqual(await hostNote({ kind }), [], kind);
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

// NPMpro has no filter for common exploits: only a host that had it on loses something
it("names the hosts that had Block Common Exploits on, not those that had it off", async () => {
	for (const [value, expected] of [
		[1, ["app.example.com"]],
		[0, undefined],
	]) {
		await withFile(sql(`update proxy_host set block_exploits = ${value}`), async (file) => {
			await checkDatabase(file);
			await staged(file, async (knex) => {
				const note = (await readDropped(knex, "npm")).find((entry) => entry.code === "block-exploits");
				assert.deepEqual(note?.names, expected);
			});
		});
	}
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
