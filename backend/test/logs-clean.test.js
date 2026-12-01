import assert from "node:assert/strict";
import { it } from "node:test";
import { cleanLine, LINE_MAX } from "../lib/logs/clean.js";

const SPLIT_MARK = /[\uD800-\uDBFF] \[cut\]$/u;

it("strips ANSI escapes and C0 controls except tab", () => {
	assert.equal(cleanLine("\u001b[31mred\u001b[0m\tok\u0000\u0007\r"), "red\tok");
});

it("cuts at LINE_MAX with a marker", () => {
	const out = cleanLine("a".repeat(LINE_MAX + 10));
	assert.equal(out.length, LINE_MAX + " [cut]".length);
	assert.ok(out.endsWith(" [cut]"));
});

it("keeps a line of exactly LINE_MAX", () => {
	assert.equal(cleanLine("a".repeat(LINE_MAX)).length, LINE_MAX);
});

it("never cuts inside a surrogate pair", () => {
	const out = cleanLine(`${"a".repeat(LINE_MAX - 1)}😀tail`);
	assert.ok(!SPLIT_MARK.test(out));
	assert.ok(out.endsWith(" [cut]"));
});
