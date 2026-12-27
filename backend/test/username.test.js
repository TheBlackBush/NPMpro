import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { normalizeUsername } from "../lib/username.js";
import { getCompiledSchema } from "../schema/index.js";

// frontend/src/modules/Username.test.js runs the same cases
const { names } = JSON.parse(readFileSync(new URL("fixtures/username-cases.json", import.meta.url), "utf8"));

it("takes 2 to 32 letters, digits, dots, dashes and underscores, in lower case", () => {
	for (const [input, expected] of names) assert.equal(normalizeUsername(input), expected, JSON.stringify(input));
});

it("refuses what is not text", () => {
	for (const input of [undefined, null, 42, true, {}, ["jane"]]) assert.equal(normalizeUsername(input), null);
});

it("the schema of the user object takes the same names, and null or an empty text for none", async () => {
	const schema = await getCompiledSchema();
	const answer = schema.paths["/users"].post.responses["201"].content["application/json"].schema;
	const { pattern, type } = answer.properties.npmpro_username;
	const taken = new RegExp(pattern, "u");
	// the API trims a text before the check (lib/validator/api.js)
	for (const [input, expected] of names) {
		assert.equal(taken.test(input.trim()), expected !== null || input.trim() === "", JSON.stringify(input));
	}
	assert.deepEqual(type, ["string", "null"]);
});
