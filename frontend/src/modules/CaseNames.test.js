import assert from "node:assert/strict";
import { it } from "node:test";
import { camel } from "./CaseNames.js";

// The body every one of the five former copies had
const former = (s) => s.replaceAll(/_(?<c>[a-z])/gu, (...m) => m.at(-1).c.toUpperCase());

const inputs = [
	"snake_case",
	"a-b",
	"a b",
	"already",
	"alreadyCamel",
	"_lead",
	"trail_",
	"a__b",
	"a_1",
	"a_B",
	"x_y_z",
	"",
];

it("gives the output the five former copies gave", () => {
	for (const input of inputs) assert.equal(camel(input), former(input), input);
});

it("camelizes only an underscore followed by a lowercase letter", () => {
	assert.equal(camel("snake_case"), "snakeCase");
	assert.equal(camel("a-b"), "a-b");
	assert.equal(camel("a b"), "a b");
	assert.equal(camel("already"), "already");
	assert.equal(camel("_lead"), "Lead");
	assert.equal(camel("trail_"), "trail_");
	assert.equal(camel("a_1"), "a_1");
	assert.equal(camel(""), "");
});

it("works as an Array.map callback", () => {
	assert.deepEqual(["a_b", "c_d"].map(camel), ["aB", "cD"]);
});
