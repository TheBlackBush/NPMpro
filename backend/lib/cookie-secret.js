import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { global as logger } from "../logger.js";
import { rooted } from "./paths.js";

const COOKIE_SECRET_FILE = "/data/npmpro/cookie-secret";

const newSecret = () => randomBytes(32).toString("hex");

/**
 * The stored secret, or an empty string when there is none yet (a missing or empty file)
 *
 * @param   {string}  file
 * @returns {string}
 */
const readStored = (file) => {
	try {
		return readFileSync(file, "utf8").trim();
	} catch (error) {
		if (error.code === "ENOENT") return "";
		throw error;
	}
};

/**
 * The secret that signs the session cookie of the web UI: COOKIE_SECRET when it is set, otherwise a random secret made
 * on the first start and kept in /data/npmpro/cookie-secret, so a restart, recreate or upgrade keeps everyone signed
 * in. When that file cannot be read or written the secret holds for this start only (the sessions end with the next
 * restart, as before the file existed), with a warning in the log.
 *
 * @param   {Object}    [options]
 * @param   {Object}    [options.env]   the environment (tests)
 * @param   {string}    [options.file]  the file of the stored secret (tests)
 * @param   {Function}  [options.warn]  where the warning goes (tests)
 * @returns {string}
 */
const cookieSecret = ({
	env = process.env,
	file = rooted(COOKIE_SECRET_FILE),
	warn = (line) => logger.warn(line),
} = {}) => {
	if (env.COOKIE_SECRET) return env.COOKIE_SECRET;
	try {
		const stored = readStored(file);
		if (stored) return stored;
		mkdirSync(path.dirname(file), { recursive: true });
		const created = newSecret();
		writeFileSync(file, `${created}\n`, { mode: 0o600 });
		return created;
	} catch (error) {
		warn(
			`The cookie secret cannot be kept in ${file} (${error.code ?? error.message}): users are signed out at the next restart unless COOKIE_SECRET is set`,
		);
		return newSecret();
	}
};

export { COOKIE_SECRET_FILE, cookieSecret };
