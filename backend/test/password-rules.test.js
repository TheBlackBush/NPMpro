import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { isSignInName, isWeak, needsChange, ownWords } from "../lib/password-rules.js";

// shared with the frontend tests
const cases = JSON.parse(await readFile(path.join(import.meta.dirname, "fixtures", "sign-in-name-cases.json"), "utf8"));

describe("the sign-in name rule", () => {
	for (const { name, password, email, username, refused } of cases) {
		it(name, () => assert.equal(isSignInName(password, { email, username }), refused));
	}
});

describe("ownWords", () => {
	it("holds the account's words and their parts, each once, like the strength bar of the web UI", () => {
		assert.deepEqual(ownWords({ email: "jane.doe@example.com", username: "operator-7", name: "Jane Doe" }), [
			"jane.doe@example.com",
			"jane.doe",
			"operator-7",
			"Jane Doe",
			"JaneDoe",
			"Jane",
			"Doe",
			"operator",
			"npmpro",
		]);
		assert.deepEqual(ownWords({ email: null }), ["npmpro"]);
	});
});

describe("isWeak", () => {
	const account = { email: "jane.doe@example.com", username: "operator-7", name: "Jane Doe" };

	it("is true for a common or short guess", async () => {
		for (const password of ["password", "12345678", "qwertyuiop", "npmpro123"]) {
			assert.equal(await isWeak(password, account), true);
		}
	});

	it("is true for a password made of a part of the name", async () => {
		assert.equal(await isWeak("janedoe1990", account), true);
		assert.equal(await isWeak("blackwood1", { ...account, name: "Jonathan Blackwood" }), true);
	});

	it("is false for a long unrelated password", async () => {
		assert.equal(await isWeak("violet-anchor-mosaic-tundra-58", account), false);
	});

	it("counts the words of the account, each of them", async () => {
		const word = ["Xq7v", "Rm2k", "Lw9t"].join("");
		assert.equal(await isWeak(word, {}), false);
		for (const words of [{ email: `${word}@example.com` }, { username: word }, { name: word }]) {
			assert.equal(await isWeak(word, words), true, Object.keys(words)[0]);
		}
		assert.equal(await isWeak(`${word}@zk4.example`, {}), false);
		assert.equal(await isWeak(`${word}@zk4.example`, { email: `${word}@zk4.example` }), true);
	});

	it("needs no account", async () => {
		assert.equal(await isWeak("password", { email: null, username: null, name: null }), true);
	});
});

describe("needsChange", () => {
	it("is true for a sign-in name, however strong, and for a weak password", async () => {
		const email = "xq7vrm2klw9t.zk4@example.com";
		assert.equal(await needsChange(email, { email }), true);
		assert.equal(await needsChange("password", { email }), true);
		assert.equal(await needsChange("violet-anchor-mosaic-tundra-58", { email }), false);
	});
});
