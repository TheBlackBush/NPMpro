import assert from "node:assert/strict";
import { it } from "node:test";
import { changedPaths, fileStates, fullchainFiles, responseFiles } from "../lib/renewal-reload.js";

const missing = () => Promise.reject(Object.assign(new Error("missing"), { code: "ENOENT" }));
const fakeFs = (files, dirs = {}) => ({
	stat: (file) => (file in files ? Promise.resolve({ mtimeMs: files[file][0], size: files[file][1] }) : missing()),
	readdir: (dir) => (dir in dirs ? Promise.resolve(dirs[dir]) : missing()),
});
const CHAIN_4 = /\/data\/tls\/certbot\/live\/npm-4\/fullchain\.pem$/u;
const CHAIN_7 = /npm-7\/fullchain\.pem$/u;

it("fileStates holds mtime and size of each file and leaves missing ones out", async () => {
	const fs = fakeFs({ "/a": [10.5, 3], "/b": [20, 0] });
	const states = await fileStates(["/a", "/b", "/gone"], { fs });
	assert.deepEqual(
		[...states],
		[
			["/a", "10.5:3"],
			["/b", "20:0"],
		],
	);
});

it("changedPaths names added, removed and changed files only", () => {
	const before = new Map([
		["/same", "1:1"],
		["/changed", "1:1"],
		["/removed", "1:1"],
	]);
	const after = new Map([
		["/same", "1:1"],
		["/changed", "2:1"],
		["/added", "1:1"],
	]);
	assert.deepEqual(
		changedPaths(before, after).sort((a, b) => a.localeCompare(b)),
		["/added", "/changed", "/removed"],
	);
	assert.deepEqual(changedPaths(before, new Map(before)), []);
	assert.deepEqual(changedPaths(new Map(), new Map()), []);
});

it("responseFiles lists the .der files of the given kinds and skips a missing folder", async () => {
	const dirs = { "/live": ["npm-1.der", "npm-1", "README"], "/custom": ["npm-2.der"] };
	const fs = fakeFs({}, dirs);
	assert.deepEqual(await responseFiles(["acme", "custom"], { fs, dirs: { acme: "/live", custom: "/custom" } }), [
		"/live/npm-1.der",
		"/custom/npm-2.der",
	]);
	assert.deepEqual(await responseFiles(["acme"], { fs, dirs: { acme: "/none" } }), []);
});

it("fullchainFiles gives the live chain of each certificate id", () => {
	const files = fullchainFiles([4, 7]);
	assert.equal(files.length, 2);
	assert.match(files[0], CHAIN_4);
	assert.match(files[1], CHAIN_7);
});
