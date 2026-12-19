import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { markSessionEnded, SESSION_ENDED_KEY, takeSessionEnded } from "./SessionEnded.js";

const fakeStorage = () => {
	const data = new Map();
	return {
		getItem: (key) => data.get(key) ?? null,
		setItem: (key, value) => data.set(key, String(value)),
		removeItem: (key) => data.delete(key),
	};
};

describe("SessionEnded", () => {
	it("sets the flag when a stored session met a 401 that reloads", () => {
		const storage = fakeStorage();
		assert.equal(markSessionEnded(true, true, storage), true);
		assert.equal(storage.getItem(SESSION_ENDED_KEY), "1");
	});

	it("does not set it for a 401 without a stored session (a wrong password)", () => {
		const storage = fakeStorage();
		assert.equal(markSessionEnded(false, true, storage), false);
		assert.equal(storage.getItem(SESSION_ENDED_KEY), null);
	});

	it("does not set it when the page does not reload", () => {
		const storage = fakeStorage();
		assert.equal(markSessionEnded(true, false, storage), false);
		assert.equal(storage.getItem(SESSION_ENDED_KEY), null);
	});

	it("takes the flag once", () => {
		const storage = fakeStorage();
		markSessionEnded(true, true, storage);
		assert.equal(takeSessionEnded(storage), true);
		assert.equal(takeSessionEnded(storage), false);
	});
});
