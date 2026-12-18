import assert from "node:assert/strict";
import { it, mock } from "node:test";
import bcrypt from "bcryptjs";
import { fileHash, isPasswordHash, lockedHash } from "../lib/htpasswd.js";

const BCRYPT_05 = /^\$2[aby]\$05\$/u;
const ANY_BCRYPT = /^\$2/u;
const HASHES = [
	"$2a$05$x",
	"$2b$05$x",
	"$2y$05$x",
	"$apr1$salt$x",
	"$1$salt$x",
	"$5$salt$x",
	"$6$salt$x",
	"{SHA}abc",
	"{SSHA}abc",
];
const INJECTED = ["$2b$05$abc", "mallory:x"].join("\n");
const NOT_HASHES = ["", "bobpass", "$3$x", "x$2b$05$", "$2b$05$abc def", INJECTED, undefined, null, 5];
const BOOM = /boom/u;

it("isPasswordHash knows the htpasswd hash prefixes and nothing else", () => {
	assert.deepEqual(
		HASHES.filter((value) => !isPasswordHash(value)),
		[],
	);
	assert.deepEqual(
		NOT_HASHES.filter((value) => isPasswordHash(value)),
		[],
	);
});

it("lockedHash is one hash per process that no password matches", async () => {
	const first = await lockedHash();
	assert.equal(await lockedHash(), first);
	assert.match(first, BCRYPT_05);
	assert.equal(await bcrypt.compare("", first), false);
});

it("fileHash locks an empty password, keeps a hash and hashes a clear value", async () => {
	const hash = await bcrypt.hash("x", 5);
	const made = await fileHash("bobpass");
	assert.equal(await fileHash(""), await lockedHash());
	assert.equal(await fileHash(undefined), await lockedHash());
	assert.equal(await fileHash(hash), hash);
	assert.match(made, ANY_BCRYPT);
	assert.equal(await bcrypt.compare("bobpass", made), true);
});

it("a value with a newline is no hash and is hashed as clear text", async () => {
	const made = await fileHash(INJECTED);
	assert.equal(isPasswordHash(INJECTED), false);
	assert.equal(made.includes("\n"), false);
	assert.equal(await bcrypt.compare(INJECTED, made), true);
});

it("a failed lockedHash is not kept: the next call tries again", async () => {
	const spy = mock.method(bcrypt, "hash", () => Promise.reject(new Error("boom")));
	const fresh = await import(`../lib/htpasswd.js?fail=${Date.now()}`);
	await assert.rejects(fresh.lockedHash(), BOOM);
	spy.mock.restore();
	assert.match(await fresh.lockedHash(), BCRYPT_05);
});
