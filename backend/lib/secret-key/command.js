import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { InstanceKeyError, parseKeyText } from "../instance-key.js";
import { checkInstanceKey } from "../instance-key-check.js";
import { keyIdOf } from "../key-id.js";
import { createSecretBox } from "../secret-box.js";
import { sealedValues } from "../value-registry.js";
import { forgetUnopenable, listSealed, openWith, resealAll, sampleSealed } from "./sealed-values.js";

// The secret-key.js command: status, rotate and forget for the instance key. The backend is stopped while the key or
// the saved values change (dinitctl, nginx keeps serving). Nothing here prints, logs or audits a key or a value: output
// holds names, counts, ids and paths. A rotation writes its backup and the retired key before the commit (the one
// database transaction); every rename after it is atomic, so the next start finishes or discards what a crash left
// (lib/instance-key-check.js).

const CHECK_PAYLOAD = { npmpro: "key-check" };
const USAGE = `usage: secret-key.js <action> [--yes]

	status        show the key source, the saved secrets it opens and the retired keys
	rotate        replace the key and re-seal every saved secret (SECRET_KEY: the new key is read from stdin)
	forget        clear the saved secrets the key cannot open (a lost key)

	--yes         do not ask (rotate with SECRET_KEY: instance backups that stop restoring; forget: the confirmation)`;
const STEPS = new Set([
	"stopped",
	"checked",
	"backed-up",
	"next-written",
	"committed",
	"renamed-database",
	"renamed-check",
	"renamed-key",
]);

// raised by the test hook NPMPRO_TEST_ROTATE_CRASH after a step: nothing is cleaned up, as after a killed process
class RotateCrash extends Error {
	name = "RotateCrash";
}

// an error with a text for the person running the command
class Refused extends Error {
	name = "Refused";
}

const fixedBox = (key) => createSecretBox({ forEncrypt: () => key, current: () => key });

/**
 * The service the command stops and starts: the backend under dinit (proven from docker exec as root).
 *
 * @param   {Function}  execFile  (command, args) => runs it, throws on a failure
 * @returns {{stop: Function, start: Function}}
 */
const createDinitService = (execFile = (command, args) => execFileSync(command, args, { stdio: "ignore" })) => {
	const act = (verb) => {
		try {
			execFile("dinitctl", [verb, "backend"]);
		} catch (error) {
			const text =
				verb === "stop"
					? `stop the backend first: dinitctl could not stop it (${error.message})`
					: `the backend could not be started: start it with dinitctl start backend (${error.message})`;
			throw new Refused(text, { cause: error });
		}
	};
	return { stop: () => act("stop"), start: () => act("start") };
};

const createLines = (stdin) => {
	const rl = createInterface({
		input: stdin,
		output: new Writable({ write: (_chunk, _encoding, callback) => callback() }),
		terminal: Boolean(stdin.isTTY),
	});
	const iterator = rl[Symbol.asyncIterator]();
	return { next: async () => (await iterator.next()).value, close: () => rl.close() };
};

const writeSynced = (fs, target, content) => {
	const handle = fs.openSync(target, "wx", 0o600);
	try {
		fs.writeSync(handle, content);
		fs.fsyncSync(handle);
	} finally {
		fs.closeSync(handle);
	}
};

const SOURCE_TEXT = {
	env: "the DB_* environment variables",
	file: "database.json",
	default: "the default database file",
	invalid: "an invalid database.json",
};
const DB_ENV_PREFIXES = ["DB_MYSQL", "DB_POSTGRES"];

const labelOf = (entry) => `${entry.store}.${entry.key}`;

const opensText = (key, text) => {
	try {
		return fixedBox(key).decrypt(text);
	} catch {}
};

