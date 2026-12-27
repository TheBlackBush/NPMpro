import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { normalizeUsername } from "../lib/username.js";

// frontend/src/modules/Username.test.js runs the same cases
const { names } = JSON.parse(readFileSync(new URL("fixtures/username-cases.json", import.meta.url), "utf8"));

it("takes 2 to 32 letters, digits, dots, dashes and underscores, in lower case", () => {
	for (const [input, expected] of names) assert.equal(normalizeUsername(input), expected, JSON.stringify(input));
});

it("refuses what is not text", () => {
	for (const input of [undefined, null, 42, true, {}, ["jane"]]) assert.equal(normalizeUsername(input), null);
});
