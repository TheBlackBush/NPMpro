import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	chmod,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	readlink,
	rename,
	rm,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { after, before, it } from "node:test";
import { gzipSync } from "node:zlib";
import { findLayout, selectFiles, targetOf } from "../lib/migration/old-layout.js";
import { readArchive } from "../lib/migration/read-archive.js";
import { readFolder } from "../lib/migration/read-folder.js";
import { createTaker, LIMITS } from "../lib/migration/take-files.js";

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
			assert.deepEqual(result, { project: "npm", skippedLinks: 1, older: [] });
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

it("refuses the same path twice, damaged data and another format", async () => {
	await assert.rejects(
		run(tarOf(DB, entry("data/custom_nginx/http.conf", "a"), entry("./data/custom_nginx/http.conf", "b"))),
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
	assert.deepEqual(await readFolder({ importDir, stageDir }), { project: "npm", skippedLinks: 2, older: [] });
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

const INSTANCE = /INSTANCE/u;
const eof = (bytes) => bytes.subarray(0, bytes.length - 1024);
const longName = (name) => entry("././@LongLink", `${name}\0`, { type: "L" });

it("refuses long names and too many bytes of names", async () => {
	const long = (length) => tarOf(DB, longName(`data/logs/${"a".repeat(length)}`), entry("short", "x"));
	await run(long(4000));
	await assert.rejects(run(long(4100)), code("invalid-archive"));
	await assert.rejects(run(long(70_000)), code("invalid-archive"));
	await assert.rejects(
		run(tarOf(DB, entry("data/logs/a", "x")), { limits: { ...LIMITS, paths: 30 } }),
		code("invalid-archive"),
	);
});

it("refuses a repeated path before anything is written, and a plain tar without its end", async () => {
	const big = entry("data/database.sqlite", "x".repeat(4000));
	const name = randomBytes(6).toString("hex");
	const file = path.join(dir, `${name}.tar`);
	const stageDir = path.join(dir, name);
	await writeFile(file, tarOf(big, entry("data/database.sqlite", "db")));
	await mkdir(stageDir);
	await assert.rejects(readArchive({ file, stageDir }), code("invalid-archive"));
	assert.deepEqual(await readdir(stageDir), []);
	const cut = eof(tarOf(DB, entry("data/nginx/custom/http.conf", "a")));
	await assert.rejects(run(cut), code("invalid-archive"));
	await assert.rejects(run(gzipSync(cut)), code("invalid-archive"));
});

it("counts every unpacked byte, also the ones no entry declares", async () => {
	const limits = { ...LIMITS, plain: 1024 ** 2 };
	const padding = randomBytes(2 * 1024 ** 2);
	await assert.rejects(run(gzipSync(Buffer.concat([tarOf(DB), padding])), { limits }), code("invalid-archive"));
});

it("says which wanted file is packed as a sparse or contiguous entry", async () => {
	const contiguous = entry("data/database.sqlite", "db", { type: "7" });
	await assert.rejects(
		run(tarOf(contiguous)),
		(error) => error.code === "unsupported-entry" && error.details === "data/database.sqlite",
	);
	await assert.rejects(
		run(tarOf(DB, entry("data/custom_ssl/npm-1/privkey.pem", "k", { type: "7" }))),
		code("unsupported-entry"),
	);
	// an unwanted one is only skipped
	await run(tarOf(DB, entry("data/logs/a.log", "k", { type: "7" })));
	const source = path.join(dir, "sparse");
	await mkdir(path.join(source, "data"), { recursive: true });
	execFileSync("truncate", ["-s", "1M", path.join(source, "data/database.sqlite")]);
	for (const format of ["gnu", "posix"]) {
		const packed = execFileSync("tar", ["-S", `--format=${format}`, "-C", source, "-cz", "data"]);
		await assert.rejects(run(packed), code("unsupported-entry"), format);
	}
});

it("a full disk is named as one", async () => {
	const taker = createTaker({ stageDir: path.join(dir, "full") });
	const full = new Readable({
		read() {
			this.destroy(Object.assign(new Error("no space left"), { code: "ENOSPC", syscall: "write" }));
		},
	});
	await assert.rejects(taker.write("data/x", full), code("no-space"));
});

it("the newer of an old and a new name wins, certificates by their folder", async () => {
	const tar = tarOf(
		DB,
		entry("data/nginx/custom/http.conf", "old"),
		entry("data/custom_nginx/http.conf", "new"),
		entry("data/nginx/custom/stream.conf", "only old"),
		entry("data/nginx/default_www/index.html", "old"),
		entry("data/html/index.html", "new"),
		entry("data/custom_ssl/npm-1/privkey.pem", "old"),
		entry("data/custom_ssl/npm-1/chain.pem", "old"),
		entry("data/tls/custom/npm-1/privkey.pem", "new"),
		entry("data/custom_ssl/npm-2/privkey.pem", "only old"),
	);
	const { result, stageDir, files } = await run(tar);
	assert.deepEqual(result.older, [
		"custom_ssl/npm-1/chain.pem",
		"custom_ssl/npm-1/privkey.pem",
		"nginx/custom/http.conf",
		"nginx/default_www/index.html",
	]);
	assert.deepEqual(files, [
		"data/custom_nginx/http.conf",
		"data/custom_nginx/stream.conf",
		"data/public/html/index.html",
		"data/tls/custom/npm-1/privkey.pem",
		"data/tls/custom/npm-2/privkey.pem",
		"db/database.sqlite",
	]);
	for (const rel of [
		"data/custom_nginx/http.conf",
		"data/public/html/index.html",
		"data/tls/custom/npm-1/privkey.pem",
	]) {
		assert.equal(await readFile(path.join(stageDir, rel), "utf8"), "new", rel);
	}
});

it("a folder called letsencrypt above the data does not hide the custom certificates", () => {
	const paths = [
		"letsencrypt/data/database.sqlite",
		"letsencrypt/data/custom_ssl/npm-1/privkey.pem",
		"letsencrypt/letsencrypt/renewal/npm-2.conf",
	];
	const layout = findLayout(paths);
	assert.equal(layout.certbotRoot, "letsencrypt/letsencrypt");
	assert.deepEqual(
		[...selectFiles(layout, paths).targets.values()].sort((a, b) => a.localeCompare(b)),
		["data/tls/certbot/renewal/npm-2.conf", "data/tls/custom/npm-1/privkey.pem", "db/database.sqlite"],
	);
	assert.equal(targetOf(layout, paths[1]), "data/tls/custom/npm-1/privkey.pem");
});

it("keeps the modes of the stage private", async () => {
	const { stageDir } = await run(tarOf(DB, entry("data/custom_nginx/a/b.conf", "x")));
	assert.equal((await stat(path.join(stageDir, "data/custom_nginx/a"))).mode % 0o1000, 0o700);
	assert.equal((await stat(path.join(stageDir, "data/custom_nginx/a/b.conf"))).mode % 0o1000, 0o600);
});

const mounted = async (files) => {
	const importDir = await mkdtemp(path.join(dir, "mounted-"));
	const stageDir = await mkdtemp(path.join(dir, "mounted-stage-"));
	for (const [rel, text] of Object.entries({ "data/database.sqlite": "db", ...files })) {
		await mkdir(path.dirname(path.join(importDir, rel)), { recursive: true });
		await writeFile(path.join(importDir, rel), text);
	}
	return { importDir, stageDir };
};
const openBelow = async (folder) => {
	const fds = await readdir("/proc/self/fd");
	const targets = await Promise.all(fds.map((fd) => readlink(`/proc/self/fd/${fd}`).catch(() => "")));
	return targets.filter((target) => target.startsWith(`${folder}/`));
};
const staged = async (stageDir) =>
	(await readdir(stageDir, { recursive: true, withFileTypes: true })).filter((item) => item.isFile());

it("a refused folder leaves no file open", async () => {
	const { importDir, stageDir } = await mounted({});
	// a file where the stage wants a folder: the write is refused before it owns the handle
	await writeFile(path.join(stageDir, "db"), "in the way");
	await assert.rejects(readFolder({ importDir, stageDir }));
	assert.deepEqual(await openBelow(importDir), []);
});

it("a mounted folder: a root that is a link is not entered", async () => {
	const { importDir, stageDir } = await mounted({});
	const outside = await mkdtemp(path.join(dir, "outside-"));
	await mkdir(path.join(outside, "renewal"));
	await writeFile(path.join(outside, "renewal/npm-1.conf"), "outside");
	await symlink(outside, path.join(importDir, "letsencrypt"));
	assert.equal((await readFolder({ importDir, stageDir })).skippedLinks, 1);
	assert.equal((await staged(stageDir)).length, 1);
});

it("a mounted folder that changes while it is read is refused", async () => {
	for (const change of ["link", "gone"]) {
		const { importDir, stageDir } = await mounted({ "data/custom_nginx/x/secret.conf": "listed" });
		const outside = await mkdtemp(path.join(dir, "outside-"));
		await writeFile(path.join(outside, "secret.conf"), "INSTANCE KEY");
		const free = async () => {
			await rename(path.join(importDir, "data/custom_nginx/x"), path.join(importDir, "moved"));
			if (change === "link") await symlink(outside, path.join(importDir, "data/custom_nginx/x"));
			return 1024 ** 4;
		};
		await assert.rejects(readFolder({ importDir, stageDir, free }), code("folder-changed"), change);
		for (const item of await staged(stageDir)) {
			assert.doesNotMatch(await readFile(path.join(item.parentPath, item.name), "utf8"), INSTANCE);
		}
		assert.deepEqual(await openBelow(importDir), []);
	}
});

it("a mounted folder: letsencrypt as a file, folders count as entries", async () => {
	const { importDir, stageDir } = await mounted({ letsencrypt: "a file" });
	await readFolder({ importDir, stageDir });
	const many = await mounted({});
	for (let n = 0; n < 5; n++) await mkdir(path.join(many.importDir, `data/empty-${n}`));
	await assert.rejects(readFolder({ ...many, limits: { ...LIMITS, entries: 3 } }), code("too-large"));
});

// root reads every file, so the refusals can only be seen as another user
it("a mounted folder: names what cannot be read, only where something is taken", {
	skip: process.getuid() === 0,
}, async () => {
	const { importDir, stageDir } = await mounted({ "data/mysql/ibdata": "x", "data/custom_nginx/http.conf": "x" });
	await chmod(path.join(importDir, "data/mysql"), 0o000);
	try {
		await readFolder({ importDir, stageDir });
		// listed, but nothing in it can be looked at
		await chmod(path.join(importDir, "data/custom_nginx"), 0o600);
		const again = await mkdtemp(path.join(dir, "mounted-stage-"));
		await assert.rejects(
			readFolder({ importDir, stageDir: again }),
			(error) => error.code === "unreadable" && error.details === "data/custom_nginx/http.conf",
		);
	} finally {
		await chmod(path.join(importDir, "data/mysql"), 0o700);
		await chmod(path.join(importDir, "data/custom_nginx"), 0o700);
	}
});
