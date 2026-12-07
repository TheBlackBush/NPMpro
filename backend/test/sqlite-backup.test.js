import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { backupBeforeConversion, backupSqlite } from "../lib/database/sqlite-backup.js";

const START = Date.UTC(2026, 11, 7, 12, 0, 0);

const folder = async () => {
	const dir = await mkdtemp(path.join(os.tmpdir(), "npmpro-backup-"));
	let tick = 0;
	const lines = [];
	return {
		dir,
		lines,
		options: {
			dir,
			copy: (file) => writeFile(file, "copy"),
			log: { info: (line) => lines.push(line) },
			version: "20261023120000_dns_credentials.js",
			now: () => START + 1000 * tick++,
		},
		cleanup: () => rm(dir, { recursive: true, force: true }),
	};
};

it("keeps the newest five backups before migrations", async () => {
	const { dir, options, cleanup } = await folder();
	try {
		for (let start = 0; start < 7; start++) await backupSqlite({ ...options, reason: "1 migration(s)" });
		const names = (await readdir(dir)).sort();
		assert.equal(names.length, 5);
		assert.ok(names[0].includes("12-00-02"), names[0]);
	} finally {
		await cleanup();
	}
});

it("keeps the copy before the conversion through starts that fail again and again", async () => {
	const { dir, options, lines, cleanup } = await folder();
	try {
		// five failing starts, each before and after the conversion's end (a later migration that keeps failing)
		for (let start = 0; start < 5; start++) {
			await backupBeforeConversion({ ...options, reason: "the conversion" });
			await backupSqlite({ ...options, reason: "3 migration(s)" });
		}
		const names = await readdir(dir);
		const conversion = names.filter((name) => name.startsWith("develop-conversion-"));
		assert.equal(conversion.length, 1, names.join());
		assert.ok(conversion[0].includes("12-00-00"), conversion[0]);
		assert.equal(
			lines.filter((line) => line.includes("backed up to") && line.includes("the conversion")).length,
			1,
		);
	} finally {
		await cleanup();
	}
});

it("takes the copy before the conversion again when a copy failed half way", async () => {
	const { dir, options, cleanup } = await folder();
	try {
		const broken = async (file) => {
			await writeFile(file, "half");
			throw new Error("disk full");
		};
		await assert.rejects(backupBeforeConversion({ ...options, copy: broken, reason: "the conversion" }));
		assert.deepEqual(await readdir(dir), []);
		await backupBeforeConversion({ ...options, reason: "the conversion" });
		const names = await readdir(dir);
		assert.equal(names.length, 1, names.join());
		assert.equal(await readFile(path.join(dir, names[0]), "utf8"), "copy");
	} finally {
		await cleanup();
	}
});
