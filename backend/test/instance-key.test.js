import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { createInstanceKey, keyIdOf } from "../lib/instance-key.js";

const NOT_READY = /The instance key is not ready/u;
const MISSING = /is missing/u;
const HEX16 = /^[0-9a-f]{16}$/u;
const INVALID = /Encryption key .*secret\.key is invalid/u;

const logs = () => {
	const lines = [];
	return { lines, info: (m) => lines.push(["info", m]), warn: (m) => lines.push(["warn", m]) };
};

describe("instance key", () => {
	let dir;
	let log;
	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "instance-key-"));
		log = logs();
	});
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

	const make = (env = {}) => createInstanceKey({ env, dataDir: dir, fs, log });
	const write = (name, bytes = randomBytes(32), perm = 0o600) => {
		fs.writeFileSync(path.join(dir, name), bytes, { mode: perm });
		return bytes;
	};
	const permissions = (name) => fs.statSync(path.join(dir, name)).mode % 0o1000;

	it("is not ready before resolve", () => {
		const box = make();
		assert.throws(() => box.current(), NOT_READY);
		assert.throws(() => box.forEncrypt(), NOT_READY);
	});

	it("uses secret.key", () => {
		const bytes = write("secret.key");
		const box = make();
		const result = box.resolve();
		assert.equal(result.source, "file");
		assert.equal(result.path, path.join(dir, "secret.key"));
		assert.deepEqual(box.current(), bytes);
		assert.equal(box.keyFile, path.join(dir, "secret.key"));
		assert.equal(box.checkFile, path.join(dir, "secret-key.check"));
	});

	it("a missing key is not cached: a key file put back is seen by the next resolve", () => {
		const box = make();
		assert.equal(box.resolve().source, "none");
		const bytes = write("secret.key");
		assert.equal(box.resolve().source, "file");
		assert.deepEqual(box.current(), bytes);
	});

	it("a refused key file is not cached: a corrected file is seen by the next resolve", () => {
		write("secret.key", randomBytes(31));
		const box = make();
		assert.throws(() => box.resolve(), INVALID);
		const bytes = write("secret.key");
		box.resolve();
		assert.deepEqual(box.current(), bytes);
	});

	it("is idempotent once resolved", () => {
		const bytes = write("secret.key");
		const box = make();
		const first = box.resolve();
		fs.rmSync(path.join(dir, "secret.key"));
		assert.deepEqual(box.resolve(), first);
		assert.deepEqual(box.current(), bytes);
	});

	it("renames dns-credentials.key keeping bytes and mode 0600", () => {
		const bytes = write("dns-credentials.key", randomBytes(32), 0o644);
		const box = make();
		box.resolve();
		assert.equal(fs.existsSync(path.join(dir, "dns-credentials.key")), false);
		assert.deepEqual(fs.readFileSync(path.join(dir, "secret.key")), bytes);
		assert.equal(permissions("secret.key"), 0o600);
		assert.deepEqual(log.lines, [["info", "Renamed the instance key dns-credentials.key to secret.key"]]);
	});

	it("removes the old file when both hold equal bytes", () => {
		const bytes = write("secret.key");
		write("dns-credentials.key", bytes);
		const box = make();
		box.resolve();
		assert.equal(fs.existsSync(path.join(dir, "dns-credentials.key")), false);
		assert.deepEqual(box.current(), bytes);
	});

	it("refuses and touches nothing when both differ", () => {
		const a = write("secret.key");
		const b = write("dns-credentials.key");
		assert.throws(
			() => make().resolve(),
			(err) => {
				assert.equal(
					err.message,
					"Both /data/npmpro/secret.key and /data/npmpro/dns-credentials.key exist and hold different keys. Keep the right one and remove the other",
				);
				assert.equal(err.message.includes(a.toString("base64")), false);
				return true;
			},
		);
		assert.deepEqual(fs.readFileSync(path.join(dir, "secret.key")), a);
		assert.deepEqual(fs.readFileSync(path.join(dir, "dns-credentials.key")), b);
	});

	it("refuses a key file that is not 32 bytes", () => {
		write("secret.key", randomBytes(31));
		assert.throws(() => make().resolve(), INVALID);
	});

	it("never renames NPMPRO_SECRET_KEY_FILE", () => {
		const custom = path.join(dir, "custom.key");
		const bytes = randomBytes(32);
		fs.writeFileSync(custom, bytes);
		write("dns-credentials.key");
		const box = make({ NPMPRO_SECRET_KEY_FILE: custom });
		box.resolve();
		assert.deepEqual(box.current(), bytes);
		assert.equal(box.keyFile, custom);
		assert.equal(fs.existsSync(path.join(dir, "dns-credentials.key")), true);
		assert.equal(fs.existsSync(path.join(dir, "secret.key")), false);
	});

	it("has no key when nothing exists", () => {
		const box = make();
		assert.deepEqual(box.resolve(), { source: "none", path: null, key: null, next: null });
		assert.throws(() => box.current(), MISSING);
	});

	describe("SECRET_KEY", () => {
		const good = randomBytes(32);
		it("takes 32 bytes of standard base64", () => {
			const box = make({ SECRET_KEY: good.toString("base64") });
			const result = box.resolve();
			assert.equal(result.source, "SECRET_KEY");
			assert.equal(result.path, null);
			assert.deepEqual(box.current(), good);
			assert.deepEqual(box.candidates(), [good]);
		});

		const refused = {
			"31 bytes": randomBytes(31).toString("base64"),
			"33 bytes": randomBytes(33).toString("base64"),
			"url-safe": `${Buffer.from(Array.from({ length: 32 }, () => 0xfb)).toString("base64url")}=`,
			spaces: ` ${good.toString("base64")} `,
		};
		for (const [name, value] of Object.entries(refused)) {
			it(`refuses ${name} without showing the value`, () => {
				assert.throws(
					() => make({ SECRET_KEY: value }).resolve(),
					(err) => {
						assert.equal(
							err.message,
							"The SECRET_KEY variable (or the file SECRET_KEY_FILE names) must be standard base64 of exactly 32 bytes (openssl rand -base64 32)",
						);
						assert.equal(err.message.includes(value.trim()), false);
						return true;
					},
				);
			});
		}

		it("warns each start when the key file holds the same key", () => {
			write("secret.key", good);
			const box = make({ SECRET_KEY: good.toString("base64") });
			box.resolve();
			assert.deepEqual(log.lines, [
				[
					"warn",
					`The SECRET_KEY variable is set and ${path.join(dir, "secret.key")} holds the same key: delete the file so a copy of /data does not hold the key`,
				],
			]);
			assert.equal(log.lines[0][1].includes(good.toString("base64")), false);
			assert.equal(fs.existsSync(path.join(dir, "secret.key")), true);
		});

		it("ignores a key file that is not 32 bytes, with a warning that holds no key", () => {
			const file = path.join(dir, "secret.key");
			write("secret.key", randomBytes(31));
			const box = make({ SECRET_KEY: good.toString("base64") });
			assert.deepEqual(box.resolve().key, good);
			assert.deepEqual(log.lines, [["warn", `SECRET_KEY is set, so the invalid key file ${file} is ignored`]]);
			assert.equal(log.lines[0][1].includes(good.toString("base64")), false);
		});

		it("ignores a key file that cannot be read", () => {
			const file = path.join(dir, "secret.key");
			fs.mkdirSync(file);
			const box = make({ SECRET_KEY: good.toString("base64") });
			assert.deepEqual(box.resolve().key, good);
			assert.deepEqual(log.lines, [["warn", `SECRET_KEY is set, so the invalid key file ${file} is ignored`]]);
		});

		it("ignores a key file with another key", () => {
			write("secret.key");
			const box = make({ SECRET_KEY: good.toString("base64") });
			box.resolve();
			assert.deepEqual(box.current(), good);
			assert.deepEqual(log.lines, []);
		});
	});

	describe("forEncrypt", () => {
		it("creates secret.key once (0600) when there is no key and no check file", () => {
			const box = make();
			box.resolve();
			const key = box.forEncrypt();
			assert.equal(key.length, 32);
			assert.deepEqual(fs.readFileSync(path.join(dir, "secret.key")), key);
			assert.equal(permissions("secret.key"), 0o600);
			assert.equal(box.forEncrypt(), key);
			assert.deepEqual(box.current(), key);
			assert.equal(box.resolve().source, "file");
		});

		it("returns the existing key and creates nothing", () => {
			const bytes = write("secret.key");
			const box = make();
			box.resolve();
			assert.deepEqual(box.forEncrypt(), bytes);
		});

		it("never overwrites a key file that appears after resolve", () => {
			const box = make();
			box.resolve();
			const other = write("secret.key");
			assert.throws(() => box.forEncrypt(), { code: "EEXIST" });
			assert.deepEqual(fs.readFileSync(path.join(dir, "secret.key")), other);
			assert.deepEqual(fs.readdirSync(dir), ["secret.key"]);
		});

		it("writes a new key to a synced temporary file and links it into place, leaving no temporary file", () => {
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
				linkSync: (from, to) => {
					events.push(`link ${path.basename(from)} ${path.basename(to)}`);
					return fs.linkSync(from, to);
				},
				renameSync: (from, to) => {
					events.push(`rename ${path.basename(from)} ${path.basename(to)}`);
					return fs.renameSync(from, to);
				},
			};
			const box = createInstanceKey({ env: {}, dataDir: dir, fs: recording, log });
			box.resolve();
			const key = box.forEncrypt();
			const temporary = `secret.key.${process.pid}.tmp`;
			assert.deepEqual(events.slice(0, 2), [`fsync ${temporary}`, `link ${temporary} secret.key`]);
			assert.ok(!events.some((event) => event.startsWith("rename ")));
			assert.deepEqual(fs.readdirSync(dir), ["secret.key"]);
			assert.deepEqual(fs.readFileSync(path.join(dir, "secret.key")), key);
			assert.equal(permissions("secret.key"), 0o600);
		});

		it("writes the key in place on a file system without hard links, and still never over an existing file", () => {
			const noLinks = {
				...fs,
				linkSync: () => {
					throw Object.assign(new Error("not supported"), { code: "ENOTSUP" });
				},
			};
			const box = createInstanceKey({ env: {}, dataDir: dir, fs: noLinks, log });
			box.resolve();
			const key = box.forEncrypt();
			assert.deepEqual(fs.readFileSync(path.join(dir, "secret.key")), key);
			assert.equal(permissions("secret.key"), 0o600);
			assert.deepEqual(fs.readdirSync(dir), ["secret.key"]);
			const later = createInstanceKey({ env: {}, dataDir: path.join(dir, "other"), fs: noLinks, log });
			later.resolve();
			fs.mkdirSync(path.join(dir, "other"));
			const other = randomBytes(32);
			fs.writeFileSync(path.join(dir, "other", "secret.key"), other);
			assert.throws(() => later.forEncrypt(), { code: "EEXIST" });
			assert.deepEqual(fs.readFileSync(path.join(dir, "other", "secret.key")), other);
		});

		it("creates no key after markChecked()", () => {
			const box = make();
			box.resolve();
			box.markChecked();
			assert.throws(() => box.forEncrypt(), MISSING);
			assert.equal(fs.existsSync(path.join(dir, "secret.key")), false);
		});

		it("creates no key when a check file exists", () => {
			write("secret-key.check", "sealed");
			const box = make();
			box.resolve();
			assert.throws(() => box.forEncrypt(), MISSING);
			assert.equal(fs.existsSync(path.join(dir, "secret.key")), false);
		});

		it("creates the key where NPMPRO_SECRET_KEY_FILE points", () => {
			const custom = path.join(dir, "sub", "custom.key");
			const box = make({ NPMPRO_SECRET_KEY_FILE: custom });
			box.resolve();
			assert.deepEqual(box.forEncrypt(), fs.readFileSync(custom));
		});
	});

	describe("candidates and use", () => {
		it("lists current and next for a file key", () => {
			const bytes = write("secret.key");
			const next = write("secret.key.next");
			const box = make();
			const result = box.resolve();
			assert.deepEqual(result.next, next);
			assert.deepEqual(box.candidates(), [bytes, next]);
			assert.equal(box.nextFiles.key, path.join(dir, "secret.key.next"));
			assert.equal(box.nextFiles.check, path.join(dir, "secret-key.check.next"));
			assert.equal(box.nextFiles.database, path.join(dir, "database.json.next"));
		});

		it("lists only the current key without a next file", () => {
			const bytes = write("secret.key");
			const box = make();
			box.resolve();
			assert.deepEqual(box.candidates(), [bytes]);
		});

		it("use switches the in-process key", () => {
			write("secret.key");
			const box = make();
			box.resolve();
			const fresh = randomBytes(32);
			box.use(fresh);
			assert.deepEqual(box.current(), fresh);
			assert.deepEqual(box.forEncrypt(), fresh);
		});
	});

	it("keyIdOf is 16 hex characters and pinned", () => {
		const id = keyIdOf(Buffer.alloc(32, 1));
		assert.match(id, HEX16);
		assert.equal(id, "0f852ce0027c8e9c");
		assert.notEqual(keyIdOf(Buffer.alloc(32, 2)), id);
	});

	describe("retired keys", () => {
		const retire = (name, bytes = randomBytes(32)) => {
			fs.mkdirSync(path.join(dir, "retired-keys"), { recursive: true, mode: 0o700 });
			fs.writeFileSync(path.join(dir, "retired-keys", name), bytes, { mode: 0o600 });
			return bytes;
		};

		it("are none without the folder", () => {
			const box = make();
			assert.deepEqual(box.retiredKeys(), []);
			assert.equal(box.currentId(), null);
		});

		it("are read newest first with their id and stamp, and a bad file is skipped", () => {
			const older = retire("2026-12-01T10-00-00-000Z.key");
			const newer = retire("2026-12-03T10-00-00-000Z.key");
			retire("2026-12-04T10-00-00-000Z.key", randomBytes(31));
			retire("notes.txt");
			const box = make();
			assert.deepEqual(
				box.retiredKeys().map(({ id, key, stamp }) => ({ id, key, stamp })),
				[
					{ id: keyIdOf(newer), key: newer, stamp: "2026-12-03T10-00-00-000Z" },
					{ id: keyIdOf(older), key: older, stamp: "2026-12-01T10-00-00-000Z" },
				],
			);
		});

		it("removeRetired deletes the file of a stamp, and a missing one is fine", () => {
			retire("a.key");
			const box = make();
			box.removeRetired("a");
			box.removeRetired("a");
			assert.deepEqual(box.retiredKeys(), []);
		});

		it("currentId names the key in use", () => {
			const bytes = write("secret.key");
			const box = make();
			box.resolve();
			assert.equal(box.currentId(), keyIdOf(bytes));
		});
	});
});
