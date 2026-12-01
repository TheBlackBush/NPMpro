import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sseComment, sseEvent, sseRetry } from "../lib/logs/sse.js";

describe("sse framing", () => {
	it("writes the id line first, then event and one data line", () => {
		assert.equal(sseEvent("line", { raw: "a" }, "ab-1"), 'id: ab-1\nevent: line\ndata: {"raw":"a"}\n\n');
	});

	it("leaves out the id line without an id", () => {
		assert.equal(sseEvent("live", {}), "event: live\ndata: {}\n\n");
	});

	it("keeps newlines inside the data on one line", () => {
		const out = sseEvent("line", { raw: "a\nb\r\nc" });
		assert.equal(out, 'event: line\ndata: {"raw":"a\\nb\\r\\nc"}\n\n');
		assert.equal(out.split("\n").filter((l) => l.startsWith("data:")).length, 1);
	});

	it("writes comments and retry", () => {
		assert.equal(sseComment("hb"), ": hb\n\n");
		assert.equal(sseRetry(3000), "retry: 3000\n\n");
	});
});
