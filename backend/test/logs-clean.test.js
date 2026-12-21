import assert from "node:assert/strict";
import { it } from "node:test";
import { cleanLine, cutLine, LINE_MAX } from "../lib/logs/clean.js";

const SPLIT_MARK = /[\uD800-\uDBFF] \[cut\]$/u;

it("strips ANSI escapes and C0 controls except tab", () => {
	// biome-ignore lint/security/noSecrets: a log line sample, not a secret
	assert.equal(cleanLine("\u001b[31mred\u001b[0m\tok\u0000\u0007\r"), "red\tok");
});

it("cuts at LINE_MAX with a marker", () => {
	const out = cleanLine("a".repeat(16384 + 10));
	assert.equal(out.length, 16384 + " [cut]".length);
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

it("the limit is 16 KiB", () => {
	assert.equal(LINE_MAX, 16384);
});

it("strips DEL", () => {
	assert.equal(cleanLine("a\u007fb"), "ab");
});

it("a line already cut by the redaction keeps its marker once", () => {
	const once = cleanLine(`${"a".repeat(LINE_MAX)} [cut]`);
	assert.equal(once, `${"a".repeat(LINE_MAX)} [cut]`);
});

it("cutting a cut line changes nothing, also when the cut stopped before a surrogate pair", () => {
	for (const text of [`${"a".repeat(LINE_MAX - 1)}😀b`, "a".repeat(LINE_MAX + 50), `${"a".repeat(LINE_MAX)} [cut]`]) {
		const once = cutLine(text);
		assert.equal(cutLine(once), once);
		assert.equal(cleanLine(once), once);
	}
	assert.equal(cutLine(`${"a".repeat(LINE_MAX - 1)}😀b`), `${"a".repeat(LINE_MAX - 1)} [cut]`);
});
