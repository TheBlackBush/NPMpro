import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, it } from "node:test";
import { gzipSync } from "node:zlib";
import { findLayout, targetOf } from "../lib/migration/old-layout.js";
import { readArchive } from "../lib/migration/read-archive.js";
import { readFolder } from "../lib/migration/read-folder.js";
import { LIMITS } from "../lib/migration/take-files.js";

// Hostile and odd archives. The tar blocks are written by hand: no tar program writes most of them.

let dir;
before(async () => {
	dir = await mkdtemp(path.join(os.tmpdir(), "migration-archive-"));
});
after(() => rm(dir, { recursive: true, force: true }));

// one ustar entry; type "0" file, "1" hard link, "2" symlink, "3" device, "5" folder
const entry = (name, content = "", { type = "0", link = "", size } = {}) => {
	const body = Buffer.from(content);
	const head = Buffer.alloc(512);
	head.write(name, 0, 100);
	head.write("0000644\0", 100);
	head.write("0000000\0", 108);
	head.write("0000000\0", 116);
	head.write(`${(size ?? body.length).toString(8).padStart(11, "0")}\0`, 124);
	head.write("00000000000\0", 136);
	head.write("        ", 148);
	head.write(type, 156);
	head.write(link, 157, 100);
	head.write("ustar\u000000", 257);
	const sum = head.reduce((total, byte) => total + byte, 0);
	head.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
	return Buffer.concat([head, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
};
const tarOf = (...parts) => Buffer.concat([...parts, Buffer.alloc(1024)]);

const run = async (bytes, options = {}) => {
	const name = randomBytes(6).toString("hex");
	const file = path.join(dir, `${name}.tar`);
	const stageDir = path.join(dir, name);
	await writeFile(file, bytes);
	await mkdir(stageDir);
	const result = await readArchive({ file, stageDir, ...options });
	return {
		result,
		stageDir,
		files: (await readdir(stageDir, { recursive: true, withFileTypes: true }))
			.filter((item) => item.isFile())
			.map((item) => path.relative(stageDir, path.join(item.parentPath, item.name)))
			.sort(),
	};
};
const code = (wanted) => (error) => error.code === wanted;
const DB = entry("data/database.sqlite", "db");

it("takes the known files only, from a plain and a gzip tar, whatever folder it starts with", async () => {
	for (const prefix of ["", "./", "/", "backup/npm/"]) {
		const tar = tarOf(
			entry(`${prefix}data/`, "", { type: "5" }),
			entry(`${prefix}data/database.sqlite`, "db"),
			entry(`${prefix}data/database.sqlite-wal`, "wal"),
			entry(`${prefix}data/keys.json`, "secret"),
			entry(`${prefix}data/logs/proxy-host-1_access.log`, "log"),
			entry(`${prefix}data/custom_ssl/npm-2/privkey.pem`, "key"),
			entry(`${prefix}data/nginx/custom/http.conf`, "# x"),
			entry(`${prefix}data/nginx/custom/server_proxy.sh`, "x"),
			entry(`${prefix}letsencrypt/archive/npm-1/cert1.pem`, "cert"),
			entry(`${prefix}letsencrypt/renewal-hooks/deploy/x.sh`, "x"),
			entry(`${prefix}letsencrypt/live/npm-1/cert.pem`, "", { type: "2", link: "../../archive/npm-1/cert1.pem" }),
		);
		for (const bytes of [tar, gzipSync(tar)]) {
			const { result, files } = await run(bytes);
			assert.deepEqual(result, { project: "npm", skippedLinks: 1 });
			assert.deepEqual(files, [
				"data/custom_nginx/http.conf",
				"data/tls/certbot/archive/npm-1/cert1.pem",
				"data/tls/custom/npm-2/privkey.pem",
				"db/database.sqlite",
				"db/database.sqlite-wal",
			]);
		}
	}
});

it("never writes a link, a device or a path outside the archive", async () => {
	const links = tarOf(
		DB,
		entry("data/custom_ssl/npm-1/privkey.pem", "", { type: "2", link: "/data/npmpro/secret.key" }),
		entry("data/custom_ssl/npm-2/privkey.pem", "", { type: "1", link: "data/database.sqlite" }),
		entry("data/custom_ssl/npm-3/privkey.pem", "", { type: "3" }),
	);
	const { result, files } = await run(links);
	assert.equal(result.skippedLinks, 3);
	assert.deepEqual(files, ["db/database.sqlite"]);
	for (const name of ["../x", "data/../../x", "data/custom_ssl/npm-1/../../../privkey.pem"]) {
		await assert.rejects(run(tarOf(DB, entry(name, "x"))), code("invalid-archive"));
	}
});

it("refuses a second file for one place, damaged data and another format", async () => {
	await assert.rejects(
		run(tarOf(DB, entry("data/nginx/custom/http.conf", "a"), entry("data/custom_nginx/http.conf", "b"))),
		code("invalid-archive"),
	);
	const packed = gzipSync(tarOf(DB, entry("data/nginx/custom/http.conf", randomBytes(4096))));
	await assert.rejects(run(packed.subarray(0, 900)), code("invalid-archive"));
	await assert.rejects(run(gzipSync(packed)), code("invalid-archive"));
	await assert.rejects(run(randomBytes(4096)), code("invalid-archive"));
	await assert.rejects(run(Buffer.alloc(0)), (error) => ["invalid-archive", "nothing-found"].includes(error.code));
});

it("holds the limits: entries, unpacked size, one file, the database and the free space", async () => {
	const custom = entry("data/nginx/custom/http.conf", "x".repeat(2000));
	await assert.rejects(run(tarOf(DB, custom), { limits: { ...LIMITS, entries: 1 } }), code("invalid-archive"));
	await assert.rejects(run(tarOf(DB, custom), { limits: { ...LIMITS, unpacked: 1000 } }), code("invalid-archive"));
	await assert.rejects(run(tarOf(DB, custom), { limits: { ...LIMITS, file: 1999 } }), code("too-large"));
	await assert.rejects(run(tarOf(DB), { limits: { ...LIMITS, database: 1 } }), code("too-large"));
	await assert.rejects(run(tarOf(DB), { free: async () => LIMITS.reserve }), code("no-space"));
	// zeros pack a thousandfold and more
	await assert.rejects(run(gzipSync(tarOf(DB, entry("x", Buffer.alloc(64 * 1024 ** 2))))), code("invalid-archive"));
});

it("a mounted folder: links are not followed, logs are not listed", async () => {
	const importDir = path.join(dir, "import");
	const stageDir = path.join(dir, "folder-stage");
	const outside = path.join(dir, "outside-secret.pem");
	await writeFile(outside, "secret");
	for (const folder of ["data/custom_ssl/npm-1", "data/logs", "data/nginx/custom", "letsencrypt/renewal"]) {
		await mkdir(path.join(importDir, folder), { recursive: true });
	}
	await mkdir(stageDir);
	await writeFile(path.join(importDir, "data/database.sqlite"), "db");
	await writeFile(path.join(importDir, "data/logs/a.log"), "log");
	await writeFile(path.join(importDir, "letsencrypt/renewal/npm-1.conf"), "conf");
	await symlink(outside, path.join(importDir, "data/custom_ssl/npm-1/privkey.pem"));
	await symlink("/etc", path.join(importDir, "data/custom_nginx"));
	assert.deepEqual(await readFolder({ importDir, stageDir }), { project: "npm", skippedLinks: 0 });
	const files = (await readdir(stageDir, { recursive: true })).filter((name) => path.extname(name) !== "").sort();
	assert.deepEqual(files, ["data/tls/certbot/renewal/npm-1.conf", "db/database.sqlite"]);
});

it("tells the projects apart and says what else it found", () => {
	const layout = (...paths) => findLayout(paths);
	assert.deepEqual(layout("database.sqlite"), {
		project: "npm",
		dataRoot: "",
		certbotRoot: null,
		database: "database.sqlite",
	});
	assert.equal(layout("a/npmplus/database.sqlite", "a/database.sqlite").project, "plus");
	assert.equal(
		targetOf(layout("npmplus/database.sqlite", "tls/certbot/renewal/npm-1.conf"), "tls/certbot/renewal/npm-1.conf"),
		"data/tls/certbot/renewal/npm-1.conf",
	);
	assert.throws(
		() => layout("data/npmpro/database.sqlite", "data/npmplus.backup-1/database.sqlite"),
		code("npmpro-data"),
	);
	assert.throws(() => layout("data/keys.json"), code("no-sqlite"));
	assert.throws(() => layout("photos/a.jpg"), code("nothing-found"));
	assert.throws(() => layout("a/database.sqlite", "b/database.sqlite"), code("several-found"));
});
