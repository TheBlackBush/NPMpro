import path from "node:path";
import { InstanceKeyError } from "./instance-key.js";
import { createSecretBox } from "./secret-box.js";

const CHECK_PAYLOAD = { npmpro: "key-check" };
const ROTATION_FINISHED =
	"The instance key (SECRET_KEY) cannot open the saved secrets: a key rotation finished. Set the SECRET_KEY variable to the new key and recreate the container";

const fixedBox = (key) => createSecretBox({ forEncrypt: () => key, current: () => key });

// the payload of a sealed text, or undefined when the key does not open it; the text and the key never leave here
const openText = (key, text) => {
	try {
		return fixedBox(key).decrypt(text);
	} catch {}
};

const readText = (fs, file) => {
	try {
		return fs.readFileSync(file, "utf8");
	} catch {
		return null;
	}
};

const opensCheck = (fs, file, key) => {
	const text = readText(fs, file);
	return text !== null && openText(key, text)?.npmpro === CHECK_PAYLOAD.npmpro;
};

// the sealed password of a database.json, or null for a file without one (SQLite) or one that is not readable JSON
const sealedPasswordOf = (fs, file) => {
	try {
		const { password } = JSON.parse(fs.readFileSync(file, "utf8"));
		return typeof password === "string" ? password : null;
	} catch {
		return null;
	}
};

// a crash never leaves half a file: the content goes to a temporary file (mode 0600), synced, given its owner (own, when
// root writes it for the backend), renamed into place, then the folder entry is synced
const writeAtomic = (fs, file, content, own) => {
	const temporary = `${file}.${process.pid}.tmp`;
	try {
		const handle = fs.openSync(temporary, "wx", 0o600);
		try {
			fs.writeSync(handle, content);
			fs.fsyncSync(handle);
		} finally {
			fs.closeSync(handle);
		}
		own?.(temporary);
		fs.renameSync(temporary, file);
	} catch (error) {
		fs.rmSync(temporary, { force: true });
		throw error;
	}
	const folder = fs.openSync(path.dirname(file), "r");
	try {
		fs.fsyncSync(folder);
	} finally {
		fs.closeSync(folder);
	}
};

/**
 * Phase 2 of the instance key: refuses to start with a key that cannot open the saved secrets, creates the key and the
 * check file of a new install, and finishes or discards an interrupted key rotation. The thrown texts never hold a key
 * or a value.
 *
 * @param   {Object}  options
 * @param   {Object}  options.knex
 * @param   {Object}  options.instanceKey  from lib/instance-key.js, resolved
 * @param   {Object}  options.walker       { sampleSealed(knex), openWith(key, text) }: at most one sealed text per entry
 * @param   {Object}  options.fs           the node:fs sync subset
 * @param   {Object}  options.log
 * @param   {Function} [options.own]   (file) => gives a file it writes its owner (the command runs this as root)
 * @returns {Promise<void>}
 */
const checkInstanceKey = async ({ knex, instanceKey, walker, fs, log, own }) => {
	const { source } = instanceKey.resolve();
	const { keyFile, checkFile, nextFiles } = instanceKey;
	const databaseFile = path.join(path.dirname(checkFile), "database.json");
	const fail = (message) => {
		throw new InstanceKeyError(message);
	};
	const refusal = () =>
		`The instance key (${source === "SECRET_KEY" ? "SECRET_KEY" : keyFile}) cannot open the saved secrets. Put back the right key, or run secret-key.js forget to clear the secrets this key cannot open`;
	const missing = () =>
		`The instance key file ${keyFile} is missing and saved secrets exist. Put back the key file, or run secret-key.js forget to clear the saved secrets`;
	// a check file shows a key was in use, but nothing sealed needs it: forget makes a new key and check file
	const missingNothingSaved = () =>
		`The instance key file ${keyFile} is missing. No saved secret needs it, but the check file ${checkFile} shows a key was in use: put back the key file, or run secret-key.js forget to make a new key`;

	const sample = (await walker.sampleSealed(knex)).map((item) => (typeof item === "string" ? item : item.value));
	const sampleOpens = (candidate) =>
		sample.some((text) => {
			try {
				walker.openWith(candidate, text);
				return true;
			} catch {
				return false;
			}
		});
	const databaseOpens = (candidate, file) => {
		const text = sealedPasswordOf(fs, file);
		return text !== null && openText(candidate, text) !== undefined;
	};
	const currentKey = () => {
		try {
			return instanceKey.current();
		} catch {
			return null;
		}
	};

	if (Object.values(nextFiles).some((file) => fs.existsSync(file))) {
		const key = currentKey();
		const candidates = key === null ? [] : instanceKey.candidates();
		// the key the interrupted rotation moves to: the one that opens the new check file; when the check file was
		// renamed already, the other candidate that opens the check file
		const newKey =
			candidates.find((candidate) => opensCheck(fs, nextFiles.check, candidate)) ??
			candidates.find((candidate) => !candidate.equals(key) && opensCheck(fs, checkFile, candidate)) ??
			null;
		// with nothing sealed in the database the commit is empty: the new database.json (if there is one) decides
		const committed =
			newKey !== null &&
			(sample.length > 0
				? sampleOpens(newKey)
				: sealedPasswordOf(fs, databaseFile) === null ||
					databaseOpens(newKey, databaseFile) ||
					databaseOpens(newKey, nextFiles.database));
		if (committed) {
			const renames = [
				[nextFiles.database, databaseFile],
				[nextFiles.check, checkFile],
			];
			// an env key never goes into /data
			if (source === "SECRET_KEY") fs.rmSync(nextFiles.key, { force: true });
			else renames.push([nextFiles.key, keyFile]);
			for (const [from, to] of renames) {
				if (fs.existsSync(from)) {
					fs.renameSync(from, to);
					fs.chmodSync(to, 0o600);
				}
			}
			instanceKey.use(newKey);
			log.info("Finished an interrupted key rotation");
			return;
		}
		if (sample.length > 0 && (key === null || !sampleOpens(key))) {
			// the leftovers stay: an old SECRET_KEY after a finished rotation is told to take the new key
			fail(source === "SECRET_KEY" ? ROTATION_FINISHED : refusal());
		}
		for (const file of Object.values(nextFiles)) fs.rmSync(file, { force: true });
		log.info("Removed the files of an unfinished key rotation");
	}

	let key = currentKey();
	const sealedDatabase = sealedPasswordOf(fs, databaseFile);
	if (fs.existsSync(checkFile)) {
		if (key === null) fail(sample.length > 0 || sealedDatabase !== null ? missing() : missingNothingSaved());
		if (!opensCheck(fs, checkFile, key)) fail(refusal());
		return;
	}

	if (key === null) {
		if (sample.length > 0 || sealedDatabase !== null) fail(missing());
		key = instanceKey.forEncrypt();
	} else if (sample.length > 0) {
		if (!instanceKey.candidates().some(sampleOpens)) fail(refusal());
	} else if (sealedDatabase !== null && openText(key, sealedDatabase) === undefined) {
		fail(refusal());
	}
	writeAtomic(fs, checkFile, fixedBox(key).encrypt(CHECK_PAYLOAD), own);
};

export { checkInstanceKey };
