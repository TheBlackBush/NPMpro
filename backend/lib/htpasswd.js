import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";

const HASH_PREFIX = /^(?:\$2[aby]?\$|\$apr1\$|\$1\$|\$5\$|\$6\$|\{SHA\}|\{SSHA\})/u;

const UNSAFE_CHAR = /[\s\p{Cc}]/u;

let locked = null;

// whitespace or control characters never belong to a hash: a newline would start a second line in the file
const isPasswordHash = (value) => typeof value === "string" && HASH_PREFIX.test(value) && !UNSAFE_CHAR.test(value);

// a readable bcrypt hash nothing matches: nginx keeps asking (401) instead of answering 500 for an unreadable line
const lockedHash = () => {
	locked ??= bcrypt.hash(randomBytes(32).toString("base64"), 5).catch((error) => {
		locked = null;
		throw error;
	});
	return locked;
};

const fileHash = async (password) => {
	if (!password) return await lockedHash();
	if (isPasswordHash(password)) return password;
	return await bcrypt.hash(password, 5);
};

export { fileHash, isPasswordHash, lockedHash };
