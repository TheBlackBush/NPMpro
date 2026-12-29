import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { normalizeUsername } from "./Username.js";

// backend/test/username.test.js runs the same cases
const { names } = JSON.parse(
	readFileSync(new URL("../../../backend/test/fixtures/username-cases.json", import.meta.url), "utf8"),
);

it("takes 2 to 32 letters, digits, dots, dashes and underscores, in lower case", () => {
	for (const [input, expected] of names) assert.equal(normalizeUsername(input), expected, JSON.stringify(input));
});

it("refuses what is not text", () => {
	for (const input of [undefined, null, 42, true]) assert.equal(normalizeUsername(input), null);
});
