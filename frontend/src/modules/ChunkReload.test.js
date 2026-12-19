import assert from "node:assert/strict";
import { it } from "node:test";
import { CHUNK_RELOAD_KEY, handlePreloadError, shouldReload } from "./ChunkReload.js";

it("reloads when there was no reload before, or the last one is 10 s old or older", () => {
	assert.equal(shouldReload(100_000, null), true);
	assert.equal(shouldReload(100_000, 95_000), false);
	assert.equal(shouldReload(100_000, 89_000), true);
	assert.equal(shouldReload(100_000, 90_000), true);
	assert.equal(shouldReload(100_000, 95_000, 3000), true);
});

const fakeStorage = (value) => {
	const data = new Map(value === undefined ? [] : [[CHUNK_RELOAD_KEY, value]]);
	return { getItem: (key) => data.get(key) ?? null, setItem: (key, v) => data.set(key, v) };
};

it("the event handler reloads once, stores the time first and keeps the error for the second failure", () => {
	const storage = fakeStorage();
	let prevented = 0;
	let reloads = 0;
	const event = { preventDefault: () => prevented++ };
	const reload = () => reloads++;
	assert.equal(handlePreloadError(event, storage, reload, 50_000), true);
	assert.equal(storage.getItem(CHUNK_RELOAD_KEY), "50000");
	assert.deepEqual([prevented, reloads], [1, 1]);
	assert.equal(handlePreloadError(event, storage, reload, 55_000), false);
	assert.deepEqual([prevented, reloads], [1, 1]);
	assert.equal(handlePreloadError(event, storage, reload, 61_000), true);
	assert.deepEqual([prevented, reloads], [2, 2]);
});

it("treats a stored value that is not a number as no earlier reload", () => {
	assert.equal(
		handlePreloadError({ preventDefault() {} }, fakeStorage("x"), () => {}, 1),
		true,
	);
});