/**
 * Runs one action of secret-key.js.
 *
 * @param   {Object}    context
 * @param   {String}    context.action      status, rotate or forget
 * @param   {String[]}  context.args        the flags (--yes)
 * @param   {Object}    context.stdin       a readable stream: the new key (rotate with SECRET_KEY), the answer of forget
 * @param   {Object}    context.stdout
 * @param   {Object}    context.stderr
 * @param   {Function}  context.knex        the database
 * @param   {Object}    context.instanceKey from lib/instance-key.js
 * @param   {Object}    context.service     { stop(), start() }
 * @param   {Object}    context.fs          the node:fs sync subset
 * @param   {Function}  context.now         () => Date
 * @param   {Object}    [context.backups]   { list() } the backup store, for the instance backups and their key state
 * @param   {String}    [context.backupDir] where the JSON backups go (/data/backups/database)
 * @param   {Object}    [context.database]  { connection, source } of the database the backend uses (shown, and checked
 *                                          against partial DB_* variables)
 * @param   {Object}    [context.env]       process.env
 * @returns {Promise<number>}  the exit code
 */
const runSecretKey = async (context) => {
	const {
		action,
		args = [],
		stdin,
		stdout,
		stderr,
		knex,
		instanceKey,
		service,
		fs,
		now,
		backups,
		backupDir,
		database,
	} = context;
	const env = context.env ?? process.env;
	const out = (text) => stdout.write(`${text}\n`);
	const err = (text) => stderr.write(`${text}\n`);
	const hidden = [];
	const hide = (text) => hidden.reduce((result, form) => result.split(form).join("[hidden]"), String(text));
	const remember = (key) => hidden.push(...[key.toString("base64"), key.toString("hex"), key.toString("latin1")]);
	const yes = args.includes("--yes");

	if (!["status", "rotate", "forget"].includes(action) || args.some((arg) => arg !== "--yes")) {
		err(USAGE);
		return 2;
	}

	const crashAt = (step) => {
		if (STEPS.has(step) && env.NPMPRO_TEST_ROOT && env.NPMPRO_TEST_ROTATE_CRASH === step) {
			throw new RotateCrash(`crash after ${step}`);
		}
	};

	const { checkFile, keyFile, nextFiles, retiredDir } = instanceKey;
	const dataDir = path.dirname(checkFile);
	const databaseFile = path.join(dataDir, "database.json");
	const stamp = now().toISOString().replaceAll(/[:.]/gu, "-");
	const nextList = () => Object.values(nextFiles);

	// what the command creates under /data belongs to the owner of the data folder (the PUID user), not to root: the
	// backend runs as that user and must read it after the command starts it again
	const own = (target) => {
		const { uid, gid } = fs.statSync(dataDir);
		fs.chownSync(target, uid, gid);
	};
	const writeOwned = (target, content) => {
		writeSynced(fs, target, content);
		own(target);
	};
	const writeAtomicOwned = (target, content) => {
		const temporary = `${target}.${process.pid}.tmp`;
		try {
			writeOwned(temporary, content);
			fs.renameSync(temporary, target);
		} catch (error) {
			fs.rmSync(temporary, { force: true });
			throw error;
		}
	};
	// a created file is only there after a power cut once its folder entry is synced as well
	const syncFolder = (folder) => {
		const handle = fs.openSync(folder, "r");
		try {
			fs.fsyncSync(handle);
		} finally {
			fs.closeSync(handle);
		}
	};
	const makeFolder = (folder, mode) => {
		fs.mkdirSync(folder, { recursive: true, ...(mode === undefined ? {} : { mode }) });
		if (mode !== undefined) fs.chmodSync(folder, mode);
		own(folder);
	};

	// the database the backend uses (the same environment), shown before anything is stopped
	const announceDatabase = () => {
		if (!database) return;
		const connection = database.connection ?? {};
		const where =
			connection.engine === "sqlite"
				? connection.file
				: `${connection.host}:${connection.port}/${connection.name}`;
		out(
			`Database: ${connection.engine ?? "none"} ${where} (from ${SOURCE_TEXT[database.source] ?? database.source})`,
		);
	};
	// DB_* variables that do not make a whole connection would make the backend use another database than this one
	const refusePartialDatabaseEnv = () => {
		if (!database || database.source === "env") return;
		for (const prefix of DB_ENV_PREFIXES) {
			const set = ["HOST", "USER", "NAME"].filter((name) => env[`${prefix}_${name}`]);
			if (set.length > 0 && set.length < 3) {
				throw new Refused(
					`The ${prefix}_* variables are only partly set (HOST, USER and NAME are all needed), so this command would act on another database than the backend. Set them all or none`,
				);
			}
		}
	};

	// database.json: absent, or its sealed password (null for a SQLite file), or unreadable
	const readDatabaseFile = () => {
		if (!fs.existsSync(databaseFile)) return { exists: false, content: null, password: null };
		try {
			const content = JSON.parse(fs.readFileSync(databaseFile, "utf8"));
			return { exists: true, content, password: typeof content.password === "string" ? content.password : null };
		} catch {
			return { exists: true, content: null, password: null };
		}
	};
	const databaseState = (key) => {
		const file = readDatabaseFile();
		if (!file.exists) return "none";
		if (file.content === null) return "unreadable";
		if (file.password === null) return "none";
		return key !== null && opensText(key, file.password) !== undefined ? "opens" : "does not open";
	};

	const sealedItems = async () => {
		const items = await listSealed(knex);
		return items.map((item) => ({ ...item, label: labelOf(item.entry) }));
	};
	const opensItem = (key, item) => {
		if (!item.value.startsWith("v1:")) return true;
		try {
			openWith(key, item.value);
			return true;
		} catch {
			return false;
		}
	};

	const writeJsonBackup = (key, items) => {
		makeFolder(backupDir);
		const file = path.join(backupDir, `secret-key-${stamp}.json`);
		const databasePassword = readDatabaseFile().password ?? null;
		const content = {
			version: 1,
			made: now().toISOString(),
			key_id: key === null ? null : keyIdOf(key),
			values: items.map(({ entry, id, value }) => ({
				store: entry.store,
				id,
				key: entry.key,
				ciphertext: value,
			})),
			database_json_password: databasePassword,
		};
		writeOwned(file, `${JSON.stringify(content, null, 2)}\n`);
		return file;
	};

	const stopBackend = async () => {
		try {
			await service.stop();
		} catch (error) {
			if (error instanceof Refused) throw error;
			throw new Refused(`stop the backend first: it could not be stopped (${error.message})`, { cause: error });
		}
	};
	const startBackend = async () => {
		await service.start();
	};

	const refuseLeftovers = () => {
		if (nextList().some((file) => fs.existsSync(file))) {
			throw new Refused(
				"The files of an interrupted key rotation exist. Restart the container so the start check finishes or discards it, then run this command again",
			);
		}
	};

	const status = async () => {
		const resolved = instanceKey.resolve();
		const key = resolved.key;
		announceDatabase();
		const sources = {
			SECRET_KEY: "SECRET_KEY",
			none: `none (no key file ${keyFile})`,
			file: `key file ${keyFile}`,
		};
		out(`Key source: ${sources[resolved.source]}`);
		if (key !== null) out(`Key id: ${keyIdOf(key)}`);
		const checkText = fs.existsSync(checkFile) ? fs.readFileSync(checkFile, "utf8") : null;
		let check = "missing";
		if (checkText !== null) {
			check =
				key !== null && opensText(key, checkText)?.npmpro === CHECK_PAYLOAD.npmpro ? "opens" : "does not open";
		}
		out(`Check value: ${check}`);
		let code = 0;
		try {
			const items = await sealedItems();
			out("Saved secrets:");
			for (const entry of sealedValues().filter(({ store }) => !store.startsWith("file:"))) {
				const mine = items.filter((item) => item.label === labelOf(entry));
				const open = key === null ? 0 : mine.filter((item) => opensItem(key, item)).length;
				out(`  ${labelOf(entry)}: ${mine.length} saved, ${open} open`);
			}
		} catch (error) {
			out("Saved secrets: the database cannot be read");
			err(`ERROR: ${hide(error.message)}`);
			code = 1;
		}
		out(`database.json: ${databaseState(key)}`);
		const retired = instanceKey.retiredKeys();
		if (retired.length === 0) out("Retired keys: none");
		else {
			out("Retired keys:");
			for (const item of retired) out(`  ${item.id} (${item.stamp})`);
		}
		if (backups) {
			const instance = (await backups.list()).filter((item) => item.instance_key);
			const count = (state) => instance.filter((item) => item.key === state).length;
			out(
				`Instance backups: ${count("current")} current, ${count("retired")} retired, ${count("unknown")} unknown`,
			);
		} else out("Instance backups: not listed");
		return code;
	};

	// finishes or discards the files of a rotation that stopped on an error: the start check decides from the database
	const settle = async () => {
		if (!nextList().some((file) => fs.existsSync(file))) return false;
		let finished = false;
		const log = {
			info: (message) => {
				if (message.startsWith("Finished")) finished = true;
			},
			warn: () => {},
		};
		try {
			// run as root: a check file it writes must belong to the backend's user like the rest
			await checkInstanceKey({ knex, instanceKey, walker: { sampleSealed, openWith }, fs, log, own });
		} catch (error) {
			// an old SECRET_KEY after a commit: the rotation happened
			if (String(error.message).includes("a key rotation finished")) finished = true;
		}
		return finished;
	};

	const rotate = async () => {
		const resolved = instanceKey.resolve();
		const oldKey = resolved.key;
		if (oldKey === null) throw new Refused("There is no instance key to rotate (the key file is missing)");
		remember(oldKey);
		const fromEnv = resolved.source === "SECRET_KEY";
		announceDatabase();
		refusePartialDatabaseEnv();
		refuseLeftovers();

		let newKey = null;
		if (fromEnv) {
			out("New instance key (standard base64 of 32 bytes, openssl rand -base64 32): ");
			const lines = createLines(stdin);
			const line = await lines.next();
			lines.close();
			if (line === undefined || line.trim() === "") {
				throw new Refused("Pass the new key on stdin as one line of standard base64 (openssl rand -base64 32)");
			}
			try {
				newKey = parseKeyText(line.trim());
			} catch (error) {
				throw new Refused(error.message);
			}
			remember(newKey);
			if (newKey.equals(oldKey)) throw new Refused("The new key is the same as the current key");
			const lost = backups
				? (await backups.list()).filter((item) => item.instance_key && item.key === "current")
				: [];
			if (lost.length > 0) {
				out("These instance backups will no longer restore on this instance:");
				for (const item of lost) out(`  ${item.name}`);
				if (!yes) throw new Refused("Run the command again with --yes to rotate anyway");
			}
		}

		await stopBackend();
		crashAt("stopped");
		try {
			// 2: the current key opens the check value, database.json and every saved secret
			const items = await sealedItems();
			if (
				fs.existsSync(checkFile) &&
				opensText(oldKey, fs.readFileSync(checkFile, "utf8"))?.npmpro !== CHECK_PAYLOAD.npmpro
			) {
				throw new Refused(
					"The current key does not open the check value: run forget first, or put back the right key",
				);
			}
			const state = databaseState(oldKey);
			if (state === "does not open" || state === "unreadable") {
				throw new Refused(
					"database.json cannot be opened with the current key: put back the right key or the DB_* variables before rotating",
				);
			}
			const closed = items.filter((item) => !opensItem(oldKey, item));
			if (closed.length > 0) {
				throw new Refused(
					`${closed.length} saved values cannot be opened with the current key (${[...new Set(closed.map((item) => item.label))].join(", ")}): run forget first`,
				);
			}
			crashAt("checked");

			// 3: the JSON backup and, for a key file, the retired key
			writeJsonBackup(oldKey, items);
			if (!fromEnv) {
				makeFolder(retiredDir, 0o700);
				writeOwned(path.join(retiredDir, `${stamp}.key`), oldKey);
			}
			crashAt("backed-up");

			// 4: the new key and the files the next start finishes from
			newKey ??= randomBytes(32);
			remember(newKey);
			if (!fromEnv) writeOwned(nextFiles.key, newKey);
			// database.json.next before the check file: a check file found on start always has its database file
			const file = readDatabaseFile();
			if (file.password !== null) {
				const { password } = fixedBox(oldKey).decrypt(file.password);
				const content = { ...file.content, password: fixedBox(newKey).encrypt({ password }) };
				writeOwned(nextFiles.database, `${JSON.stringify(content, null, 2)}\n`);
			}
			writeOwned(nextFiles.check, fixedBox(newKey).encrypt(CHECK_PAYLOAD));
			// the folder entries of everything written, before the commit
			for (const folder of new Set([dataDir, path.dirname(nextFiles.key), retiredDir, backupDir])) {
				if (fs.existsSync(folder)) syncFolder(folder);
			}
			crashAt("next-written");

			// 5: the commit
			await knex.transaction(async (trx) => {
				await resealAll(trx, oldKey, newKey);
			});
		} catch (error) {
			if (error instanceof RotateCrash) throw error;
			const finished = await settle();
			if (finished && fromEnv) {
				err(`ERROR: ${hide(error.message)}`);
				out(
					"The rotation had been committed and was finished. Set the SECRET_KEY variable (or its file) to the new key and recreate the container",
				);
				return 1;
			}
			if (finished) out("The rotation had been committed and was finished");
			await startBackend().catch((failure) => err(`ERROR: ${hide(failure.message)}`));
			throw error;
		}
		crashAt("committed");

		// 6: every rename is atomic; the database file first, the key file last. With SECRET_KEY the next files stay: the
		// start with the new key finishes them, and the old key is told that a rotation happened
		if (!fromEnv) {
			try {
				const rename = (from, to) => {
					if (fs.existsSync(from)) {
						fs.renameSync(from, to);
						fs.chmodSync(to, 0o600);
					}
				};
				rename(nextFiles.database, databaseFile);
				crashAt("renamed-database");
				rename(nextFiles.check, checkFile);
				crashAt("renamed-check");
				rename(nextFiles.key, keyFile);
				crashAt("renamed-key");
				for (const folder of new Set([dataDir, path.dirname(keyFile)])) syncFolder(folder);
				instanceKey.use(newKey);
			} catch (error) {
				if (error instanceof RotateCrash) throw error;
				// the values are re-sealed: the next start finishes the rotation from the next files
				out("The saved secrets were re-sealed; the next start finishes the rotation");
				await startBackend().catch((failure) => err(`ERROR: ${hide(failure.message)}`));
				throw error;
			}
		}

		// 7: the result
		if (fromEnv) {
			out("Rotated the saved secrets to the new key. The backend stays stopped.");
			out("Set the SECRET_KEY variable (or its file) to the new key and recreate the container");
			return 0;
		}
		await startBackend();
		out(`Rotated the instance key. The old key is kept in ${path.join(retiredDir, `${stamp}.key`)}`);
		return 0;
	};

	// a new key file for a lost key, owned like the rest; the key module reads it again
	const makeKeyFile = () => {
		fs.mkdirSync(path.dirname(keyFile), { recursive: true });
		const made = randomBytes(32);
		remember(made);
		writeOwned(keyFile, made);
		instanceKey.resolve();
		return made;
	};

	const forget = async () => {
		const resolved = instanceKey.resolve();
		let key = resolved.key;
		if (key !== null) remember(key);
		announceDatabase();
		refusePartialDatabaseEnv();
		refuseLeftovers();
		const state = databaseState(key);
		if (state === "does not open" || state === "unreadable") {
			throw new Refused(
				"database.json cannot be opened with the instance key, and forget cannot recreate a database password. Put back the right key, or set the DB_* variables and move database.json away",
			);
		}

		await stopBackend();
		let restart = true;
		try {
			const items = await sealedItems();
			const probe = key ?? randomBytes(32);
			// what would go: the same walk in a transaction that is rolled back
			const ROLLBACK = new Error("rollback");
			let preview = [];
			try {
				await knex.transaction(async (trx) => {
					preview = await forgetUnopenable(trx, probe);
					throw ROLLBACK;
				});
			} catch (error) {
				if (error !== ROLLBACK) throw error;
			}

			if (preview.length === 0) {
				// no saved secret at all and no key: the start check makes the key, unless a check file shows a key was in
				// use (the start check then refuses to make one), so the key and the check file are made here
				if (key === null && fs.existsSync(checkFile)) {
					key = makeKeyFile();
					writeAtomicOwned(checkFile, fixedBox(key).encrypt(CHECK_PAYLOAD));
					out(
						`Nothing to clear: no saved secret exists. Made a new key file ${keyFile} and the check file, so the next start passes`,
					);
				} else if (key === null) out("Nothing to clear: no saved secret exists");
				else {
					out("Nothing to clear: the key opens every saved secret");
					writeAtomicOwned(checkFile, fixedBox(key).encrypt(CHECK_PAYLOAD));
				}
				return 0;
			}
			out(`Clearing ${preview.length} values the key cannot open:`);
			const counts = {};
			for (const item of preview) counts[item.entry] = (counts[item.entry] ?? 0) + 1;
			for (const [entry, count] of Object.entries(counts)) {
				const users = preview
					.filter((item) => item.entry === entry && item.userId !== undefined)
					.map((item) => item.userId);
				out(`  ${entry}: ${count}${users.length > 0 ? ` (users: ${users.join(", ")})` : ""}`);
			}
			if (!yes) {
				out(`Type forget to clear ${preview.length} values`);
				const lines = createLines(stdin);
				const answer = await lines.next();
				lines.close();
				if (answer?.trim() !== "forget") {
					err("Nothing was changed");
					return 1;
				}
			}

			const backupFile = writeJsonBackup(key, items);
			key ??= makeKeyFile();
			let cleared;
			await knex.transaction(async (trx) => {
				cleared = await forgetUnopenable(trx, key);
				const forgot = {};
				for (const item of cleared) forgot[item.entry] = (forgot[item.entry] ?? 0) + 1;
				const users = cleared.filter((item) => item.userId !== undefined).map((item) => item.userId);
				const sqlite = String(knex.client?.config?.client ?? "").includes("sqlite");
				const stamped = sqlite ? knex.raw("datetime('now','localtime')") : knex.fn.now();
				await trx("audit_log").insert({
					created_on: stamped,
					modified_on: stamped,
					user_id: 0,
					object_type: "setting",
					object_id: 0,
					action: "updated",
					meta: JSON.stringify({
						id: "secret-key",
						forgot,
						...(users.length > 0 ? { totp_users: users } : {}),
					}),
				});
			});
			writeAtomicOwned(checkFile, fixedBox(key).encrypt(CHECK_PAYLOAD));
			out(`Cleared ${cleared.length} values. The values before are in ${backupFile}`);
			return 0;
		} catch (error) {
			if (error instanceof RotateCrash) restart = false;
			throw error;
		} finally {
			if (restart) await startBackend().catch((error) => err(`ERROR: ${hide(error.message)}`));
		}
	};

	try {
		if (action === "status") return await status();
		if (action === "rotate") return await rotate();
		return await forget();
	} catch (error) {
		if (error instanceof RotateCrash) throw error;
		err(
			`ERROR: ${hide(error instanceof Refused || error instanceof InstanceKeyError ? error.message : `${error.name}: ${error.message}`)}`,
		);
		return 1;
	}
};

export { createDinitService, Refused, RotateCrash, runSecretKey };
