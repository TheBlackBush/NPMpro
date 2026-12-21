import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { markSessionEnded, SESSION_ENDED_KEY, signingOut, takeSessionEnded } from "./SessionEnded.js";

const OFFLINE = /offline/u;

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

	it("does not set it for a 401 that comes while the user signs out", async () => {
		const storage = fakeStorage();
		let release;
		const request = new Promise((resolve) => {
			release = resolve;
		});
		const done = signingOut(() => request);
		// a request already in flight answers 401 after the server deleted the session, before the store is cleared
		assert.equal(markSessionEnded(true, true, storage), false);
		assert.equal(storage.getItem(SESSION_ENDED_KEY), null);
		release("ok");
		assert.equal(await done, "ok");
		assert.equal(markSessionEnded(true, true, storage), true);
	});

	it("ends the sign-out when its request fails", async () => {
		const storage = fakeStorage();
		await assert.rejects(
			signingOut(() => Promise.reject(new Error("offline"))),
			OFFLINE,
		);
		assert.equal(markSessionEnded(true, true, storage), true);
	});

	it("takes the flag once", () => {
		const storage = fakeStorage();
		markSessionEnded(true, true, storage);
		assert.equal(takeSessionEnded(storage), true);
		assert.equal(takeSessionEnded(storage), false);
	});
});
