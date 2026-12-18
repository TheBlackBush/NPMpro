import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { it } from "node:test";
import { changedPaths, fileStates, fullchainFiles, responseFiles } from "../lib/renewal-reload.js";

const failure = (code) => Promise.reject(Object.assign(new Error(code), { code }));
const fakeFs = (files, dirs = {}, broken = {}) => ({
	readFile: (file) => {
		if (file in broken) return failure(broken[file]);
		return file in files ? Promise.resolve(Buffer.from(files[file])) : failure("ENOENT");
	},
	readdir: (dir) => {
		if (dir in broken) return failure(broken[dir]);
		return dir in dirs ? Promise.resolve(dirs[dir]) : failure("ENOENT");
	},
});
const CHAIN_4 = /\/data\/tls\/certbot\/live\/npm-4\/fullchain\.pem$/u;
const CHAIN_7 = /npm-7\/fullchain\.pem$/u;
const sha = (text) => createHash("sha256").update(text).digest("hex");

it("fileStates holds the sha256 of each file and leaves missing ones out", async () => {
	const fs = fakeFs({ "/a": "one", "/b": "" });
	const states = await fileStates(["/a", "/b", "/gone"], { fs });
	assert.deepEqual(
		[...states],
		[
			["/a", sha("one")],
			["/b", sha("")],
		],
	);
});

it("fileStates gives the same state for the same bytes and another for other bytes", async () => {
	const first = await fileStates(["/a"], { fs: fakeFs({ "/a": "same" }) });
	assert.deepEqual(changedPaths(first, await fileStates(["/a"], { fs: fakeFs({ "/a": "same" }) })), []);
	assert.deepEqual(changedPaths(first, await fileStates(["/a"], { fs: fakeFs({ "/a": "other" }) })), ["/a"]);
});

it("fileStates and responseFiles throw an error that is not a missing file", async () => {
	await assert.rejects(fileStates(["/a"], { fs: fakeFs({}, {}, { "/a": "EACCES" }) }), { code: "EACCES" });
	await assert.rejects(
		responseFiles(["acme"], { fs: fakeFs({}, {}, { "/live": "EACCES" }), dirs: { acme: "/live" } }),
		{
			code: "EACCES",
		},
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
