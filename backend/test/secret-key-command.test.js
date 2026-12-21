import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createBackupStore } from "../lib/backup/store.js";
import { connectionFileOf, sealWith } from "../lib/database/connection-file.js";
import { createInstanceKey, keyIdOf } from "../lib/instance-key.js";
import { checkInstanceKey } from "../lib/instance-key-check.js";
import { createLiveScrub, setInstanceKeySource } from "../lib/logs/value-scrub.js";
import { createSecretBox } from "../lib/secret-box.js";
import { createDinitService, RotateCrash, runSecretKey } from "../lib/secret-key/command.js";
import { listSealed, openWith, sampleSealed } from "../lib/secret-key/sealed-values.js";
import { migratedSqlite } from "./support/database.js";
import { seedSealed } from "./support/sealed-seed.js";

const RE_KEY_SOURCE_KEY_FILE_SECRET_KEY = /Key source: key file .*secret\.key/u;
const RE_CHECK_VALUE_OPENS = /Check value: opens/u;
const RE_NPMPRO_WEBHOOK_URL_1_SAVED_1_OPEN = /npmpro_webhook\.url: 1 saved, 1 open/u;
const RE_AUTH_SECRET_2_SAVED_2_OPEN = /auth\.secret: 2 saved, 2 open/u;
const RE_DATABASE_JSON_OPENS = /database\.json: opens/u;
const RE_RETIRED_KEYS_NONE = /Retired keys: none/u;
const RE_INSTANCE_BACKUPS_1_CURRENT_0_RETIRED_1_U = /Instance backups: 1 current, 0 retired, 1 unknown/u;
const RE_NPMPRO_WEBHOOK_SECRET_1_SAVED_0_OPEN = /npmpro_webhook\.secret: 1 saved, 0 open/u;
const RE_DATABASE_JSON_NONE = /database\.json: none/u;
const RE_INSTANCE_BACKUPS_NOT_LISTED = /Instance backups: not listed/u;
const RE_KEY_SOURCE_SECRET_KEYN = /Key source: SECRET_KEY\n/u;
const RE_NPMPRO_WEBHOOK_SECRET = /npmpro_webhook\.secret/u;
const RE_FORGET = /forget/u;
const RE_INTERRUPTED = /interrupted/u;
const RE_STOP_THE_BACKEND_FIRST = /stop the backend first/u;
const RE_PASSWORD = /"password": "[^"]+"/u;
const RE_DATABASE_JSON = /database\.json/u;
const RE_THE_ANSWER_WAS_LOST = /the answer was lost/u;
const RE_SET_THE_SECRET_KEY_VARIABLE_OR_ITS_FILE_ =
	/Set the SECRET_KEY variable \(or its file\) to the new key and recreate the container/u;
const RE_OLD_NPMPRO = /old\.npmpro/u;
const RE_YES = /--yes/u;
const RE_SAME = /same/u;
const RE_EXACTLY_32_BYTES = /exactly 32 bytes/u;
const RE_TYPE_FORGET_TO_CLEAR_3_VALUES = /Type forget to clear 3 values/u;
const RE_NPMPRO_WEBHOOK_SECRET_1 = /npmpro_webhook\.secret: 1/u;
const RE_SETTING_EMAIL_PASSWORD_1 = /setting:email\.password: 1/u;
const RE_AUTH_SECRET_1_USERS_D = /auth\.secret: 1 \(users: \d+\)/u;
const RE_NOTHING_TO_CLEAR = /Nothing to clear/u;
const RE_DB = /DB_/u;
const RE_NO_INSTANCE_KEY = /no instance key/iu;
const RE_USAGE = /usage/iu;
const RE_DATABASE_LINE = /Database: .+/u;
const RE_PARTLY_SET = /DB_POSTGRES_\* variables are only partly set/u;
const CHECK = { npmpro: "key-check" };
const RE_RENAME_FAILED = /rename failed/u;
const RE_DINIT_SAID_NO = /dinit said no/u;
const RE_COMMITTED_FINISHED = /committed and was finished/u;
const RE_START_IT = /start it with dinitctl start backend/u;
const RE_HIDDEN = /\[hidden\]/u;
const RE_CHECK_VALUE_NOT_OPEN =
	/The current key does not open the check value: run forget first, or put back the right key/u;
const RE_NOTHING_SAVED_NEEDS_IT = /is missing\. No saved secret needs it/u;
const RE_MADE_NEW_KEY =
	/Nothing to clear: no saved secret exists\. Made a new key file .*secret\.key and the check file, so the next start passes/u;
const FINISHED_ENV =
	"The instance key (SECRET_KEY) cannot open the saved secrets: a key rotation finished. Set the SECRET_KEY variable to the new key and recreate the container";
const walker = { sampleSealed, openWith };
const boxOf = (key) => createSecretBox({ forEncrypt: () => key, current: () => key });
const forms = (key) => [key.toString("base64"), key.toString("hex"), key.toString("latin1")];

const sink = () => {
	let text = "";
	return {
		write: (chunk) => {
			text += chunk;
			return true;
		},
		get text() {
			return text;
		},
	};
};

const opensAll = async (knex, key) =>
	(await listSealed(knex)).every(({ entry, value }) => {
		try {
			openWith(key, value);
			return value.startsWith("v1:") || entry.store === "auth";
		} catch {
			return false;
		}
	});

