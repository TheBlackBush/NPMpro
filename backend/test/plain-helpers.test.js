import assert from "node:assert/strict";
import nodeFs, { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { isPlainObject, pad, parseJson, readOrNull, readTextOrNull, safeText } from "../lib/plain-helpers.js";

describe("parseJson", () => {
	it("parses a JSON string and keeps anything else", () => {
		assert.deepEqual(parseJson('{"a":[1,2]}'), { a: [1, 2] });
		assert.equal(parseJson("12"), 12);
		assert.equal(parseJson("not json"), "not json");
		assert.equal(parseJson(""), "");
		assert.equal(parseJson(null), null);
		assert.equal(parseJson(undefined), undefined);
		const object = { a: 1 };
		assert.equal(parseJson(object), object);
		assert.equal(parseJson(5), 5);
	});
});

describe("safeText", () => {
	it("takes the message, else the value, cut to 200 characters", () => {
		assert.equal(safeText(new Error("boom")), "boom");
		assert.equal(safeText("plain"), "plain");
		assert.equal(safeText(null), "null");
		assert.equal(safeText(undefined), "undefined");
		assert.equal(safeText({ message: null }), "[object Object]");
		assert.equal(safeText(new Error("x".repeat(300))).length, 200);
	});
});

describe("file readers", () => {
	it("read a file, and answer null for a missing one", async () => {
		const dir = await mkdtemp(join(tmpdir(), "plain-"));
		try {
			const file = join(dir, "a.txt");
			await writeFile(file, "hello");
			assert.equal(await readTextOrNull(file), "hello");
			assert.equal(await readTextOrNull(join(dir, "none")), null);
			assert.equal(await readTextOrNull(dir), null);
			assert.equal(await readOrNull(nodeFs, file), "hello");
			assert.equal(await readOrNull(nodeFs, join(dir, "none")), null);
			await assert.rejects(readOrNull(nodeFs, dir), { code: "EISDIR" });
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

describe("isPlainObject", () => {
	it("is true for objects that are not null or arrays", () => {
		assert.equal(isPlainObject({}), true);
		assert.equal(isPlainObject(Object.create(null)), true);
		assert.equal(isPlainObject(new Date()), true);
		assert.equal(isPlainObject([]), false);
		assert.equal(isPlainObject(null), false);
		assert.equal(isPlainObject(undefined), false);
		assert.equal(isPlainObject("a"), false);
		assert.equal(isPlainObject(3), false);
	});
});

describe("pad", () => {
	it("pads to two characters", () => {
		assert.equal(pad(5), "05");
		assert.equal(pad(12), "12");
		assert.equal(pad(123), "123");
		assert.equal(pad("7"), "07");
		assert.equal(pad(0), "00");
	});
});
