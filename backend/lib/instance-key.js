import { randomBytes } from "node:crypto";
import nodeFs from "node:fs";
import path from "node:path";
import { global as logger } from "../logger.js";
import { keyIdOf as idOfKey } from "./key-id.js";
import { setInstanceKeySource } from "./logs/value-scrub.js";
import { rooted } from "./paths.js";

// A plain error with the same public shape as SecretBoxError (lib/secret-box.js), kept here so the two modules can
// import each other's data without a cycle.
class InstanceKeyError extends Error {
	name = "SecretBoxError";
	public = true;
	status = 400;
}

const ENV_KEY = /^[A-Za-z0-9+/]{43}=$/u;
const BAD_ENV_KEY =
	"The SECRET_KEY variable (or the file SECRET_KEY_FILE names) must be standard base64 of exactly 32 bytes (openssl rand -base64 32)";
const NOT_READY = "The instance key is not ready";
// link() errors of a file system without hard links
const NO_HARD_LINKS = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "EMLINK", "ENOSYS"]);

// the key of a SECRET_KEY text (standard base64 of exactly 32 bytes), or the refusal that names the variable
const parseKeyText = (text) => {
	const bytes = ENV_KEY.test(text) ? Buffer.from(text, "base64") : null;
	if (bytes?.length !== 32) throw new InstanceKeyError(BAD_ENV_KEY);
	return bytes;
};

// the id of a key (lib/key-id.js)
const keyIdOf = (key) => idOfKey(key);

/**
 * The one place that decides which key encrypts the saved secrets: SECRET_KEY, else the key file (NPMPRO_SECRET_KEY_FILE
 * or secret.key in the data folder, renamed from dns-credentials.key once), else none until forEncrypt creates one.
 *
 * @param   {Object}  options
 * @param   {Object}  options.env
 * @param   {String}  options.dataDir
 * @param   {Object}  options.fs   the node:fs sync subset
 * @param   {Object}  options.log  the logger
 * @returns {Object}
 */
