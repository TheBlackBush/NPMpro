import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRing, RING_MAX_BYTES, RING_SIZE } from "../lib/logs/ring.js";

const EPOCH = /^[0-9a-f]{8}$/u;

const fill = (ring, n) => {
	for (let i = 1; i <= n; i++) {
		ring.push(`line ${i}`);
	}
};

describe("createRing", () => {
	it("gives ids of epoch and a seq that starts at 1", () => {
		const ring = createRing(5);
		assert.match(ring.epoch, EPOCH);
		const first = ring.push("a");
		assert.equal(first.seq, 1);
		assert.equal(first.id, `${ring.epoch}-1`);
		assert.equal(first.raw, "a");
		assert.equal(ring.push("b").id, `${ring.epoch}-2`);
		assert.equal(ring.size, 5);
	});

	it("uses a different epoch per ring", () => {
		assert.notEqual(createRing().epoch, createRing().epoch);
	});

	it("wraps at its size and keeps the newest lines", () => {
		const ring = createRing(3);
		fill(ring, 5);
		assert.deepEqual(
			ring.last(10).map((e) => e.raw),
			["line 3", "line 4", "line 5"],
		);
		assert.deepEqual(
			ring.last(2).map((e) => e.raw),
			["line 4", "line 5"],
		);
		assert.deepEqual(ring.last(0), []);
	});

	it("last on an empty ring is empty", () => {
		assert.deepEqual(createRing(3).last(5), []);
	});

	it("after returns the lines after a known id", () => {
		const ring = createRing(10);
		fill(ring, 4);
		assert.deepEqual(
			ring.after(`${ring.epoch}-2`).map((e) => e.raw),
			["line 3", "line 4"],
		);
	});

	it("after the last id gives an empty list", () => {
		const ring = createRing(10);
		fill(ring, 4);
		assert.deepEqual(ring.after(`${ring.epoch}-4`), []);
		assert.deepEqual(createRing(3).after("whatever-0"), null);
	});

	it("after gives null for another epoch", () => {
		const ring = createRing(10);
		fill(ring, 4);
		assert.equal(ring.after("deadbeef-2"), null);
	});

	it("after gives null when the line after the id is no longer kept", () => {
		const ring = createRing(3);
		fill(ring, 6);
		assert.equal(ring.after(`${ring.epoch}-1`), null);
		assert.equal(ring.after(`${ring.epoch}-2`), null);
		assert.deepEqual(
			ring.after(`${ring.epoch}-3`).map((e) => e.raw),
			["line 4", "line 5", "line 6"],
		);
	});

	it("after gives null for malformed ids and ids from the future", () => {
		const ring = createRing(10);
		fill(ring, 4);
		for (const bad of [
			"abc",
			"x-",
			`${ring.epoch}-`,
			`${ring.epoch}-x`,
			`${ring.epoch}--1`,
			`${ring.epoch}-9`,
			"",
			undefined,
			5,
		]) {
			assert.equal(ring.after(bad), null, String(bad));
		}
	});

	it("exports the defaults", () => {
		assert.equal(RING_SIZE, 2000);
		assert.equal(RING_MAX_BYTES, 8388608);
		assert.equal(createRing().size, RING_SIZE);
	});

	it("drops the oldest lines when the byte cap is passed, below the line limit", () => {
		const ring = createRing(1000, 100);
		for (let i = 1; i <= 50; i++) {
			ring.push(`${String(i).padStart(2, "0")}${"x".repeat(18)}`);
		}
		const kept = ring.last(1000);
		assert.ok(kept.length <= 5 && kept.length > 0);
		assert.ok(kept.reduce((sum, e) => sum + e.raw.length, 0) <= 100);
		assert.equal(kept.at(-1).seq, 50);
	});

	it("resume after a byte-cap drop gives a gap, resume inside the kept lines works", () => {
		const ring = createRing(1000, 100);
		for (let i = 1; i <= 20; i++) {
			ring.push("x".repeat(20));
		}
		assert.equal(ring.after(`${ring.epoch}-3`), null);
		assert.equal(ring.after(`${ring.epoch}-14`), null);
		assert.deepEqual(
			ring.after(`${ring.epoch}-19`).map((e) => e.seq),
			[20],
		);
		assert.deepEqual(ring.after(`${ring.epoch}-20`), []);
	});

	it("keeps the newest line even when it alone passes the cap", () => {
		const ring = createRing(10, 5);
		ring.push("a");
		const big = ring.push("b".repeat(50));
		assert.deepEqual(ring.last(5), [big]);
	});
});