describe("secret-key.js", () => {
	let dir;
	let dataDir;
	let backupDir;
	let db;
	let key;
	let log;
	let service;
	let instanceKey;

	const file = (name) => path.join(dataDir, name);
	const mode = (target) => fs.statSync(target).mode % 0o1000;
	const makeLog = () => {
		const lines = [];
		return { lines, info: (m) => lines.push(m), warn: (m) => lines.push(m), error: (m) => lines.push(m) };
	};
	const makeService = () => {
		const calls = [];
		return { calls, stop: () => calls.push("stop"), start: () => calls.push("start") };
	};

	// a started instance: a key (file or SECRET_KEY), every registry sealed value sealed with it, the check file written
	const setup = async ({ envKey = false, keys = {}, withDatabaseFile = false, seed = true } = {}) => {
		key = randomBytes(32);
		const env = envKey ? { SECRET_KEY: key.toString("base64") } : {};
		if (!envKey) fs.writeFileSync(file("secret.key"), key, { mode: 0o600 });
		instanceKey = createInstanceKey({ env, dataDir, fs, log });
		instanceKey.resolve();
		db = await migratedSqlite();
		if (seed) await seedSealed(db.knex, { default: key, ...keys });
		if (withDatabaseFile) {
			const content = connectionFileOf(
				{
					engine: "postgres",
					host: "db",
					port: 5432,
					user: "u",
					name: "n",
					password: "dbpass",
					ssl: { enabled: false },
				},
				{ seal: sealWith(boxOf(key)) },
			);
			fs.writeFileSync(file("database.json"), `${JSON.stringify(content, null, 2)}\n`, { mode: 0o600 });
		}
		await checkInstanceKey({ knex: db.knex, instanceKey, walker, fs, log });
		return env;
	};

	const run = async (
		action,
		{
			args = [],
			input = "",
			env = {},
			backups,
			knex,
			ik,
			fsx = fs,
			database,
			at = "2026-12-06T10:11:12.345Z",
		} = {},
	) => {
		const stdout = sink();
		const stderr = sink();
		const code = await runSecretKey({
			action,
			args,
			stdin: Readable.from(input === "" ? [] : [input]),
			stdout,
			stderr,
			knex: knex ?? db.knex,
			instanceKey: ik ?? instanceKey,
			service,
			fs: fsx,
			database,
			now: () => new Date(at),
			backups,
			backupDir,
			env,
		});
		return { code, out: stdout.text, err: stderr.text };
	};

	// the start after the command: a fresh key module on the same folder, then the start check
	const restart = async (env = {}) => {
		const next = createInstanceKey({ env, dataDir, fs, log });
		next.resolve();
		await checkInstanceKey({ knex: db.knex, instanceKey: next, walker, fs, log });
		return next;
	};

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "secret-key-command-"));
		dataDir = path.join(dir, "data", "npmpro");
		backupDir = path.join(dir, "data", "backups", "database");
		fs.mkdirSync(dataDir, { recursive: true });
		log = makeLog();
		service = makeService();
	});
	afterEach(async () => {
		setInstanceKeySource(null);
		await db?.cleanup();
		db = null;
		fs.rmSync(dir, { recursive: true, force: true });
	});

	describe("status", () => {
		it("shows the source, the check, the counts and the states, and no key in any encoding", async () => {
			await setup({ withDatabaseFile: true });
			const backups = {
				list: async () => [
					{ name: "a.npmpro", instance_key: true, key: "current" },
					{ name: "b.npmpro", instance_key: true, key: "unknown" },
					{ name: "c.npmpro", instance_key: false, key: null },
				],
			};
			const { code, out, err } = await run("status", { backups });
			assert.equal(code, 0);
			assert.match(out, RE_KEY_SOURCE_KEY_FILE_SECRET_KEY);
			assert.match(out, RE_CHECK_VALUE_OPENS);
			assert.match(out, RE_NPMPRO_WEBHOOK_URL_1_SAVED_1_OPEN);
			assert.match(out, RE_AUTH_SECRET_2_SAVED_2_OPEN);
			assert.match(out, RE_DATABASE_JSON_OPENS);
			assert.match(out, RE_RETIRED_KEYS_NONE);
			assert.match(out, RE_INSTANCE_BACKUPS_1_CURRENT_0_RETIRED_1_U);
			for (const form of forms(key)) {
				assert.ok(!out.includes(form) && !err.includes(form));
			}
			assert.deepEqual(service.calls, []);
		});

		it("counts what the key cannot open and says no database.json when there is none", async () => {
			await setup({ keys: { "webhook.secret": randomBytes(32) } });
			const { out } = await run("status");
			assert.match(out, RE_NPMPRO_WEBHOOK_SECRET_1_SAVED_0_OPEN);
			assert.match(out, RE_DATABASE_JSON_NONE);
			assert.match(out, RE_INSTANCE_BACKUPS_NOT_LISTED);
		});

		it("names a SECRET_KEY source", async () => {
			const env = await setup({ envKey: true });
			const { out } = await run("status", { env });
			assert.match(out, RE_KEY_SOURCE_SECRET_KEYN);
			assert.ok(!forms(key).some((form) => out.includes(form)));
		});

		it("lists the retired keys by id and stamp", async () => {
			await setup();
			const old = randomBytes(32);
			fs.mkdirSync(file("retired-keys"));
			fs.writeFileSync(file("retired-keys/2026-01-01T00-00-00-000Z.key"), old);
			const { out } = await run("status");
			assert.ok(out.includes(`${keyIdOf(old)} (2026-01-01T00-00-00-000Z)`));
			assert.ok(!forms(old).some((form) => out.includes(form)));
		});
	});

	describe("rotate with a key file", () => {
		it("re-seals every value, keeps the old state in a backup and a retired key, starts the backend", async () => {
			await setup({ withDatabaseFile: true });
			const earlier = await listSealed(db.knex);
			const oldPassword = JSON.parse(fs.readFileSync(file("database.json"), "utf8")).password;
			const { code, out, err } = await run("rotate");
			assert.equal(code, 0, err + out);
			assert.deepEqual(service.calls, ["stop", "start"]);

			const newKey = fs.readFileSync(file("secret.key"));
			assert.notDeepEqual(newKey, key);
			assert.equal(newKey.length, 32);
			assert.equal(mode(file("secret.key")), 0o600);
			assert.ok(await opensAll(db.knex, newKey));
			assert.ok(!(await opensAll(db.knex, key)));
			// the legacy plain TOTP secret is sealed now
			const pending = (await listSealed(db.knex)).find(({ value }) => !value.startsWith("v1:"));
			assert.equal(pending, undefined);

			const checkText = fs.readFileSync(file("secret-key.check"), "utf8");
			assert.deepEqual(boxOf(newKey).decrypt(checkText), { npmpro: "key-check" });
			assert.equal(mode(file("secret-key.check")), 0o600);
			const password = JSON.parse(fs.readFileSync(file("database.json"), "utf8")).password;
			assert.equal(boxOf(newKey).decrypt(password).password, "dbpass");
			assert.notEqual(password, oldPassword);
			for (const name of ["secret.key.next", "secret-key.check.next", "database.json.next"]) {
				assert.ok(!fs.existsSync(file(name)), name);
			}

			const backupFile = path.join(backupDir, "secret-key-2026-12-06T10-11-12-345Z.json");
			assert.equal(mode(backupFile), 0o600);
			const backup = JSON.parse(fs.readFileSync(backupFile, "utf8"));
			assert.equal(backup.version, 1);
			assert.equal(backup.made, "2026-12-06T10:11:12.345Z");
			assert.equal(backup.key_id, keyIdOf(key));
			assert.equal(backup.database_json_password, oldPassword);
			assert.equal(backup.values.length, earlier.length);
			assert.deepEqual(backup.values.map((item) => Object.keys(item).sort((a, b) => a.localeCompare(b))).at(0), [
				"ciphertext",
				"id",
				"key",
				"store",
			]);
			assert.ok(backup.values.every(({ ciphertext }) => typeof ciphertext === "string"));

			const retired = file("retired-keys/2026-12-06T10-11-12-345Z.key");
			assert.equal(mode(file("retired-keys")), 0o700);
			assert.equal(mode(retired), 0o600);
			assert.deepEqual(fs.readFileSync(retired), key);

			// nothing prints a key, not the new one either
			const logged = JSON.stringify(log.lines);
			for (const form of [...forms(key), ...forms(newKey)]) {
				assert.ok(![out, err, logged].some((text) => text.includes(form)));
			}
		});

		it("scrubs a log line that holds the new key once the key is in use", async () => {
			await setup();
			assert.equal((await run("rotate")).code, 0);
			const newKey = fs.readFileSync(file("secret.key"));
			setInstanceKeySource(() => instanceKey.peek());
			const hide = createLiveScrub({});
			assert.ok(hide.active);
			assert.equal(hide(`key ${newKey.toString("base64")} here`), "key [hidden] here");
		});

		it("works the same with no database.json and a start afterwards", async () => {
			await setup();
			const { code, err } = await run("rotate");
			assert.equal(code, 0, err);
			const next = await restart();
			assert.ok(await opensAll(db.knex, next.current()));
			assert.ok(!next.current().equals(key));
			assert.ok(!log.lines.includes("Finished an interrupted key rotation"));
		});

		it("keeps the retired key through the next start's cleanup while its JSON backup is there, with no instance backup", async () => {
			await setup();
			const { code, err } = await run("rotate");
			assert.equal(code, 0, err);
			const next = await restart();
			const store = createBackupStore({ dir: path.dirname(backupDir), instanceKey: next });
			await store.cleanup();
			await store.pruneAuto();
			assert.deepEqual(
				next.retiredKeys().map((entry) => entry.id),
				[keyIdOf(key)],
			);
			// deleting the JSON backup frees the key
			fs.rmSync(path.join(backupDir, "secret-key-2026-12-06T10-11-12-345Z.json"));
			await store.cleanup();
			assert.deepEqual(next.retiredKeys(), []);
		});

		it("refuses a value the key cannot open, starts the backend again and writes nothing", async () => {
			await setup({ keys: { "webhook.secret": randomBytes(32) } });
			const { code, err } = await run("rotate");
			assert.equal(code, 1);
			assert.match(err, RE_NPMPRO_WEBHOOK_SECRET);
			assert.match(err, RE_FORGET);
			assert.deepEqual(service.calls, ["stop", "start"]);
			assert.ok(!fs.existsSync(backupDir));
			assert.ok(!fs.existsSync(file("retired-keys")));
			assert.deepEqual(fs.readFileSync(file("secret.key")), key);
		});

		it("refuses when the current key does not open the check value, starts the backend again and writes nothing", async () => {
			await setup();
			const otherCheck = boxOf(randomBytes(32)).encrypt(CHECK);
			fs.writeFileSync(file("secret-key.check"), otherCheck);
			const before = await listSealed(db.knex);
			const { code, err } = await run("rotate");
			assert.equal(code, 1);
			assert.match(err, RE_CHECK_VALUE_NOT_OPEN);
			assert.deepEqual(service.calls, ["stop", "start"]);
			assert.ok(!fs.existsSync(backupDir));
			assert.ok(!fs.existsSync(file("retired-keys")));
			assert.deepEqual(fs.readFileSync(file("secret.key")), key);
			assert.equal(fs.readFileSync(file("secret-key.check"), "utf8"), otherCheck);
			assert.deepEqual(await listSealed(db.knex), before);
			assert.ok(!fs.existsSync(file("secret.key.next")) && !fs.existsSync(file("secret-key.check.next")));
		});

		it("refuses and writes nothing while the files of an interrupted rotation exist", async () => {
			await setup();
			fs.writeFileSync(file("secret-key.check.next"), "x");
			const { code, err } = await run("rotate");
			assert.equal(code, 1);
			assert.match(err, RE_INTERRUPTED);
			assert.deepEqual(service.calls, []);
		});

		it("says stop the backend first when dinit cannot be reached, and changes nothing", async () => {
			await setup();
			service.stop = () => {
				throw new Error("no dinit");
			};
			const { code, err } = await run("rotate");
			assert.equal(code, 1);
			assert.match(err, RE_STOP_THE_BACKEND_FIRST);
			assert.ok(!fs.existsSync(backupDir));
			assert.deepEqual(fs.readFileSync(file("secret.key")), key);
		});

		it("refuses a database.json the key cannot open", async () => {
			await setup({ withDatabaseFile: true });
			fs.writeFileSync(
				file("database.json"),
				fs.readFileSync(file("database.json"), "utf8").replace(RE_PASSWORD, '"password": "v1:bad"'),
			);
			const { code, err } = await run("rotate");
			assert.equal(code, 1);
			assert.match(err, RE_DATABASE_JSON);
			assert.deepEqual(service.calls, ["stop", "start"]);
		});

		it("refuses when there is no key", async () => {
			await setup();
			fs.rmSync(file("secret.key"));
			const none = createInstanceKey({ env: {}, dataDir, fs, log });
			none.resolve();
			const { code, err } = await run("rotate", { ik: none });
			assert.equal(code, 1);
			assert.match(err, RE_NO_INSTANCE_KEY);
			assert.deepEqual(service.calls, []);
		});
	});

	describe("rotate crashes", () => {
		const BEFORE = ["stopped", "checked", "backed-up", "next-written"];
		const AFTER = ["committed", "renamed-database", "renamed-check", "renamed-key"];
		const crashEnv = (step) => ({ NPMPRO_TEST_ROOT: "/x", NPMPRO_TEST_ROTATE_CRASH: step });
		const leftovers = () =>
			["secret.key.next", "secret-key.check.next", "database.json.next"].filter((name) =>
				fs.existsSync(file(name)),
			);

		const beforeCommit = (step) =>
			it(`after ${step}: the next start leaves the old state and removes the next files`, async () => {
				await setup({ withDatabaseFile: true });
				const oldPassword = fs.readFileSync(file("database.json"), "utf8");
				await assert.rejects(run("rotate", { env: crashEnv(step) }), RotateCrash);
				assert.deepEqual(service.calls, ["stop"]);
				const next = await restart();
				assert.deepEqual(next.current(), key);
				assert.ok(await opensAll(db.knex, key));
				assert.deepEqual(leftovers(), []);
				assert.deepEqual(fs.readFileSync(file("secret.key")), key);
				assert.equal(fs.readFileSync(file("database.json"), "utf8"), oldPassword);
			});
		for (const step of BEFORE) beforeCommit(step);

		it("after next-written: the start check says it removed the files", async () => {
			await setup();
			await assert.rejects(run("rotate", { env: crashEnv("next-written") }), RotateCrash);
			await restart();
			assert.ok(log.lines.includes("Removed the files of an unfinished key rotation"));
		});

		const afterCommit = (step) =>
			it(`after ${step}: the next start has the new state in place`, async () => {
				await setup({ withDatabaseFile: true });
				await assert.rejects(run("rotate", { env: crashEnv(step) }), RotateCrash);
				assert.deepEqual(service.calls, ["stop"]);
				const next = await restart();
				assert.ok(!next.current().equals(key));
				assert.ok(await opensAll(db.knex, next.current()));
				assert.deepEqual(leftovers(), []);
				assert.deepEqual(fs.readFileSync(file("secret.key")), next.current());
				const password = JSON.parse(fs.readFileSync(file("database.json"), "utf8")).password;
				assert.equal(boxOf(next.current()).decrypt(password).password, "dbpass");
				assert.deepEqual(boxOf(next.current()).decrypt(fs.readFileSync(file("secret-key.check"), "utf8")), {
					npmpro: "key-check",
				});
				// the retired key and the backup were written before the commit
				assert.deepEqual(fs.readFileSync(file("retired-keys/2026-12-06T10-11-12-345Z.key")), key);
				assert.ok(fs.existsSync(path.join(backupDir, "secret-key-2026-12-06T10-11-12-345Z.json")));
				const finished = step !== "renamed-key";
				assert.equal(log.lines.includes("Finished an interrupted key rotation"), finished);
			});
		for (const step of AFTER) afterCommit(step);

		it("ignores the crash variable without the test root", async () => {
			await setup();
			const { code } = await run("rotate", { env: { NPMPRO_TEST_ROTATE_CRASH: "stopped" } });
			assert.equal(code, 0);
		});

		it("settles a rotation whose commit answer was lost: finishes a commit that happened", async () => {
			await setup();
			const lost = Object.assign((...args) => db.knex(...args), {
				transaction: async (work) => {
					await db.knex.transaction(work);
					throw new Error("the answer was lost");
				},
			});
			const { code, err } = await run("rotate", { knex: lost });
			assert.equal(code, 1);
			assert.match(err, RE_THE_ANSWER_WAS_LOST);
			const newKey = fs.readFileSync(file("secret.key"));
			assert.ok(!newKey.equals(key));
			assert.ok(await opensAll(db.knex, newKey));
			assert.deepEqual(service.calls, ["stop", "start"]);
		});

		it("settles a rotation whose commit failed: discards the next files and starts the backend", async () => {
			await setup();
			const failing = Object.assign((...args) => db.knex(...args), {
				transaction: async (work) => {
					await db.knex.transaction(async (trx) => {
						await work(trx);
						throw new Error("rolled back");
					});
				},
			});
			const { code } = await run("rotate", { knex: failing });
			assert.equal(code, 1);
			assert.deepEqual(fs.readFileSync(file("secret.key")), key);
			assert.ok(await opensAll(db.knex, key));
			assert.deepEqual(leftovers(), []);
			assert.deepEqual(service.calls, ["stop", "start"]);
		});
	});

	describe("rotate with SECRET_KEY", () => {
		const newKey = randomBytes(32);
		const line = `${newKey.toString("base64")}\n`;
		const withBackups = { list: async () => [{ name: "old.npmpro", instance_key: true, key: "current" }] };

		it("reads the new key from stdin, writes no key file and leaves the backend stopped", async () => {
			const env = await setup({ envKey: true, withDatabaseFile: true });
			const { code, out, err } = await run("rotate", { input: line, env });
			assert.equal(code, 0, err);
			assert.deepEqual(service.calls, ["stop"]);
			assert.match(out, RE_SET_THE_SECRET_KEY_VARIABLE_OR_ITS_FILE_);
			assert.ok(!fs.existsSync(file("secret.key.next")));
			assert.ok(!fs.existsSync(file("secret.key")));
			assert.ok(fs.existsSync(file("secret-key.check.next")));
			assert.ok(fs.existsSync(file("database.json.next")));
			assert.ok(!fs.existsSync(file("retired-keys")));
			assert.ok(await opensAll(db.knex, newKey));
			for (const form of [...forms(key), ...forms(newKey)]) {
				assert.ok(![out, err, JSON.stringify(log.lines)].some((text) => text.includes(form)));
			}
			// the old SECRET_KEY after the commit: the rotation message, the next files stay
			await assert.rejects(restart(env), { message: FINISHED_ENV });
			assert.ok(fs.existsSync(file("secret-key.check.next")));
			// the new SECRET_KEY finishes it
			const next = await restart({ SECRET_KEY: newKey.toString("base64") });
			assert.deepEqual(next.current(), newKey);
			assert.ok(!fs.existsSync(file("secret-key.check.next")));
			assert.ok(!fs.existsSync(file("database.json.next")));
			const password = JSON.parse(fs.readFileSync(file("database.json"), "utf8")).password;
			assert.equal(boxOf(newKey).decrypt(password).password, "dbpass");
		});

		it("needs --yes when instance backups will no longer restore, and names them", async () => {
			const env = await setup({ envKey: true });
			const refused = await run("rotate", { input: line, env, backups: withBackups });
			assert.equal(refused.code, 1);
			assert.match(refused.out + refused.err, RE_OLD_NPMPRO);
			assert.match(refused.err, RE_YES);
			assert.deepEqual(service.calls, []);
			assert.ok(await opensAll(db.knex, key));

			const done = await run("rotate", { input: line, env, backups: withBackups, args: ["--yes"] });
			assert.equal(done.code, 0);
			assert.ok(await opensAll(db.knex, newKey));
		});

		it("does not ask when no instance backup depends on the key", async () => {
			const env = await setup({ envKey: true });
			const backups = { list: async () => [{ name: "old.npmpro", instance_key: true, key: "retired" }] };
			const { code } = await run("rotate", { input: line, env, backups });
			assert.equal(code, 0);
		});

		it("refuses a new key equal to the old one or not base64 of 32 bytes, before stopping", async () => {
			const env = await setup({ envKey: true });
			const same = await run("rotate", { input: `${key.toString("base64")}\n`, env });
			assert.equal(same.code, 1);
			assert.match(same.err, RE_SAME);
			const bad = await run("rotate", { input: "not a key\n", env });
			assert.equal(bad.code, 1);
			assert.match(bad.err, RE_EXACTLY_32_BYTES);
			const empty = await run("rotate", { env });
			assert.equal(empty.code, 1);
			assert.deepEqual(service.calls, []);
			assert.ok(await opensAll(db.knex, key));
		});

		it("a crash before the commit: the old SECRET_KEY start discards the next files", async () => {
			const env = await setup({ envKey: true, withDatabaseFile: true });
			const crashEnv = { ...env, NPMPRO_TEST_ROOT: "/x", NPMPRO_TEST_ROTATE_CRASH: "next-written" };
			await assert.rejects(run("rotate", { input: line, env: crashEnv }), RotateCrash);
			const next = await restart(env);
			assert.deepEqual(next.current(), key);
			assert.ok(await opensAll(db.knex, key));
			assert.ok(!fs.existsSync(file("secret-key.check.next")));
			assert.ok(!fs.existsSync(file("database.json.next")));
		});

		it("a crash after the commit: the new SECRET_KEY start finishes it", async () => {
			const env = await setup({ envKey: true });
			const crashEnv = { ...env, NPMPRO_TEST_ROOT: "/x", NPMPRO_TEST_ROTATE_CRASH: "committed" };
			await assert.rejects(run("rotate", { input: line, env: crashEnv }), RotateCrash);
			const next = await restart({ SECRET_KEY: newKey.toString("base64") });
			assert.deepEqual(next.current(), newKey);
			assert.ok(await opensAll(db.knex, newKey));
			assert.ok(!fs.existsSync(file("secret-key.check.next")));
		});
	});

	describe("forget", () => {
		const other = randomBytes(32);
		const unopenable = () => ({ "webhook.secret": other, totp: other, "setting:email.password": other });

		it("clears only what the key cannot open, asks first, writes the backup, audits counts and lists the users", async () => {
			await setup({ keys: unopenable() });
			const before = await listSealed(db.knex);
			const total = before.length;
			const { code, out, err } = await run("forget", { input: "forget\n" });
			assert.equal(code, 0, err + out);
			assert.match(out, RE_TYPE_FORGET_TO_CLEAR_3_VALUES);
			assert.match(out, RE_NPMPRO_WEBHOOK_SECRET_1);
			assert.match(out, RE_SETTING_EMAIL_PASSWORD_1);
			assert.match(out, RE_AUTH_SECRET_1_USERS_D);
			assert.deepEqual(service.calls, ["stop", "start"]);

			const after = await listSealed(db.knex);
			// a lost webhook secret empties the whole row: its URL and previous secret go with it
			assert.ok(after.length < total - 2);
			assert.ok(await opensAll(db.knex, key));
			const hook = await db.knex("npmpro_webhook").first();
			assert.equal(hook.secret, "");

			const backup = JSON.parse(
				fs.readFileSync(path.join(backupDir, "secret-key-2026-12-06T10-11-12-345Z.json"), "utf8"),
			);
			assert.equal(backup.values.length, total);
			assert.equal(mode(path.join(backupDir, "secret-key-2026-12-06T10-11-12-345Z.json")), 0o600);
			assert.equal(backup.key_id, keyIdOf(key));

			const rows = await db.knex("audit_log");
			assert.equal(rows.length, 1);
			assert.equal(rows[0].action, "updated");
			assert.equal(rows[0].object_type, "setting");
			const meta = typeof rows[0].meta === "string" ? JSON.parse(rows[0].meta) : rows[0].meta;
			assert.equal(meta.id, "secret-key");
			assert.deepEqual(meta.forgot, {
				"npmpro_webhook.secret": 1,
				"setting:email.password": 1,
				"auth.secret": 1,
			});
			assert.equal(meta.totp_users.length, 1);
			assert.ok(!JSON.stringify(meta).includes(other.toString("base64")));

			assert.deepEqual(boxOf(key).decrypt(fs.readFileSync(file("secret-key.check"), "utf8")), {
				npmpro: "key-check",
			});
			assert.deepEqual(fs.readFileSync(file("secret.key")), key);
			for (const form of [...forms(key), ...forms(other)]) {
				assert.ok(![out, err, JSON.stringify(log.lines)].some((text) => text.includes(form)));
			}
		});

		it("does nothing and starts the backend again when the answer is not forget", async () => {
			await setup({ keys: unopenable() });
			const before = await listSealed(db.knex);
			const { code, out } = await run("forget", { input: "no\n" });
			assert.equal(code, 1);
			assert.match(out, RE_TYPE_FORGET_TO_CLEAR_3_VALUES);
			assert.deepEqual(service.calls, ["stop", "start"]);
			assert.deepEqual(await listSealed(db.knex), before);
			assert.ok(!fs.existsSync(backupDir));
			assert.equal((await db.knex("audit_log")).length, 0);
		});

		it("does not ask with --yes", async () => {
			await setup({ keys: unopenable() });
			const { code } = await run("forget", { args: ["--yes"] });
			assert.equal(code, 0);
			assert.ok(await opensAll(db.knex, key));
		});

		it("with nothing to clear writes the check file and changes no value", async () => {
			await setup();
			fs.rmSync(file("secret-key.check"));
			const before = await listSealed(db.knex);
			const { code, out } = await run("forget");
			assert.equal(code, 0);
			assert.match(out, RE_NOTHING_TO_CLEAR);
			assert.deepEqual(await listSealed(db.knex), before);
			assert.ok(fs.existsSync(file("secret-key.check")));
			assert.equal((await db.knex("audit_log")).length, 0);
			assert.deepEqual(service.calls, ["stop", "start"]);
		});

		it("refuses and changes nothing when database.json cannot be opened", async () => {
			await setup({ keys: unopenable(), withDatabaseFile: true });
			const damaged = fs
				.readFileSync(file("database.json"), "utf8")
				.replace(RE_PASSWORD, `"password": "${boxOf(other).encrypt({ password: "x" })}"`);
			fs.writeFileSync(file("database.json"), damaged);
			const before = await listSealed(db.knex);
			const { code, err } = await run("forget", { args: ["--yes"] });
			assert.equal(code, 1);
			assert.match(err, RE_DATABASE_JSON);
			assert.match(err, RE_DB);
			assert.deepEqual(service.calls, []);
			assert.deepEqual(await listSealed(db.knex), before);
			assert.ok(!fs.existsSync(backupDir));
			assert.equal(fs.readFileSync(file("database.json"), "utf8"), damaged);
			assert.equal((await db.knex("audit_log")).length, 0);
		});

		it("refuses a database.json that is not JSON", async () => {
			await setup({ keys: unopenable() });
			fs.writeFileSync(file("database.json"), "{ not json");
			const { code } = await run("forget", { args: ["--yes"] });
			assert.equal(code, 1);
			assert.deepEqual(service.calls, []);
		});

		it("makes a key file when the key is lost and clears every saved value", async () => {
			await setup();
			fs.rmSync(file("secret.key"));
			const none = createInstanceKey({ env: {}, dataDir, fs, log });
			none.resolve();
			const { code, err } = await run("forget", { args: ["--yes"], ik: none });
			assert.equal(code, 0, err);
			const made = fs.readFileSync(file("secret.key"));
			assert.equal(made.length, 32);
			assert.equal(mode(file("secret.key")), 0o600);
			assert.ok(!made.equals(key));
			// a DNS credential ends as a sealed empty object (the state of a restore without secrets), sealed with the new key
			const left = (await listSealed(db.knex)).filter(({ entry }) => entry.store !== "auth");
			assert.deepEqual(
				left.map(({ entry }) => entry.store),
				["npmpro_dns_credential"],
			);
			assert.deepEqual(boxOf(made).decrypt(left[0].value), {});
			const next = await restart();
			assert.deepEqual(next.current(), made);
		});

		it("refuses while the files of an interrupted rotation exist", async () => {
			await setup({ keys: unopenable() });
			fs.writeFileSync(file("database.json.next"), "{}");
			const { code } = await run("forget", { args: ["--yes"] });
			assert.equal(code, 1);
			assert.deepEqual(service.calls, []);
		});
	});

	describe("command line", () => {
		it("answers a usage line and exit code 2 to an unknown action or flag", async () => {
			await setup();
			for (const [action, args] of [
				["nothing", []],
				[undefined, []],
				["status", ["--bad"]],
			]) {
				const { code, err } = await run(action, { args });
				assert.equal(code, 2);
				assert.match(err, RE_USAGE);
			}
		});

		it("creates the dinit service from commands", () => {
			const calls = [];
			const dinit = createDinitService((command, args) => calls.push([command, ...args]));
			dinit.stop();
			dinit.start();
			assert.deepEqual(calls, [
				["dinitctl", "stop", "backend"],
				["dinitctl", "start", "backend"],
			]);
			const broken = createDinitService(() => {
				throw new Error("refused");
			});
			assert.throws(() => broken.stop(), RE_STOP_THE_BACKEND_FIRST);
		});
	});

	describe("fix round 1", () => {
		const SQLITE_DATABASE = {
			source: "default",
			connection: { engine: "sqlite", file: "/data/npmpro/database.sqlite" },
		};
		const POSTGRES_DATABASE = {
			source: "env",
			connection: { engine: "postgres", host: "db", port: 5432, name: "n" },
		};
		// the fs with every call that matters recorded in order
		const recordingFs = (events, { throwOn } = {}) => {
			const paths = new Map();
			return {
				...fs,
				openSync: (target, ...rest) => {
					const handle = fs.openSync(target, ...rest);
					paths.set(handle, target);
					return handle;
				},
				fsyncSync: (handle) => {
					events.push(`fsync ${paths.get(handle)}`);
					return fs.fsyncSync(handle);
				},
				renameSync: (from, to) => {
					if (throwOn && from.endsWith(throwOn)) throw new Error("rename failed");
					events.push(`rename ${from}`);
					return fs.renameSync(from, to);
				},
				chownSync: (target, uid, gid) => {
					events.push(`chown ${target} ${uid}:${gid}`);
					return fs.chownSync(target, uid, gid);
				},
			};
		};

		describe("B1: the same database as the backend", () => {
			it("prints the database before stopping, for status, rotate and forget, and no password", async () => {
				await setup({ withDatabaseFile: true });
				for (const action of ["status", "rotate", "forget"]) {
					const { out } = await run(action, { database: POSTGRES_DATABASE, args: ["--yes"] });
					assert.match(out, RE_DATABASE_LINE, action);
					assert.ok(!out.includes("dbpass"));
				}
			});

			it("refuses to rotate or forget when DB_* variables are partly set, before stopping", async () => {
				await setup();
				for (const action of ["rotate", "forget"]) {
					const { code, err } = await run(action, {
						database: SQLITE_DATABASE,
						args: ["--yes"],
						env: { DB_POSTGRES_HOST: "db.example" },
					});
					assert.equal(code, 1, action);
					assert.match(err, RE_PARTLY_SET, action);
				}
				assert.deepEqual(service.calls, []);
				assert.deepEqual(fs.readFileSync(file("secret.key")), key);
			});

			it("does not refuse complete DB_* variables", async () => {
				await setup();
				const env = { DB_POSTGRES_HOST: "h", DB_POSTGRES_USER: "u", DB_POSTGRES_NAME: "n" };
				const { code } = await run("rotate", { database: POSTGRES_DATABASE, env });
				assert.equal(code, 0);
			});
		});

		describe("B2: owner of the files", () => {
			it("rotate chowns every file and folder it makes to the owner of the data folder", async () => {
				await setup({ withDatabaseFile: true });
				const events = [];
				const { code, err } = await run("rotate", { fsx: recordingFs(events) });
				assert.equal(code, 0, err);
				const owner = fs.statSync(dataDir);
				const chowned = events.filter((event) => event.startsWith("chown ")).map((event) => event.split(" "));
				for (const [, , ids] of chowned) assert.equal(ids, `${owner.uid}:${owner.gid}`);
				const names = chowned.map(([, target]) => path.basename(target));
				for (const name of [
					"secret.key.next",
					"secret-key.check.next",
					"database.json.next",
					"2026-12-06T10-11-12-345Z.key",
					"retired-keys",
					"secret-key-2026-12-06T10-11-12-345Z.json",
				]) {
					assert.ok(names.includes(name), `${name} in ${names.join(", ")}`);
				}
			});

			it("forget chowns the backup, the check file and a key file it creates", async () => {
				await setup({ keys: { "webhook.secret": randomBytes(32) } });
				fs.rmSync(file("secret.key"));
				const none = createInstanceKey({ env: {}, dataDir, fs, log });
				none.resolve();
				const events = [];
				const { code, err } = await run("forget", { args: ["--yes"], ik: none, fsx: recordingFs(events) });
				assert.equal(code, 0, err);
				const names = events
					.filter((event) => event.startsWith("chown "))
					.map((event) => path.basename(event.split(" ")[1]));
				assert.ok(names.includes("secret.key"), names.join(", "));
				assert.ok(
					names.some((name) => name.startsWith("secret-key.check")),
					names.join(", "),
				);
				assert.ok(
					names.some((name) => name.startsWith("secret-key-2026")),
					names.join(", "),
				);
			});
			it("M2: a check file the start check writes while a failed rotation settles is chowned too", async () => {
				await setup();
				fs.rmSync(file("secret-key.check"));
				const failing = Object.assign((...args) => db.knex(...args), {
					transaction: async (work) => {
						await db.knex.transaction(async (trx) => {
							await work(trx);
							throw new Error("rolled back");
						});
					},
				});
				const events = [];
				const { code } = await run("rotate", { knex: failing, fsx: recordingFs(events) });
				assert.equal(code, 1);
				assert.ok(fs.existsSync(file("secret-key.check")));
				const owner = fs.statSync(dataDir);
				const check = events.filter(
					(event) =>
						event.startsWith("chown ") &&
						path.basename(event.split(" ")[1]) === `secret-key.check.${process.pid}.tmp`,
				);
				assert.ok(check.length > 0, events.join("\n"));
				for (const event of check) assert.equal(event.split(" ")[2], `${owner.uid}:${owner.gid}`);
				// the temporary file written last is the one renamed into place
				const renamed = events.filter((event) => event.startsWith("rename ")).at(-1);
				assert.equal(renamed, `rename ${check.at(-1).split(" ")[1]}`);
			});
		});

		describe("I3: rotation with no saved secret in the database", () => {
			it("SECRET_KEY with database.json only: the start with the new key finishes it", async () => {
				const env = await setup({ envKey: true, withDatabaseFile: true, seed: false });
				const fresh = randomBytes(32);
				const { code, err } = await run("rotate", { input: `${fresh.toString("base64")}\n`, env });
				assert.equal(code, 0, err);
				const next = await restart({ SECRET_KEY: fresh.toString("base64") });
				assert.deepEqual(next.current(), fresh);
				const password = JSON.parse(fs.readFileSync(file("database.json"), "utf8")).password;
				assert.equal(boxOf(fresh).decrypt(password).password, "dbpass");
				assert.deepEqual(boxOf(fresh).decrypt(fs.readFileSync(file("secret-key.check"), "utf8")), CHECK);
				assert.ok(!fs.existsSync(file("secret-key.check.next")));
			});

			it("SECRET_KEY on SQLite with nothing saved: the start with the new key finishes it", async () => {
				const env = await setup({ envKey: true, seed: false });
				const fresh = randomBytes(32);
				await run("rotate", { input: `${fresh.toString("base64")}\n`, env });
				const next = await restart({ SECRET_KEY: fresh.toString("base64") });
				assert.deepEqual(next.current(), fresh);
				assert.deepEqual(boxOf(fresh).decrypt(fs.readFileSync(file("secret-key.check"), "utf8")), CHECK);
			});

			it("a key file, nothing saved, crash after renamed-check: the next start finishes it", async () => {
				await setup({ seed: false });
				const crashEnv = { NPMPRO_TEST_ROOT: "/x", NPMPRO_TEST_ROTATE_CRASH: "renamed-check" };
				await assert.rejects(run("rotate", { env: crashEnv }), RotateCrash);
				const next = await restart();
				assert.ok(!next.current().equals(key));
				assert.deepEqual(fs.readFileSync(file("secret.key")), next.current());
			});

			it("writes database.json.next before secret-key.check.next", async () => {
				await setup({ withDatabaseFile: true });
				const created = [];
				const base = recordingFs([]);
				const watching = {
					...base,
					openSync: (target, flags, ...rest) => {
						if (flags === "wx") created.push(path.basename(target));
						return base.openSync(target, flags, ...rest);
					},
				};
				await run("rotate", { fsx: watching });
				assert.ok(
					created.indexOf("database.json.next") < created.indexOf("secret-key.check.next"),
					created.join(","),
				);
			});
		});

		describe("I4: the backend starts again after a failure past the commit", () => {
			it("a rename that throws: exit 1, stop and start, the next start finishes it", async () => {
				await setup();
				const { code, err } = await run("rotate", {
					fsx: recordingFs([], { throwOn: "secret-key.check.next" }),
				});
				assert.equal(code, 1);
				assert.match(err, RE_RENAME_FAILED);
				assert.deepEqual(service.calls, ["stop", "start"]);
				const next = await restart();
				assert.ok(!next.current().equals(key));
				assert.ok(await opensAll(db.knex, next.current()));
			});
		});

		describe("I5: folders are synced before the commit", () => {
			it("fsyncs the data, retired keys and backup folders before the transaction and the data folder after", async () => {
				await setup();
				const events = [];
				const wrapped = Object.assign((...args) => db.knex(...args), {
					transaction: async (work) => {
						events.push("transaction");
						await db.knex.transaction(work);
						events.push("committed");
					},
				});
				const { code } = await run("rotate", { fsx: recordingFs(events), knex: wrapped });
				assert.equal(code, 0);
				const at = (event) => events.indexOf(event);
				for (const folder of [dataDir, path.join(dataDir, "retired-keys"), backupDir]) {
					const synced = events.findIndex(
						(event, index) => event === `fsync ${folder}` && index < at("transaction"),
					);
					assert.ok(synced >= 0, `${folder} synced before the transaction: ${events.join(" | ")}`);
				}
				const lastRenameIndex = events.findLastIndex((event) => event.startsWith("rename "));
				assert.ok(lastRenameIndex >= 0);
				assert.ok(events.lastIndexOf(`fsync ${dataDir}`) > lastRenameIndex);
			});
		});

		describe("minors", () => {
			it("m1: a backend that does not restart after a failed rotation is reported", async () => {
				await setup({ keys: { "webhook.secret": randomBytes(32) } });
				service.start = () => {
					throw new Error("dinit said no");
				};
				const { code, err } = await run("rotate");
				assert.equal(code, 1);
				assert.match(err, RE_DINIT_SAID_NO);
			});

			it("m2: says so when it finished a rotation whose commit answer was lost", async () => {
				await setup();
				const lost = Object.assign((...args) => db.knex(...args), {
					transaction: async (work) => {
						await db.knex.transaction(work);
						throw new Error("the answer was lost");
					},
				});
				const { err, out } = await run("rotate", { knex: lost });
				assert.match(out + err, RE_COMMITTED_FINISHED);
			});

			it("m3: a failed start says how to start the backend", () => {
				const broken = createDinitService(() => {
					throw new Error("refused");
				});
				assert.throws(() => broken.start(), RE_START_IT);
			});

			it("m4: forget with no key and nothing saved neither asks nor creates a key", async () => {
				await setup({ seed: false });
				fs.rmSync(file("secret.key"));
				fs.rmSync(file("secret-key.check"));
				const none = createInstanceKey({ env: {}, dataDir, fs, log });
				none.resolve();
				const { code, out } = await run("forget", { ik: none });
				assert.equal(code, 0);
				assert.ok(!out.includes("Type forget"));
				assert.ok(!fs.existsSync(file("secret.key")));
			});

			it("I2: a lost key with a check file and nothing saved: forget makes the key and the check, the start passes", async () => {
				await setup({ seed: false });
				fs.rmSync(file("secret.key"));
				const none = createInstanceKey({ env: {}, dataDir, fs, log });
				none.resolve();
				await assert.rejects(
					checkInstanceKey({ knex: db.knex, instanceKey: none, walker, fs, log }),
					RE_NOTHING_SAVED_NEEDS_IT,
				);
				const events = [];
				const { code, out, err } = await run("forget", { args: ["--yes"], ik: none, fsx: recordingFs(events) });
				assert.equal(code, 0, err);
				assert.match(out, RE_MADE_NEW_KEY);
				const made = fs.readFileSync(file("secret.key"));
				assert.equal(made.length, 32);
				assert.equal(mode(file("secret.key")), 0o600);
				assert.ok(!made.equals(key));
				const chowned = events
					.filter((event) => event.startsWith("chown "))
					.map((event) => path.basename(event.split(" ")[1]));
				assert.ok(chowned.includes("secret.key"), chowned.join(", "));
				assert.ok(
					chowned.some((name) => name.startsWith("secret-key.check")),
					chowned.join(", "),
				);
				assert.ok(!fs.existsSync(backupDir));
				assert.deepEqual(service.calls, ["stop", "start"]);
				const next = await restart();
				assert.deepEqual(next.current(), made);
			});

			it("m7: two rotations in one process both work", async () => {
				await setup();
				assert.equal((await run("rotate")).code, 0);
				const second = await run("rotate", { env: {}, at: "2026-12-06T11:00:00.000Z" });
				assert.equal(second.code, 0, second.err);
			});

			it("M13: an error message that holds a key is hidden", async () => {
				await setup();
				service.stop = () => {
					throw new Error(`boom ${key.toString("base64")}`);
				};
				const { err } = await run("rotate");
				assert.ok(!err.includes(key.toString("base64")));
				assert.match(err, RE_HIDDEN);
			});

			it("M28: a SECRET_KEY rotation whose commit answer was lost: exit 1, stays stopped, says it finished", async () => {
				const env = await setup({ envKey: true });
				const fresh = randomBytes(32);
				const lost = Object.assign((...args) => db.knex(...args), {
					transaction: async (work) => {
						await db.knex.transaction(work);
						throw new Error("the answer was lost");
					},
				});
				const { code, err, out } = await run("rotate", {
					input: `${fresh.toString("base64")}\n`,
					env,
					knex: lost,
				});
				assert.equal(code, 1);
				assert.match(out + err, RE_COMMITTED_FINISHED);
				assert.deepEqual(service.calls, ["stop"]);
			});
		});
	});
});
