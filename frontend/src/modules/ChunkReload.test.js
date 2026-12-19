import assert from "node:assert/strict";
import { it } from "node:test";
import { CHUNK_RELOAD_KEY, handlePreloadError, isChunkLoadError, shouldReload } from "./ChunkReload.js";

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

it("knows a failed dynamic import in Chrome, Firefox and Safari, and a ChunkLoadError", () => {
	assert.equal(
		isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: https://x/assets/A.js")),
		true,
	);
	assert.equal(
		isChunkLoadError(new TypeError("error loading dynamically imported module: https://x/assets/A.js")),
		true,
	);
	assert.equal(isChunkLoadError(new TypeError("Importing a module script failed.")), true);
	assert.equal(isChunkLoadError(new Error("Unable to preload CSS for /assets/a.css")), true);
	assert.equal(isChunkLoadError(Object.assign(new Error("x"), { name: "ChunkLoadError" })), true);
});

it("does not take a bug of a page for a load failure", () => {
	assert.equal(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'map')")), false);
	assert.equal(isChunkLoadError(new Error("Failed to fetch")), false);
	assert.equal(isChunkLoadError(new Error("boom")), false);
	assert.equal(isChunkLoadError(null), false);
	assert.equal(isChunkLoadError(undefined), false);
});
