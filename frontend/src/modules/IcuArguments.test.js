import assert from "node:assert/strict";
import { it } from "node:test";
import { argumentMismatches, icuArguments } from "./IcuArguments.js";

it("reads simple, typed and repeated arguments", () => {
	assert.deepEqual(icuArguments("Hello").all, []);
	assert.deepEqual(icuArguments("{b} and {a}, {a, number}").all, ["a", "b"]);
});

it("reads plural and select arguments with their nested ones, ignoring #", () => {
	const text = "{count, plural, one {# host on {name}} other {# hosts on {name}}}";
	assert.deepEqual(icuArguments(text).all, ["count", "name"]);
	assert.deepEqual(icuArguments("{kind, select, a {x {who}} other {y}}").all, ["kind", "who"]);
});

it("ignores quoted braces", () => {
	assert.deepEqual(icuArguments("Use '{name}' literally, {real}").all, ["real"]);
});

it("leaves out a name that only picks a plural branch from the shown ones", () => {
	assert.deepEqual(icuArguments("{names} {count, plural, one {is} other {are}}").shown, ["names"]);
});

it("lists the keys whose names differ from English", () => {
	const english = { a: "Show {event}, {time}", b: "Same {x}", c: "{n, plural, one {#} other {# on {h}}}" };
	const other = { a: "Zeige", b: "Gleich {x}", c: "{n, plural, one {#} other {#}}", extra: "{z}" };
	assert.deepEqual(argumentMismatches(english, other), [
		{ key: "a", expected: ["event", "time"], found: [] },
		{ key: "c", expected: ["h", "n"], found: ["n"] },
	]);
	const plural = { p: "{names} {count, plural, one {is} other {are}}" };
	assert.deepEqual(argumentMismatches(plural, { p: "{names}" }), []);
	assert.equal(argumentMismatches(plural, { p: "{names} {extra}" }).length, 1);
});
