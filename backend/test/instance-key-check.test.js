import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createInstanceKey } from "../lib/instance-key.js";
import { checkInstanceKey } from "../lib/instance-key-check.js";
import { createSecretBox } from "../lib/secret-box.js";
import { openWith, sampleSealed } from "../lib/secret-key/sealed-values.js";
import { migratedSqlite } from "./support/database.js";
import { insert, keyA, keyB } from "./support/sealed-seed.js";

const REFUSAL_FILE =
	/^The instance key \(.*secret\.key\) cannot open the saved secrets\. Put back the right key, or run secret-key\.js forget/u;
const REFUSAL_ENV =
	"The instance key (SECRET_KEY) cannot open the saved secrets. Put back the right key, or run secret-key.js forget to clear the secrets this key cannot open";
const MISSING =
	/^The instance key file .*secret\.key is missing and saved secrets exist\. Put back the key file, or run secret-key\.js forget to clear the saved secrets$/u;
const MISSING_NOTHING_SAVED =
	/^The instance key file .*secret\.key is missing\. No saved secret needs it, but the check file .*secret-key\.check shows a key was in use: put back the key file, or run secret-key\.js forget to make a new key$/u;
const FINISHED_ENV =
	"The instance key (SECRET_KEY) cannot open the saved secrets: a key rotation finished. Set the SECRET_KEY variable to the new key and recreate the container";

const boxOf = (key) => createSecretBox({ forEncrypt: () => key, current: () => key });
const seal = (key, obj) => boxOf(key).encrypt(obj);
const CRASH = /crash/u;
const CHECK = { npmpro: "key-check" };

const logs = () => {
	const lines = [];
	return { lines, info: (m) => lines.push(["info", m]), warn: (m) => lines.push(["warn", m]) };
};

// the walker of the real code is Task 4.7's; this one holds a list of sealed texts
const fakeWalker = (texts = []) => ({
	sampleSealed: async () => texts,
	openWith: (key, text) => boxOf(key).decrypt(text),
});

