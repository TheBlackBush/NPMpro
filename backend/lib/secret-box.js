import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defaultInstanceKey, InstanceKeyError } from "./instance-key.js";

const algorithm = "aes-256-gcm";
const ivLength = 12;
const tagLength = 16;

// one error class for the box and the instance key module (it sets the name SecretBoxError)
const SecretBoxError = InstanceKeyError;

/**
 * A key source over one key file, for tests and tools that name their own file: the key is read on first use and the
 * file is created on the first encrypt.
 *
 * @param   {String}  keyFile
 * @returns {{forEncrypt: () => Buffer, current: () => Buffer}}
 */
const fileKeySource = (keyFile) => {
	let key = null;

	const loadKey = (create) => {
		if (key) return key;
		if (!existsSync(keyFile)) {
			if (!create) throw new SecretBoxError(`Encryption key ${keyFile} is missing`);
			mkdirSync(path.dirname(keyFile), { recursive: true });
			writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: "wx" });
		}
		try {
			key = readFileSync(keyFile);
		} catch (err) {
			throw new SecretBoxError(`Encryption key ${keyFile} cannot be read`, { cause: err });
		}
		if (key.length !== 32) throw new SecretBoxError(`Encryption key ${keyFile} is invalid`);
		return key;
	};

	return { forEncrypt: () => loadKey(true), current: () => loadKey(false) };
};

/**
 * Encrypts JSON values with AES-256-GCM. The box asks its key source on every call, so a switched key (use) takes
 * effect at once.
 *
 * @param   {String|{forEncrypt: () => Buffer, current: () => Buffer}}  keySource  a key file path or an instance key
 * @returns {{encrypt: (obj: Object) => String, decrypt: (text: String) => Object}}
 */
const createSecretBox = (keySource) => {
	const source = typeof keySource === "string" ? fileKeySource(keySource) : keySource;

	return {
		encrypt: (obj) => {
			const iv = randomBytes(ivLength);
			const cipher = createCipheriv(algorithm, source.forEncrypt(), iv, { authTagLength: tagLength });
			const data = Buffer.concat([cipher.update(JSON.stringify(obj), "utf8"), cipher.final()]);
			return ["v1", ...[iv, cipher.getAuthTag(), data].map((part) => part.toString("base64"))].join(":");
		},
		decrypt: (text) => {
			const parts = String(text).split(":");
			if (parts.length !== 4 || parts[0] !== "v1") throw new SecretBoxError("Unknown encrypted value format");
			const [iv, tag, data] = parts.slice(1).map((part) => Buffer.from(part, "base64"));
			if (iv.length !== ivLength || tag.length !== tagLength) {
				throw new SecretBoxError("Unknown encrypted value format");
			}
			const currentKey = source.current();
			let plain;
			try {
				const decipher = createDecipheriv(algorithm, currentKey, iv, { authTagLength: tagLength });
				decipher.setAuthTag(tag);
				plain = Buffer.concat([decipher.update(data), decipher.final()]);
			} catch (err) {
				throw new SecretBoxError("Encrypted value cannot be decrypted, it was saved with another key", {
					cause: err,
				});
			}
			try {
				return JSON.parse(plain.toString("utf8"));
			} catch (err) {
				throw new SecretBoxError("Encrypted value is corrupt", { cause: err });
			}
		},
	};
};

// The default box resolves the instance key on first use, so a caller that runs before the start-up phase (a model that
// loads early, a test) still gets the key; resolve is idempotent.
const lazyDefaultKey = {
	forEncrypt: () => {
		defaultInstanceKey.resolve();
		return defaultInstanceKey.forEncrypt();
	},
	current: () => {
		defaultInstanceKey.resolve();
		return defaultInstanceKey.current();
	},
};

const defaultSecretBox = createSecretBox(lazyDefaultKey);

export { createSecretBox, defaultSecretBox, SecretBoxError };
