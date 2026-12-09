import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { cookieSecret } from "../lib/cookie-secret.js";

const HEX_64 = /^[0-9a-f]{64}$/u;

const workFile = async () => path.join(await mkdtemp(path.join(tmpdir(), "cookie-secret-")), "npmpro", "cookie-secret");

it("takes COOKIE_SECRET when it is set and writes no file", async () => {
	const file = await workFile();
	assert.equal(cookieSecret({ env: { COOKIE_SECRET: "from-env" }, file }), "from-env");
	await assert.rejects(stat(file), { code: "ENOENT" });
});

it("creates a random secret once, readable only by its owner, and keeps it across starts", async () => {
	const file = await workFile();
	const first = cookieSecret({ env: {}, file });
	assert.match(first, HEX_64);
	assert.equal((await stat(file)).mode & 0o777, 0o600);
	assert.equal(cookieSecret({ env: {}, file }), first);
	assert.equal((await readFile(file, "utf8")).trim(), first);
});

it("replaces an empty stored secret", async () => {
	const file = await workFile();
	await mkdir(path.dirname(file), { recursive: true });
	await writeFile(file, "\n");
	const secret = cookieSecret({ env: {}, file });
	assert.match(secret, HEX_64);
	assert.equal(cookieSecret({ env: {}, file }), secret);
});

it("falls back to a secret for this start when the file cannot be used", async () => {
	const file = await workFile();
	// a folder where the file should be: neither readable nor writable as a file
	await mkdir(file, { recursive: true });
	const warnings = [];
	const warn = (line) => warnings.push(line);
	const first = cookieSecret({ env: {}, file, warn });
	const second = cookieSecret({ env: {}, file, warn });
	assert.match(first, HEX_64);
	assert.notEqual(first, second);
	assert.equal(warnings.length, 2);
	assert.match(warnings[0], /cookie-secret/u);
});
