import assert from "node:assert/strict";
import { it } from "node:test";
import bcrypt from "bcryptjs";
import { fileHash, isPasswordHash, lockedHash } from "../lib/htpasswd.js";

it("isPasswordHash knows the htpasswd hash prefixes and nothing else", () => {
	for (const hash of [
		"$2a$05$x",
		"$2b$05$x",
		"$2y$05$x",
		"$apr1$salt$x",
		"$1$salt$x",
		"$5$salt$x",
		"$6$salt$x",
		"{SHA}abc",
		"{SSHA}abc",
	]) {
		assert.equal(isPasswordHash(hash), true, hash);
	}
	for (const value of ["", "bobpass", "$3$x", "x$2b$05$", undefined, null, 5]) {
		assert.equal(isPasswordHash(value), false, String(value));
	}
});

it("lockedHash is one hash per process that no password matches", async () => {
	const first = await lockedHash();
	assert.equal(await lockedHash(), first);
	assert.match(first, /^\$2[aby]\$05\$/u);
	assert.equal(await bcrypt.compare("", first), false);
});

it("fileHash locks an empty password, keeps a hash and hashes a clear value", async () => {
	assert.equal(await fileHash(""), await lockedHash());
	assert.equal(await fileHash(undefined), await lockedHash());
	const hash = await bcrypt.hash("x", 5);
	assert.equal(await fileHash(hash), hash);
	const made = await fileHash("bobpass");
	assert.match(made, /^\$2/u);
	assert.equal(await bcrypt.compare("bobpass", made), true);
});
