import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, it } from "node:test";

// lib/certbot-orphans.js: renewal confs without a certificate row are moved out of the renewal folder.

const root = await mkdtemp(path.join(os.tmpdir(), "npmpro-orphans-"));
process.env.NPMPRO_TEST_ROOT = root;
const { moveOrphanLineages, ORPHAN_DIR } = await import("../lib/certbot-orphans.js");

const RENEWAL = path.join(root, "data/tls/certbot/renewal");
const ORPHANS = ORPHAN_DIR;
const MOVED_LINE =
	"Certbot lineage npm-2 has no certificate and is no longer renewed: its renewal file was moved to /data/tls/certbot/renewal-orphans/";
const FAILED_LINE = /\)$/u;
const now = () => new Date("2026-12-09T10:20:30Z");
const exists = (file) =>
	stat(file).then(
		() => true,
		() => false,
	);
const writeConf = (id) => writeFile(path.join(RENEWAL, `npm-${id}.conf`), `# ${id}\n`);
const recorder = () => {
	const lines = [];
	return { lines, log: { warn: (line) => lines.push(line), info: (line) => lines.push(line) } };
};
const run = (options) =>
	moveOrphanLineages({ knownIds: () => Promise.resolve([1]), paused: () => false, now, ...options });

beforeEach(async () => {
	const { rm } = await import("node:fs/promises");
	await rm(path.join(root, "data"), { recursive: true, force: true });
	await mkdir(RENEWAL, { recursive: true });
});

it("moves a conf without a row to renewal-orphans, logs once, and a second run is silent", async () => {
	await writeConf(1);
	await writeConf(2);
	const { lines, log } = recorder();
	const first = await run({ log });
	assert.deepEqual(first.moved, [2]);
	assert.equal(first.aborted, null);
	assert.equal(await exists(path.join(RENEWAL, "npm-2.conf")), false);
	assert.equal(await exists(path.join(RENEWAL, "npm-1.conf")), true);
	assert.equal(await exists(path.join(ORPHANS, "npm-2.conf")), true);
	assert.equal(((await stat(ORPHANS)).mode % 0o1000).toString(8), "700");
	assert.deepEqual(lines, [MOVED_LINE]);
	lines.length = 0;
	const second = await run({ log });
	assert.deepEqual(second.moved, []);
	assert.deepEqual(lines, []);
});

// the only test of this file with zero rows: that warning is given once per process
it("moves nothing and warns once per process when no certificate rows were read while confs exist", async () => {
	await writeConf(2);
	const { lines, log } = recorder();
	const result = await run({ log, knownIds: () => Promise.resolve([]) });
	assert.deepEqual(result.moved, []);
	assert.ok(result.aborted);
	assert.equal(await exists(path.join(RENEWAL, "npm-2.conf")), true);
	assert.deepEqual(lines, [
		"Orphan certbot lineages not checked: no certificate rows were read while renewal files exist",
	]);
	// later runs abort the same way without a line, also with another logger
	const again = recorder();
	for (const log2 of [log, again.log]) {
		const next = await run({ log: log2, knownIds: () => Promise.resolve([]) });
		assert.deepEqual(next.moved, []);
		assert.ok(next.aborted);
	}
	assert.equal(lines.length, 1);
	assert.deepEqual(again.lines, []);
	assert.equal(await exists(path.join(RENEWAL, "npm-2.conf")), true);
	// the other abort lines still come every run
	await run({ log, paused: () => true });
	await run({ log, paused: () => true });
	assert.equal(lines.filter((line) => line.endsWith("a restore or database move is running")).length, 2);
});

it("moves nothing and warns once when the certificate rows cannot be read", async () => {
	await writeConf(2);
	const { lines, log } = recorder();
	const result = await run({
		log,
		knownIds: () => Promise.reject(new Error("db down")),
	});
	assert.deepEqual(result.moved, []);
	assert.ok(result.aborted);
	assert.equal(await exists(path.join(RENEWAL, "npm-2.conf")), true);
	assert.deepEqual(lines, ["Orphan certbot lineages not checked: the certificate rows could not be read (db down)"]);
});

it("moves nothing and warns once while a restore or database move is running", async () => {
	await writeConf(2);
	const { lines, log } = recorder();
	const result = await run({ log, paused: () => true });
	assert.deepEqual(result.moved, []);
	assert.ok(result.aborted);
	assert.equal(await exists(path.join(RENEWAL, "npm-2.conf")), true);
	assert.deepEqual(lines, ["Orphan certbot lineages not checked: a restore or database move is running"]);
});

it("leaves names that are not a plain npm-<id>.conf file in renewal", async () => {
	for (const name of ["npm-1.conf.bak", "npm-01a.conf", "npm-.conf", "other.conf"]) {
		await writeFile(path.join(RENEWAL, name), "x\n");
	}
	await mkdir(path.join(RENEWAL, "npm-9.conf"));
	const { lines, log } = recorder();
	const result = await run({ log });
	assert.deepEqual(result, { moved: [], aborted: null });
	assert.deepEqual(lines, []);
	for (const name of ["npm-1.conf.bak", "npm-01a.conf", "npm-.conf", "other.conf", "npm-9.conf"]) {
		assert.equal(await exists(path.join(RENEWAL, name)), true, name);
	}
});

it("does nothing and says nothing when the renewal folder is missing", async () => {
	const { rm } = await import("node:fs/promises");
	await rm(RENEWAL, { recursive: true });
	const { lines, log } = recorder();
	assert.deepEqual(await run({ log }), { moved: [], aborted: null });
	assert.deepEqual(lines, []);
});

it("keeps an existing orphan file and stores the new one under a time stamped name", async () => {
	await mkdir(ORPHANS, { recursive: true });
	await writeFile(path.join(ORPHANS, "npm-2.conf"), "old\n");
	await writeConf(1);
	await writeConf(2);
	const { log } = recorder();
	const result = await run({ log });
	assert.deepEqual(result.moved, [2]);
	assert.equal(await readFile(path.join(ORPHANS, "npm-2.conf"), "utf8"), "old\n");
	assert.equal(await readFile(path.join(ORPHANS, "npm-2.conf.20261209102030"), "utf8"), "# 2\n");
});

it("carries on with the other orphans when one cannot be moved, and lists only the ones that moved", async () => {
	await mkdir(path.join(ORPHANS, "npm-2.conf.20261209102030"), { recursive: true });
	await writeFile(path.join(ORPHANS, "npm-2.conf"), "old\n");
	await writeConf(1);
	await writeConf(2);
	await writeConf(3);
	const { lines, log } = recorder();
	const result = await run({ log });
	assert.deepEqual(result, { moved: [3], aborted: null });
	assert.equal(await exists(path.join(RENEWAL, "npm-2.conf")), true);
	assert.equal(await exists(path.join(ORPHANS, "npm-3.conf")), true);
	assert.equal(lines.length, 2);
	assert.match(lines[0], FAILED_LINE);
	assert.ok(lines[0].startsWith("Certbot lineage npm-2 could not be moved to /data/tls/certbot/renewal-orphans/ ("));
	assert.equal(lines[1], MOVED_LINE.replace("npm-2", "npm-3"));
});
