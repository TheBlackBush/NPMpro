import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";

const SCRIPT = path.join(import.meta.dirname, "../../rootfs/usr/local/bin/data-setup.sh");
const dirs = [];
after(() => Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))));

// the GoAccess block of data-setup.sh, run with sh on a temp /data
const block = async () => {
	const lines = (await readFile(SCRIPT, "utf8")).split("\n");
	const start = lines.indexOf('if [ "$GOA" = "true" ]; then');
	const end = lines.indexOf("fi", start);
	if (start < 0 || end < start) throw new Error("the GoAccess block is not in data-setup.sh");
	return lines.slice(start, end + 1).join("\n");
};
const dataFolder = async () => {
	const dir = await mkdtemp(path.join(os.tmpdir(), "goaccess-history-"));
	dirs.push(dir);
	await mkdir(path.join(dir, "goaccess"));
	return dir;
};
const run = async (dir, goa = "true") =>
	execFileSync("sh", ["-c", (await block()).replaceAll("/data/goaccess", path.join(dir, "goaccess"))], {
		env: { PATH: process.env.PATH, GOA: goa },
		stdio: "pipe",
	});

it("takes over the saved GoAccess statistics of a develop image once and keeps the originals", async () => {
	const dir = await dataFolder();
	const old = path.join(dir, "goaccess");
	await writeFile(path.join(old, "I32MTRQ.db"), "hits");
	await writeFile(path.join(old, "notes.txt"), "other");
	await writeFile(path.join(dir, "outside"), "secret");
	await symlink(path.join(dir, "outside"), path.join(old, "link.db"));
	await run(dir);
	assert.deepEqual(await readdir(path.join(old, "data")), ["I32MTRQ.db"]);
	assert.equal(await readFile(path.join(old, "data/I32MTRQ.db"), "utf8"), "hits");
	assert.equal(await readFile(path.join(old, "I32MTRQ.db"), "utf8"), "hits");

	// the next start leaves what NPMpro has collected since alone
	await writeFile(path.join(old, "data/I32MTRQ.db"), "newer");
	await run(dir);
	assert.equal(await readFile(path.join(old, "data/I32MTRQ.db"), "utf8"), "newer");
});

it("starts empty without saved statistics, and does nothing while GoAccess is off", async () => {
	const dir = await dataFolder();
	await run(dir, "false");
	assert.deepEqual(await readdir(path.join(dir, "goaccess")), []);
	await run(dir);
	assert.deepEqual((await readdir(path.join(dir, "goaccess"))).toSorted(), ["data", "geoip"]);
	assert.deepEqual(await readdir(path.join(dir, "goaccess/data")), []);
});
