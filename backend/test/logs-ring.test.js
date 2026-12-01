import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRing } from "../lib/logs/ring.js";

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
});
