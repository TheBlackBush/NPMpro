import assert from "node:assert/strict";
import { it } from "node:test";
import { CHUNK_RELOAD_KEY, handlePreloadError, importOptional, isChunkLoadError, shouldReload } from "./ChunkReload.js";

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

it("the event handler reloads once, stores the time first and never sees (so never prevents) the event", () => {
	// a prevented event makes Vite resolve the import with undefined, which React's lazy turns into a TypeError
	// that no boundary knows; left alone, the import rejects with the real load error and the boundary shows Reload
	assert.equal(handlePreloadError.length, 0);
	const storage = fakeStorage();
	let reloads = 0;
	const reload = () => {
		assert.equal(storage.getItem(CHUNK_RELOAD_KEY), String(50_000 + reloads * 11_000));
		reloads++;
	};
	assert.equal(handlePreloadError(storage, reload, 50_000), true);
	assert.equal(storage.getItem(CHUNK_RELOAD_KEY), "50000");
	assert.equal(reloads, 1);
	assert.equal(handlePreloadError(storage, reload, 55_000), false);
	assert.equal(reloads, 1);
	assert.equal(handlePreloadError(storage, reload, 61_000), true);
	assert.equal(reloads, 2);
});

it("treats a stored value that is not a number as no earlier reload", () => {
	assert.equal(
		handlePreloadError(fakeStorage("x"), () => {}, 1),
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

it("the failure of an optional part never reloads the page, and its caller gets the error", async () => {
	let reloads = 0;
	const failure = () => handlePreloadError(fakeStorage(), () => reloads++, 50_000);
	await assert.rejects(
		importOptional(async () => {
			await null;
			assert.equal(failure(), false);
			throw new Error("gone");
		}),
		{ message: "gone" },
	);
	assert.equal(reloads, 0);
	assert.equal(await importOptional(async () => "part"), "part");
	// a page's own chunk reloads again afterwards
	assert.equal(failure(), true);
	assert.equal(reloads, 1);
});
