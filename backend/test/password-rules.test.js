import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { isSignInName } from "../lib/password-rules.js";

// shared with the frontend tests
const cases = JSON.parse(await readFile(path.join(import.meta.dirname, "fixtures", "sign-in-name-cases.json"), "utf8"));

describe("the sign-in name rule", () => {
	for (const { name, password, email, username, refused } of cases) {
		it(name, () => assert.equal(isSignInName(password, { email, username }), refused));
	}
});
