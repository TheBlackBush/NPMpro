import assert from "node:assert/strict";
import { it } from "node:test";
import { camel } from "./CaseNames.js";

it("camelizes only an underscore followed by a lowercase letter", () => {
	assert.equal(camel("snake_case"), "snakeCase");
	assert.equal(camel("a-b"), "a-b");
	assert.equal(camel("a b"), "a b");
	assert.equal(camel("already"), "already");
	assert.equal(camel("_lead"), "Lead");
	assert.equal(camel("trail_"), "trail_");
	assert.equal(camel("a__b"), "a_B");
	assert.equal(camel("a_B"), "a_B");
	assert.equal(camel("x_y_z"), "xYZ");
	assert.equal(camel("alreadyCamel"), "alreadyCamel");
	assert.equal(camel("a_1"), "a_1");
	assert.equal(camel(""), "");
});

it("works as an Array.map callback", () => {
	assert.deepEqual(["a_b", "c_d"].map(camel), ["aB", "cD"]);
});