const createInstanceKey = ({ env, dataDir, fs, log }) => {
	const keyFile = env.NPMPRO_SECRET_KEY_FILE || path.join(dataDir, "secret.key");
	const oldFile = path.join(dataDir, "dns-credentials.key");
	const checkFile = path.join(dataDir, "secret-key.check");
	const retiredDir = path.join(dataDir, "retired-keys");
	const nextFiles = {
		key: `${keyFile}.next`,
		check: `${checkFile}.next`,
		database: path.join(dataDir, "database.json.next"),
	};

	let resolved = null;
	let key = null;
	let checked = false;

	const readKeyFile = (file) => {
		let bytes;
		try {
			bytes = fs.readFileSync(file);
		} catch (err) {
			throw new InstanceKeyError(`Encryption key ${file} cannot be read`, { cause: err });
		}
		if (bytes.length !== 32) throw new InstanceKeyError(`Encryption key ${file} is invalid`);
		return bytes;
	};

	const fromEnv = () => {
		const bytes = parseKeyText(env.SECRET_KEY);
		if (fs.existsSync(keyFile)) {
			let fileKey = null;
			try {
				fileKey = readKeyFile(keyFile);
			} catch {
				log.warn(`SECRET_KEY is set, so the invalid key file ${keyFile} is ignored`);
			}
			if (fileKey?.equals(bytes)) {
				log.warn(
					`The SECRET_KEY variable is set and ${keyFile} holds the same key: delete the file so a copy of /data does not hold the key`,
				);
			}
		}
		return { source: "SECRET_KEY", path: null, key: bytes, next: null };
	};

	const settleNames = () => {
		if (env.NPMPRO_SECRET_KEY_FILE || !fs.existsSync(oldFile)) return;
		if (!fs.existsSync(keyFile)) {
			fs.renameSync(oldFile, keyFile);
			fs.chmodSync(keyFile, 0o600);
			log.info("Renamed the instance key dns-credentials.key to secret.key");
			return;
		}
		if (!fs.readFileSync(oldFile).equals(fs.readFileSync(keyFile))) {
			throw new InstanceKeyError(
				"Both /data/npmpro/secret.key and /data/npmpro/dns-credentials.key exist and hold different keys. Keep the right one and remove the other",
			);
		}
		fs.rmSync(oldFile);
	};

	const readNext = () => {
		if (!fs.existsSync(nextFiles.key)) return null;
		try {
			const bytes = fs.readFileSync(nextFiles.key);
			return bytes.length === 32 ? bytes : null;
		} catch {
			return null;
		}
	};

	const fromFile = () => {
		settleNames();
		if (!fs.existsSync(keyFile)) return { source: "none", path: null, key: null, next: null };
		return { source: "file", path: keyFile, key: readKeyFile(keyFile), next: readNext() };
	};

	const resolve = () => {
		// a missing key is looked up again on the next call (the start retry), so a key file put back is seen
		// after use() the cached result must name the key in use
		if (resolved?.key) return { ...resolved, key };
		const result = env.SECRET_KEY ? fromEnv() : fromFile();
		key = result.key;
		resolved = result;
		return result;
	};

	const current = () => {
		if (!resolved) throw new InstanceKeyError(NOT_READY);
		if (!key) throw new InstanceKeyError(`Encryption key ${keyFile} is missing`);
		return key;
	};

	// the keys a rotation retired, newest first (the stamp in a file name sorts by time); a file that is not 32 bytes is
	// skipped. Writing them is the rotation's job.
	const retiredKeys = () => {
		let names;
		try {
			names = fs.readdirSync(retiredDir);
		} catch {
			return [];
		}
		const found = [];
		for (const name of names
			.filter((entry) => entry.endsWith(".key"))
			.sort()
			.reverse()) {
			try {
				const bytes = fs.readFileSync(path.join(retiredDir, name));
				if (bytes.length === 32) found.push({ id: idOfKey(bytes), key: bytes, stamp: name.slice(0, -4) });
			} catch {
				// an unreadable file is skipped
			}
		}
		return found;
	};

	// a new install's key: written to a synced temporary file, then linked into place, which never replaces an existing
	// key file (EEXIST); a crash leaves no short key file behind, at most the temporary file
	const createKeyFile = (bytes) => {
		const folder = path.dirname(keyFile);
		const temporary = `${keyFile}.${process.pid}.tmp`;
		fs.mkdirSync(folder, { recursive: true });
		fs.rmSync(temporary, { force: true });
		try {
			const handle = fs.openSync(temporary, "wx", 0o600);
			try {
				fs.writeSync(handle, bytes);
				fs.fsyncSync(handle);
			} finally {
				fs.closeSync(handle);
			}
			try {
				fs.linkSync(temporary, keyFile);
			} catch (error) {
				if (!NO_HARD_LINKS.has(error.code)) throw error;
				// a file system without hard links: the file is written in place, still never over an existing one
				fs.writeFileSync(keyFile, bytes, { mode: 0o600, flag: "wx" });
			}
		} finally {
			fs.rmSync(temporary, { force: true });
		}
		const entry = fs.openSync(folder, "r");
		try {
			fs.fsyncSync(entry);
		} finally {
			fs.closeSync(entry);
		}
	};

	return {
		resolve,
		current,
		currentId: () => (key ? idOfKey(key) : null),
		retiredKeys,
		removeRetired: (stamp) => fs.rmSync(path.join(retiredDir, `${stamp}.key`), { force: true }),
		retiredDir,
		forEncrypt: () => {
			if (!resolved) throw new InstanceKeyError(NOT_READY);
			if (key) return key;
			if (checked || fs.existsSync(checkFile)) throw new InstanceKeyError(`Encryption key ${keyFile} is missing`);
			const created = randomBytes(32);
			createKeyFile(created);
			key = created;
			resolved = { ...resolved, source: "file", path: keyFile, key: created };
			return key;
		},
		candidates: () => {
			const own = current();
			const next = resolved.source === "file" ? readNext() : null;
			return next && !next.equals(own) ? [own, next] : [own];
		},
		use: (newKey) => {
			if (!resolved) throw new InstanceKeyError(NOT_READY);
			key = newKey;
		},
		// the key if it has resolved, else null; never creates or throws (the log scrub reads it)
		peek: () => key,
		markChecked: () => {
			checked = true;
		},
		keyFile,
		checkFile,
		nextFiles,
	};
};

const defaultInstanceKey = createInstanceKey({
	env: process.env,
	dataDir: rooted("/data/npmpro"),
	fs: nodeFs,
	log: logger,
});

setInstanceKeySource(() => defaultInstanceKey.peek());

export { createInstanceKey, defaultInstanceKey, InstanceKeyError, keyIdOf, parseKeyText };
