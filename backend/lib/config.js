import crypto from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { global as logger } from "../logger.js";
import { chooseDatabase, DATABASE_FILE, unsealWith } from "./database/connection-file.js";
import { withErrorHint } from "./database/error-hint.js";
import { failingKnexConfig, knexConfigOf } from "./database/knex-config.js";
import { defaultInstanceKey } from "./instance-key.js";
import { rooted } from "./paths.js";
import { createRetryLog, knexLogOf } from "./retry-log.js";
import { createSecretBox } from "./secret-box.js";

// the startup retry (index.js) and knex's connection warnings share it: one full line per error, then short ones
const startupRetryLog = createRetryLog({ log: logger });

const keysFile = rooted("/data/npmpro/keys-ec.json");

let instance = null;

const SOURCE_TEXT = {
	env: "the DB_* environment variables",
	file: "/data/npmpro/database.json",
	default: "the default database file",
};
const ENGINE_TEXT = { sqlite: "SQLite", mysql: "MySQL/MariaDB", postgres: "PostgreSQL" };

// configure runs when the first module loads the models (before appStart): an invalid database.json must not throw
// here. It is logged once and every query fails with the same message, so the startup retry shows it until the file
// is deleted or renamed and NPMpro restarted. There is no fallback to SQLite.
// the boxes of the candidate keys of database.json: the current key, then the one of an interrupted rotation; resolved
// when the first password is opened, so a SQLite file or the env vars never need a key
const candidateBoxes = () => {
	defaultInstanceKey.resolve();
	return defaultInstanceKey.candidates().map((key) => createSecretBox({ forEncrypt: () => key, current: () => key }));
};

const keyRefusal = () => {
	const { source } = defaultInstanceKey.resolve();
	if (source === "none") {
		return `The instance key file ${defaultInstanceKey.keyFile} is missing and saved secrets exist. Put back the key file, or run secret-key.js forget to clear the saved secrets`;
	}
	const name = source === "SECRET_KEY" ? "SECRET_KEY" : defaultInstanceKey.keyFile;
	return `The instance key (${name}) cannot open the saved secrets. Put back the right key, or run secret-key.js forget to clear the secrets this key cannot open`;
};

// database.json is read once per process (the first call caches it in instance): a key file put back for a sealed
// password, or a changed database.json, takes effect only after the backend restarts (the container restart the docs
// name), not on the startup retry
const configure = () => {
	let chosen;
	try {
		chosen = chooseDatabase({
			env: process.env,
			exists: existsSync,
			read: (file) => readFileSync(file, "utf8"),
			unseal: unsealWith(candidateBoxes),
			refusal: keyRefusal,
		});
	} catch (error) {
		logger.error(error.message);
		return {
			database: {
				source: "invalid",
				connection: { engine: null },
				moved_at: null,
				moved_from: null,
				knex: failingKnexConfig(error),
			},
			keys: getKeys(),
		};
	}
	const { connection } = chosen;
	const where =
		connection.engine === "sqlite" ? connection.file : `${connection.host}:${connection.port}/${connection.name}`;
	if (chosen.source === "env" && existsSync(DATABASE_FILE)) {
		logger.info(`Ignoring ${DATABASE_FILE}: the connection comes from the DB_* environment variables`);
	}
	logger.info(`Using ${ENGINE_TEXT[connection.engine]} ${where} from ${SOURCE_TEXT[chosen.source]}`);
	return {
		database: {
			...chosen,
			knex: knexConfigOf(connection, {
				note: (line) => logger.warn(line),
				log: knexLogOf(startupRetryLog, (message) => logger.warn(withErrorHint(message))),
			}),
		},
		keys: getKeys(),
	};
};

const getKeys = () => {
	logger.info("Checking for keys file:", keysFile);
	if (!existsSync(keysFile)) {
		generateKeys();
	} else {
		logger.info("Keys file exists OK");
	}
	try {
		const rawData = readFileSync(keysFile, "utf8");
		return JSON.parse(rawData);
	} catch (err) {
		logger.error(`Could not read JWT key pair from config file: ${keysFile}`, err);
		process.exit(1);
	}
};

const generateKeys = () => {
	logger.info("Creating a new JWT key pair...");

	const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", {
		namedCurve: "P-521",
		publicKeyEncoding: {
			type: "spki",
			format: "pem",
		},
		privateKeyEncoding: {
			type: "pkcs8",
			format: "pem",
		},
	});

	try {
		writeFileSync(keysFile, JSON.stringify({ key: privateKey, pub: publicKey }, null, 2), { mode: 0o600 });
	} catch (err) {
		logger.error(`Could not write JWT key pair to config file: ${keysFile}: ${err.message}`);
		process.exit(1);
	}
	logger.info(`Wrote JWT key pair to config file: ${keysFile}`);
};

/**
 * @param {string} key
 * @returns {*}
 */
const configGet = (key) => {
	instance ??= configure();
	if (key && instance[key] !== undefined) return instance[key];
	return instance;
};

/** @returns {string} */
const getPublicKey = () => {
	instance ??= configure();
	return instance.keys.pub;
};

/** @returns {string} */
const getPrivateKey = () => {
	instance ??= configure();
	return instance.keys.key;
};

const engine = () => configGet("database").connection.engine;
const isSqlite = () => engine() === "sqlite";
const isPostgres = () => engine() === "postgres";

/**
 * The SQLite file in use, or null on MySQL/Postgres
 *
 * @returns {string|null}
 */
const sqliteFile = () => (isSqlite() ? configGet("database").connection.file : null);

/**
 * Where the connection comes from and what it is (with the password, for the database service only)
 *
 * @returns {{ source: string, connection: Object, moved_at: string|null, moved_from: Object|null }}
 */
const getDatabaseInfo = () => {
	const { source, connection, moved_at, moved_from } = configGet("database");
	return { source, connection, moved_at, moved_from };
};

export { configGet, getDatabaseInfo, getPrivateKey, getPublicKey, isPostgres, isSqlite, sqliteFile, startupRetryLog };
