import { createHash, hkdfSync } from "node:crypto";

/**
 * The id of a key: the first 16 hex characters of the SHA-256 over HKDF(key, "npmpro-key-id"). It names a key in
 * backups without revealing it. Kept apart from lib/instance-key.js, which reads the data folder when it loads.
 *
 * @param   {Buffer} key
 * @returns {String}
 */
const keyIdOf = (key) =>
	createHash("sha256")
		.update(Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), "npmpro-key-id", 32)))
		.digest("hex")
		.slice(0, 16);

export { keyIdOf };
