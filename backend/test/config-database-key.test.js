import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";
import { fileURLToPath } from "node:url";
import { connectionFileOf } from "../lib/database/connection-file.js";
import { createSecretBox } from "../lib/secret-box.js";

// lib/config.js reads the instance key and database.json when it loads the first setting, so each case runs it in a
// child process on its own temporary root.
const BACKEND = path.dirname(fileURLToPath(new URL("./", import.meta.url)));
const roots = [];
const PASSWORD = "s3cret pass";
const postgres = {
	engine: "postgres",
	host: "db.lan",
	port: 5432,
	user: "npmpro",
	name: "npmpro",
	password: PASSWORD,
	ssl: { enabled: false },
};
const sealedWith = (key) => {
	const box = createSecretBox({ forEncrypt: () => key, current: () => key });
	return JSON.stringify(connectionFileOf(postgres, { seal: (password) => box.encrypt({ password }) }));
};

const CHILD = `
import { getDatabaseInfo, configGet } from "./lib/config.js";
const database = configGet("database");
let result;
try {
	result = { source: database.source, password: getDatabaseInfo().connection.password };
} catch (error) {
	result = { source: database.source, message: error.message };
}
if (result.source === "invalid") {
	try { database.knex.connection(); } catch (error) { result.message = error.message; }
}
process.stdout.write("RESULT:" + JSON.stringify(result));
`;

const run = async ({ fileKey, nextKey, envKey, sealKey }) => {
	const root = await mkdtemp(path.join(os.tmpdir(), "config-key-"));
	roots.push(root);
	const dataDir = path.join(root, "data", "npmpro");
	await mkdir(dataDir, { recursive: true });
	const keyFile = path.join(dataDir, "secret.key");
	if (fileKey) await writeFile(keyFile, fileKey);
	if (nextKey) await writeFile(`${keyFile}.next`, nextKey);
	await writeFile(path.join(dataDir, "database.json"), sealedWith(sealKey));
	const env = { PATH: process.env.PATH, NPMPRO_TEST_ROOT: root };
	if (envKey) env.SECRET_KEY = envKey.toString("base64");
	const out = execFileSync("node", ["--input-type=module", "-e", CHILD], { cwd: BACKEND, env, encoding: "utf8" });
	return { keyFile, ...JSON.parse(out.split("RESULT:")[1]) };
};

after(() => Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))));

it("a database.json sealed with the next key opens through the config", async () => {
	const [current, next] = [randomBytes(32), randomBytes(32)];
	const result = await run({ fileKey: current, nextKey: next, sealKey: next });
	assert.equal(result.source, "file");
	assert.equal(result.password, PASSWORD);
});

it("a database.json sealed with the current key opens through the config", async () => {
	const [current, next] = [randomBytes(32), randomBytes(32)];
	const result = await run({ fileKey: current, nextKey: next, sealKey: current });
	assert.equal(result.password, PASSWORD);
});

it("a key file that opens nothing gives the refusal with the file path, never the delete or rename text", async () => {
	const result = await run({ fileKey: randomBytes(32), nextKey: randomBytes(32), sealKey: randomBytes(32) });
	assert.equal(result.source, "invalid");
	assert.equal(
		result.message,
		`The instance key (${result.keyFile}) cannot open the saved secrets. Put back the right key, or run secret-key.js forget to clear the secrets this key cannot open`,
	);
	assert.equal(result.message.includes("Delete or rename"), false);
});

it("an env key that opens nothing gives the refusal naming SECRET_KEY", async () => {
	const result = await run({ envKey: randomBytes(32), sealKey: randomBytes(32) });
	assert.equal(
		result.message,
		"The instance key (SECRET_KEY) cannot open the saved secrets. Put back the right key, or run secret-key.js forget to clear the secrets this key cannot open",
	);
});

it("a missing key file with a sealed database.json gives the missing key text", async () => {
	const result = await run({ sealKey: randomBytes(32) });
	assert.equal(
		result.message,
		`The instance key file ${result.keyFile} is missing and saved secrets exist. Put back the key file, or run secret-key.js forget to clear the saved secrets`,
	);
});