describe("instance key start-up check", () => {
	let dir;
	let log;
	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "instance-key-check-"));
		log = logs();
	});
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

	const file = (name) => path.join(dir, name);
	const write = (name, content) => fs.writeFileSync(file(name), content, { mode: 0o600 });
	const exists = (name) => fs.existsSync(file(name));
	const mode = (name) => fs.statSync(file(name)).mode % 0o1000;
	const make = (env = {}) => {
		const instanceKey = createInstanceKey({ env, dataDir: dir, fs, log });
		instanceKey.resolve();
		return instanceKey;
	};
	const run = (instanceKey, walker = fakeWalker()) => checkInstanceKey({ knex: {}, instanceKey, walker, fs, log });
	const messageOf = async (promise) => {
		try {
			await promise;
		} catch (error) {
			return error.message;
		}
		return null;
	};
	const sealedDatabaseJson = (key) =>
		JSON.stringify({ version: 1, engine: "postgres", password: seal(key, { password: "pw" }) });

	it("a new install creates the key file and the check file", async () => {
		const instanceKey = make();
		await run(instanceKey);
		assert.equal(fs.readFileSync(file("secret.key")).length, 32);
		assert.equal(mode("secret.key"), 0o600);
		assert.equal(mode("secret-key.check"), 0o600);
		assert.deepEqual(
			boxOf(fs.readFileSync(file("secret.key"))).decrypt(fs.readFileSync(file("secret-key.check"), "utf8")),
			CHECK,
		);
		assert.deepEqual(instanceKey.current(), fs.readFileSync(file("secret.key")));
	});

	it("the check file is synced: the temporary file before its rename, the folder after", async () => {
		const events = [];
		const handles = new Map();
		const recording = {
			...fs,
			openSync: (target, ...rest) => {
				const handle = fs.openSync(target, ...rest);
				handles.set(handle, target);
				return handle;
			},
			fsyncSync: (handle) => {
				events.push(`fsync ${path.basename(handles.get(handle))}`);
				return fs.fsyncSync(handle);
			},
			renameSync: (from, to) => {
				events.push(`rename ${path.basename(from)} ${path.basename(to)}`);
				return fs.renameSync(from, to);
			},
		};
		const instanceKey = createInstanceKey({ env: {}, dataDir: dir, fs: recording, log });
		instanceKey.resolve();
		await checkInstanceKey({ knex: {}, instanceKey, walker: fakeWalker(), fs: recording, log });
		const temporary = `secret-key.check.${process.pid}.tmp`;
		const at = (event) => events.indexOf(event);
		assert.ok(at(`fsync ${temporary}`) >= 0, events.join(", "));
		assert.ok(at(`fsync ${temporary}`) < at(`rename ${temporary} secret-key.check`), events.join(", "));
		assert.ok(events.lastIndexOf(`fsync ${path.basename(dir)}`) > at(`rename ${temporary} secret-key.check`));
		assert.equal(mode("secret-key.check"), 0o600);
	});

	it("a new install with a SQLite database.json (no sealed password) creates the key", async () => {
		write("database.json", JSON.stringify({ version: 1, engine: "sqlite", file: "/x" }));
		await run(make());
		assert.ok(exists("secret.key"));
	});

	it("an old install without a check file: the key opens the samples, so the check file is written", async () => {
		const key = randomBytes(32);
		write("secret.key", key);
		await run(make(), fakeWalker([seal(key, { a: 1 })]));
		assert.ok(exists("secret-key.check"));
	});

	it("an old install without a check file: no value opens, so it is refused and nothing is written", async () => {
		write("secret.key", randomBytes(32));
		const message = await messageOf(run(make(), fakeWalker([seal(randomBytes(32), { a: 1 })])));
		assert.match(message, REFUSAL_FILE);
		assert.ok(!exists("secret-key.check"));
	});

	it("one opening value among the samples is enough", async () => {
		const key = randomBytes(32);
		write("secret.key", key);
		await run(make(), fakeWalker([seal(randomBytes(32), { a: 1 }), seal(key, { b: 2 })]));
		assert.ok(exists("secret-key.check"));
	});

	it("an old install with only a sealed database.json: it must open with the key", async () => {
		const key = randomBytes(32);
		write("secret.key", key);
		write("database.json", sealedDatabaseJson(key));
		await run(make());
		assert.ok(exists("secret-key.check"));
		fs.rmSync(file("secret-key.check"));
		write("database.json", sealedDatabaseJson(randomBytes(32)));
		assert.match(await messageOf(run(make())), REFUSAL_FILE);
	});

	it("no key, no check file and a sealed database.json: the missing-key message, no key is created", async () => {
		write("database.json", sealedDatabaseJson(randomBytes(32)));
		assert.match(await messageOf(run(make())), MISSING);
		assert.ok(!exists("secret.key"));
	});

	it("no key and sealed values in the sample: the missing-key message, no key is created", async () => {
		assert.match(await messageOf(run(make(), fakeWalker([seal(randomBytes(32), { a: 1 })]))), MISSING);
		assert.ok(!exists("secret.key"));
	});

	it("no key but a check file, nothing saved: the message says no saved secret needs it and names forget", async () => {
		write("secret-key.check", seal(randomBytes(32), CHECK));
		assert.match(await messageOf(run(make())), MISSING_NOTHING_SAVED);
		assert.ok(!exists("secret.key"));
	});

	it("no key, a check file and saved secrets (values or a sealed database.json): the missing-key message", async () => {
		write("secret-key.check", seal(randomBytes(32), CHECK));
		assert.match(await messageOf(run(make(), fakeWalker([seal(randomBytes(32), { a: 1 })]))), MISSING);
		write("database.json", sealedDatabaseJson(randomBytes(32)));
		assert.match(await messageOf(run(make())), MISSING);
		assert.ok(!exists("secret.key"));
	});

	it("a check file that opens passes", async () => {
		const key = randomBytes(32);
		write("secret.key", key);
		write("secret-key.check", seal(key, CHECK));
		const before = fs.readFileSync(file("secret-key.check"));
		await run(make(), fakeWalker([seal(key, { a: 1 })]));
		assert.deepEqual(fs.readFileSync(file("secret-key.check")), before);
	});

	it("a wrong key is refused with its source and without any key text", async () => {
		const key = randomBytes(32);
		write("secret.key", key);
		write("secret-key.check", seal(randomBytes(32), CHECK));
		const message = await messageOf(run(make()));
		assert.match(message, REFUSAL_FILE);
		assert.ok(message.includes(file("secret.key")));
		assert.ok(!message.includes(key.toString("base64")));
		assert.ok(!message.includes(key.toString("hex")));
	});

	it("a wrong SECRET_KEY names SECRET_KEY", async () => {
		const envKey = randomBytes(32);
		write("secret-key.check", seal(randomBytes(32), CHECK));
		const message = await messageOf(run(make({ SECRET_KEY: envKey.toString("base64") })));
		assert.equal(message, REFUSAL_ENV);
		assert.ok(!message.includes(envKey.toString("base64")));
	});

	it("a corrupt check file is a refusal", async () => {
		write("secret.key", randomBytes(32));
		write("secret-key.check", "not sealed");
		assert.match(await messageOf(run(make())), REFUSAL_FILE);
	});

	it("an env key on a new install writes the check file and no key file", async () => {
		const envKey = randomBytes(32);
		await run(make({ SECRET_KEY: envKey.toString("base64") }));
		assert.ok(!exists("secret.key"));
		assert.deepEqual(boxOf(envKey).decrypt(fs.readFileSync(file("secret-key.check"), "utf8")), CHECK);
	});

	it("leftovers before the commit are removed and the current key is kept", async () => {
		const key = randomBytes(32);
		const next = randomBytes(32);
		write("secret.key", key);
		write("secret.key.next", next);
		write("secret-key.check", seal(key, CHECK));
		write("secret-key.check.next", seal(next, CHECK));
		write("database.json", sealedDatabaseJson(key));
		write("database.json.next", sealedDatabaseJson(next));
		const instanceKey = make();
		await run(instanceKey, fakeWalker([seal(key, { a: 1 })]));
		for (const name of ["secret.key.next", "secret-key.check.next", "database.json.next"])
			assert.ok(!exists(name), name);
		assert.deepEqual(fs.readFileSync(file("secret.key")), key);
		assert.deepEqual(instanceKey.current(), key);
		assert.ok(log.lines.some(([, line]) => line === "Removed the files of an unfinished key rotation"));
	});

	it("leftovers before the commit with a sample the current key cannot open are refused", async () => {
		const key = randomBytes(32);
		write("secret.key", key);
		write("secret-key.check.next", seal(randomBytes(32), CHECK));
		assert.match(await messageOf(run(make(), fakeWalker([seal(randomBytes(32), { a: 1 })]))), REFUSAL_FILE);
		assert.ok(exists("secret-key.check.next"));
	});

	it("leftovers after the commit with a file key are renamed, the key is switched and the values open", async () => {
		const key = randomBytes(32);
		const next = randomBytes(32);
		write("secret.key", key);
		write("secret.key.next", next);
		write("secret-key.check", seal(key, CHECK));
		write("secret-key.check.next", seal(next, CHECK));
		write("database.json", sealedDatabaseJson(key));
		write("database.json.next", sealedDatabaseJson(next));
		const instanceKey = make();
		const texts = [seal(next, { a: 1 })];
		await run(instanceKey, fakeWalker(texts));
		for (const name of ["secret.key.next", "secret-key.check.next", "database.json.next"])
			assert.ok(!exists(name), name);
		assert.deepEqual(fs.readFileSync(file("secret.key")), next);
		assert.equal(mode("secret.key"), 0o600);
		assert.deepEqual(boxOf(next).decrypt(fs.readFileSync(file("secret-key.check"), "utf8")), CHECK);
		assert.ok(boxOf(next).decrypt(JSON.parse(fs.readFileSync(file("database.json"), "utf8")).password));
		assert.deepEqual(instanceKey.current(), next);
		assert.equal(createSecretBox(instanceKey).decrypt(texts[0]).a, 1);
		assert.ok(log.lines.some(([, line]) => line === "Finished an interrupted key rotation"));
	});

	it("only a leftover secret.key.next (no new check file) is removed and the live key stays", async () => {
		const key = randomBytes(32);
		write("secret.key", key);
		write("secret.key.next", randomBytes(32));
		write("secret-key.check", seal(key, CHECK));
		const instanceKey = make();
		await run(instanceKey, fakeWalker([seal(key, { a: 1 })]));
		assert.ok(!exists("secret.key.next"));
		assert.deepEqual(fs.readFileSync(file("secret.key")), key);
		assert.deepEqual(instanceKey.current(), key);
	});

	it("a renamed leftover gets mode 0600 even when it was written wider", async () => {
		const key = randomBytes(32);
		const next = randomBytes(32);
		write("secret.key", key);
		fs.writeFileSync(file("secret.key.next"), next, { mode: 0o644 });
		fs.chmodSync(file("secret.key.next"), 0o644);
		write("secret-key.check", seal(key, CHECK));
		fs.writeFileSync(file("secret-key.check.next"), seal(next, CHECK), { mode: 0o644 });
		fs.chmodSync(file("secret-key.check.next"), 0o644);
		await run(make(), fakeWalker([seal(next, { a: 1 })]));
		assert.equal(mode("secret.key"), 0o600);
		assert.equal(mode("secret-key.check"), 0o600);
	});

	it("an env key after the commit removes a leftover secret.key.next and never writes the key file", async () => {
		const oldKey = randomBytes(32);
		const next = randomBytes(32);
		write("secret-key.check", seal(oldKey, CHECK));
		write("secret-key.check.next", seal(next, CHECK));
		write("secret.key.next", next);
		await run(make({ SECRET_KEY: next.toString("base64") }), fakeWalker([seal(next, { a: 1 })]));
		assert.ok(!exists("secret.key.next"));
		assert.ok(!exists("secret.key"));
	});

	it("a rotation that crashed between the renames still finishes", async () => {
		const key = randomBytes(32);
		const next = randomBytes(32);
		write("secret.key", key);
		write("secret.key.next", next);
		write("secret-key.check", seal(next, CHECK));
		write("database.json", sealedDatabaseJson(next));
		const instanceKey = make();
		await run(instanceKey, fakeWalker([seal(next, { a: 1 })]));
		assert.ok(!exists("secret.key.next"));
		assert.deepEqual(fs.readFileSync(file("secret.key")), next);
		assert.deepEqual(instanceKey.current(), next);
	});

	it("leftovers after the commit with no sealed rows decide by database.json", async () => {
		const key = randomBytes(32);
		const next = randomBytes(32);
		write("secret.key", key);
		write("secret.key.next", next);
		write("secret-key.check", seal(key, CHECK));
		write("secret-key.check.next", seal(next, CHECK));
		write("database.json", sealedDatabaseJson(key));
		write("database.json.next", sealedDatabaseJson(next));
		// database.json (not .next) was already renamed in this case
		fs.renameSync(file("database.json.next"), file("database.json"));
		await run(make());
		assert.deepEqual(fs.readFileSync(file("secret.key")), next);
	});

	it("an env key recreated with the new key after the commit finishes the rotation", async () => {
		const oldKey = randomBytes(32);
		const next = randomBytes(32);
		write("secret-key.check", seal(oldKey, CHECK));
		write("secret-key.check.next", seal(next, CHECK));
		write("database.json", sealedDatabaseJson(oldKey));
		write("database.json.next", sealedDatabaseJson(next));
		const instanceKey = make({ SECRET_KEY: next.toString("base64") });
		await run(instanceKey, fakeWalker([seal(next, { a: 1 })]));
		assert.ok(!exists("secret-key.check.next"));
		assert.ok(!exists("database.json.next"));
		assert.ok(!exists("secret.key"));
		assert.deepEqual(boxOf(next).decrypt(fs.readFileSync(file("secret-key.check"), "utf8")), CHECK);
		assert.ok(log.lines.some(([, line]) => line === "Finished an interrupted key rotation"));
	});

	it("the old env key after the commit gets the rotation message and nothing is changed", async () => {
		const oldKey = randomBytes(32);
		const next = randomBytes(32);
		write("secret-key.check", seal(oldKey, CHECK));
		write("secret-key.check.next", seal(next, CHECK));
		write("database.json.next", sealedDatabaseJson(next));
		const message = await messageOf(
			run(make({ SECRET_KEY: oldKey.toString("base64") }), fakeWalker([seal(next, { a: 1 })])),
		);
		assert.equal(message, FINISHED_ENV);
		assert.ok(exists("secret-key.check.next"));
		assert.ok(exists("database.json.next"));
	});

	it("the real walker on SQLite: one sealed value under key A passes with key A and is refused with key B", async () => {
		const db = await migratedSqlite();
		try {
			await insert(db.knex, "setting", {
				id: "oidc",
				name: "oidc",
				description: "",
				value: "",
				meta: JSON.stringify({ client_secret: boxOf(keyA).encrypt({ secret: "fake" }) }),
			});
			const walker = { sampleSealed, openWith };
			const check = (key) => {
				write("secret.key", key);
				return checkInstanceKey({ knex: db.knex, instanceKey: make(), walker, fs, log });
			};
			await check(keyA);
			assert.deepEqual(boxOf(keyA).decrypt(fs.readFileSync(file("secret-key.check"), "utf8")), CHECK);
			fs.rmSync(file("secret-key.check"));
			fs.rmSync(file("secret.key"));
			write("secret.key", keyB);
			assert.match(
				await messageOf(checkInstanceKey({ knex: db.knex, instanceKey: make(), walker, fs, log })),
				REFUSAL_FILE,
			);
			assert.ok(!exists("secret-key.check"));
		} finally {
			await db.cleanup();
		}
	});

	it("a crash while writing the check file leaves no half-written check file", async () => {
		write("secret.key", randomBytes(32));
		const failing = {
			...fs,
			renameSync: () => {
				throw new Error("crash");
			},
		};
		const instanceKey = make();
		await assert.rejects(
			checkInstanceKey({ knex: {}, instanceKey, walker: fakeWalker(), fs: failing, log }),
			CRASH,
		);
		assert.ok(!exists("secret-key.check"));
	});
});
