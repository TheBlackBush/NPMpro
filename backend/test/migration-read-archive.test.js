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
// the order of sort() without one
const byName = (a, b) => (a < b ? -1 : 1);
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
			assert.deepEqual(result, {
				project: "npm",
				skippedLinks: 1,
				older: [],
				others: [],
				skippedCustom: ["nginx/custom/server_proxy.sh"],
			});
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
	assert.deepEqual(await readFolder({ importDir, stageDir }), {
		project: "npm",
		skippedLinks: 2,
		older: [],
		others: [],
		skippedCustom: [],
	});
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
		others: [],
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
	// the installation uses a database server, the SQLite file is a copy from before
	assert.throws(() => layout("data/keys.json", "backup/database.sqlite"), code("no-sqlite"));
	assert.throws(() => layout("data/keys.json", "data/backup/database.sqlite"), code("no-sqlite"));
	assert.throws(() => layout("data/keys.json", "b/database.sqlite", "c/database.sqlite"), code("no-sqlite"));
	// the sign lies in a website of the data folder
	assert.equal(layout("data/database.sqlite", "data/html/shop/keys.json").dataRoot, "data");
	// the contents of the data folder at the top of the archive
	assert.equal(
		layout("database.sqlite", "keys.json", "etc/letsencrypt/renewal/npm-1.conf").certbotRoot,
		"etc/letsencrypt",
	);
});

const INSTANCE = /INSTANCE/u;
const DB_NAME = "database.sqlite";
const eof = (bytes) => bytes.subarray(0, bytes.length - 1024);
const longName = (name) => entry("././@LongLink", `${name}\0`, { type: "L" });

it("refuses long names and too many bytes of names", async () => {
	const long = (length) => tarOf(DB, longName(`data/logs/${"a".repeat(length)}`), entry("short", "x"));
	await run(long(4000));
	await assert.rejects(run(long(4100)), code("invalid-archive"));
	await assert.rejects(run(long(70_000)), code("invalid-archive"));
	await assert.rejects(
		run(tarOf(DB, entry("data/html/index.html", "x")), { limits: { ...LIMITS, paths: 30 } }),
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

it("leaves a path with too many folders out, before anything is made of it", async () => {
	const deep = (parts, name = "f") => `data/custom_nginx/${"a/".repeat(parts - 3)}${name}`;
	// a few kilobytes of upload that would be a thousand times as much once every folder has a string of its own
	const many = Array.from({ length: 600 }, (_, n) => [
		longName(`data/custom_nginx/${n}/${"a/".repeat(2000)}f`),
		entry("x", "1"),
	]).flat();
	const others = ["0", "2", "5", "7"].map((type) =>
		entry(`data/html/${"b/".repeat(20)}f`, "", { type, link: type === "2" ? "x" : "" }),
	);
	const wanted = entry(deep(16), "x");
	const tar = gzipSync(tarOf(DB, wanted, entry(deep(17), "x"), entry(deep(17, DB_NAME), "x"), ...others, ...many));
	assert.deepEqual((await run(tar)).files, [deep(16), "db/database.sqlite"]);
	// it counts, and what is refused at any depth still is
	await assert.rejects(run(tar, { limits: { ...LIMITS, entries: 500 } }), code("invalid-archive"));
	await assert.rejects(run(tarOf(DB, entry(`${"a/".repeat(17)}../x`, "x"))), code("invalid-archive"));

	const { importDir, stageDir } = await mounted({ [deep(16)]: "x", [deep(17)]: "x", [deep(18, DB_NAME)]: "x" });
	await readFolder({ importDir, stageDir });
	assert.equal((await staged(stageDir)).length, 2);
	// data, custom_nginx and the 13 folders, the two files, and what the 16th folder holds, for the names
	const entered = { importDir, stageDir: await mkdtemp(path.join(dir, "mounted-stage-")) };
	await readFolder({ ...entered, limits: { ...LIMITS, entries: 20 } });
});

const SITE_DB = "html/shop/database/database.sqlite";
// { project, dataRoot, others } of the installation that is taken
const chosen = (...paths) => {
	const { project, dataRoot, others } = findLayout(paths);
	return { project, dataRoot, others };
};

it("takes the one database whose folder looks like an installation, wherever the others lie", () => {
	const npm = ["custom_ssl/npm-1/privkey.pem", "nginx/proxy_host/1.conf", "keys.json"];
	for (const sign of npm) {
		for (const [root, copy] of [
			["data", "database.sqlite"],
			["npm/data", "npm/database.sqlite"],
			["npm/data", "npm/data/backup/database.sqlite"],
			["npm/data", "npm-old/database.sqlite"],
			["npm/data", `npm/data/${SITE_DB}`],
			["npm/data", "npm/data/html/npmpro/database.sqlite"],
		]) {
			const own = `${root}/database.sqlite`;
			for (const paths of [
				[own, `${root}/${sign}`, copy],
				[copy, `${root}/${sign}`, own],
			]) {
				assert.deepEqual(chosen(...paths), { project: "npm", dataRoot: root, others: [copy] });
			}
		}
	}
	// the folder of the fork is a sign by itself
	for (const [root, copy] of [
		["data", "database.sqlite"],
		["data", "data/database.sqlite"],
		["data", `data/${SITE_DB}`],
		["data", "data/html/npmpro/database.sqlite"],
		["", SITE_DB],
	]) {
		const own = path.posix.join(root, "npmplus/database.sqlite");
		assert.deepEqual(chosen(copy, own), { project: "plus", dataRoot: root, others: [copy] });
	}
});

it("refuses to choose between two installations, and between databases without any sign", () => {
	const several = code("several-found");
	assert.throws(() => chosen("a/npmplus/database.sqlite", "a/b/npmplus/database.sqlite"), several);
	assert.throws(
		() => chosen("data/database.sqlite", "data/keys.json", "data/backup/npmplus/database.sqlite"),
		several,
	);
	assert.throws(() => chosen("a/database.sqlite", "a/keys.json", "a/b/database.sqlite", "a/b/keys.json"), several);
	assert.throws(() => chosen("data/database.sqlite", `data/${SITE_DB}`), several);
	assert.equal(chosen("data/database.sqlite").dataRoot, "data");
});

it("knows the data of an NPMpro from a folder of that name", () => {
	const own = "data/npmpro/database.sqlite";
	for (const paths of [
		[own],
		[own, "data/npmplus/database.sqlite", "data/npmpro/secret.key"],
		[own, "data/npmplus.backup-1/database.sqlite", "data/npmplus.backup-1/keys.json", "data/npmpro/secret.key"],
		[own, "data/npmplus/database.sqlite", "data/tls/certbot/renewal/npm-1.conf"],
	]) {
		assert.throws(() => findLayout(paths), code("npmpro-data"));
	}
});

it("takes certbot's folder of the chosen installation only", () => {
	const certbot = (...folders) =>
		findLayout(["srv/npm/data/database.sqlite", ...folders.map((folder) => `${folder}/renewal/npm-1.conf`)])
			.certbotRoot;
	for (const folder of [
		"srv/npm/data/tls/certbot",
		"srv/npm/letsencrypt",
		"srv/npm/etc/letsencrypt",
		"srv/letsencrypt",
		"etc/letsencrypt",
		"letsencrypt",
		"srv/npm/data/letsencrypt",
	]) {
		assert.equal(certbot("srv/npm/data/backup/letsencrypt", folder), folder);
	}
	for (const folder of [
		"srv/npm/data/backup/letsencrypt",
		"srv/npm/data/html/letsencrypt",
		"srv/npm-old/letsencrypt",
		"backup/letsencrypt",
	]) {
		assert.equal(certbot(folder), null, folder);
	}
	// beside the data folder comes before a copy in it
	assert.equal(certbot("srv/npm/data/letsencrypt", "srv/npm/letsencrypt"), "srv/npm/letsencrypt");
});

it("names the custom nginx files of the installation that stay out, from an archive and a folder", async () => {
	// data/custom_nginx/<13 folders>/<file> is the deepest path that is taken
	const at = (folders, name) => `data/custom_nginx/${"a/".repeat(folders)}${name}`;
	const taken = ["data/custom_nginx/.gitkeep", "data/custom_nginx/x.disabled", at(13, "f.conf")];
	const left = [
		at(14, "f.conf"),
		"data/custom_nginx/my dir/keys.json",
		"data/custom_nginx/my site.conf",
		"data/custom_nginx/n\u0007w.conf",
		"data/custom_nginx/x.conf~",
		"data/nginx/custom/blocklist.txt",
		"data/nginx/custom/my proxy.conf",
		"data/nginx/custom/sub/a.conf",
	];
	// a copy, a website
	const unrelated = [
		"data/backup/custom_nginx/my copy.conf",
		"data/html/shop/nginx/custom/my shop.conf",
	];
	const names = [
		`custom_nginx/${"a/".repeat(14)}f.conf`,
		"custom_nginx/my dir/keys.json",
		"custom_nginx/my site.conf",
		"custom_nginx/n\uFFFDw.conf",
		"custom_nginx/x.conf~",
		"nginx/custom/blocklist.txt",
		"nginx/custom/my proxy.conf",
		"nginx/custom/sub/a.conf",
	];
	const paths = [...taken, ...left, ...unrelated];
	const archive = await run(tarOf(DB, ...paths.map((rel) => entry(rel, "x"))));
	const { importDir, stageDir } = await mounted(Object.fromEntries(paths.map((rel) => [rel, "x"])));
	for (const result of [archive.result, await readFolder({ importDir, stageDir })]) {
		assert.deepEqual(result.skippedCustom, names);
	}
	const wanted = [...taken, "db/database.sqlite"].sort(byName);
	const mountedFiles = (await staged(stageDir)).map((item) =>
		path.relative(stageDir, path.join(item.parentPath, item.name)),
	);
	assert.deepEqual(archive.files, wanted);
	assert.deepEqual(mountedFiles.sort(byName), wanted);
});

it("holds the path limit for the names of custom nginx files that stay out", async () => {
	const rel = `data/custom_nginx/${"b ".repeat(30)}.conf`;
	const limits = { ...LIMITS, paths: 60 };
	await assert.rejects(run(tarOf(DB, entry(rel, "x")), { limits }), code("invalid-archive"));
	await assert.rejects(readFolder({ ...(await mounted({ [rel]: "x" })), limits }), code("too-large"));
	// folders below the deepest one are held while their files are named
	const folders = await mounted({ [`data/custom_nginx/${"a/".repeat(16)}f`]: "x" });
	await assert.rejects(readFolder({ ...folders, limits }), code("too-large"));
});

it("names a closed folder that is too deep and does not refuse for it", { skip: process.getuid() === 0 }, async () => {
	const closed = `data/custom_nginx/${"a/".repeat(14)}`;
	const { importDir, stageDir } = await mounted({ [`${closed}f.conf`]: "x" });
	await chmod(path.join(importDir, closed), 0o000);
	try {
		assert.deepEqual((await readFolder({ importDir, stageDir })).skippedCustom, [closed.slice("data/".length)]);
	} finally {
		await chmod(path.join(importDir, closed), 0o700);
	}
});

it("keeps only the paths something can be done with: a website next to them costs nothing", async () => {
	const site = Array.from({ length: 50 }, (_, n) => `data/html/shop/node_modules/package-${n}/index.js`);
	const limits = { ...LIMITS, paths: 60 };
	const { files } = await run(tarOf(DB, entry("data/html/index.html", "x"), ...site.map((rel) => entry(rel, "x"))), {
		limits,
	});
	assert.deepEqual(files, ["data/public/html/index.html", "db/database.sqlite"]);
	await readFolder({ ...(await mounted(Object.fromEntries(site.map((rel) => [rel, "x"])))), limits });
});

it("a mounted folder holds the limits of the paths too", async () => {
	const files = { "data/custom_nginx/http.conf": "x" };
	const folder = await mounted(files);
	await assert.rejects(readFolder({ ...folder, limits: { ...LIMITS, paths: 40 } }), code("too-large"));
	await assert.rejects(readFolder({ ...folder, limits: { ...LIMITS, path: 26 } }), code("too-large"));
	await readFolder(folder);
});

// one pax record: its length counts itself
const pax = (key, value) => {
	const rest = ` ${key}=${value}\n`;
	let length = rest.length + 1;
	while (`${length}${rest}`.length !== length) length = `${length}${rest}`.length;
	return entry("PaxHeader/x", `${length}${rest}`, { type: "x" });
};

it("a large extended attribute does not refuse the archive, an endless one does", async () => {
	const withAttribute = (size) =>
		tarOf(DB, pax("SCHILY.xattr.user.x", "a".repeat(size)), entry("data/logs/a.log", "x"));
	await run(withAttribute(70_000));
	await assert.rejects(run(withAttribute(1024 ** 2)), code("invalid-archive"));
});

it("names at most fifty things, and none at any length", async () => {
	const special = Array.from({ length: 60 }, (_, n) =>
		entry(`data/custom_ssl/npm-${n + 1}/a.pem`, "", { type: "7" }),
	);
	await assert.rejects(run(tarOf(DB, ...special)), (error) => {
		const lines = error.details.split("\n");
		return error.code === "unsupported-entry" && lines.length === 51 && lines.at(-1) === "+10";
	});
	const long = `${"a".repeat(3000)}/database.sqlite`;
	assert.throws(
		() => findLayout([long, `b/${long}`]),
		(error) => error.code === "several-found" && error.details.length < 2100,
	);
});

it("tells names the archive repeats as a folder from a stage that cannot be written", async () => {
	const both = tarOf(DB, entry("data/custom_nginx/a", "x"), entry("data/custom_nginx/a/b", "x"));
	await assert.rejects(run(both), code("invalid-archive"));
	const file = path.join(dir, "no-stage.tar");
	await writeFile(file, tarOf(DB));
	await assert.rejects(
		readArchive({ file, stageDir: "/proc/no-stage", free: async () => 1024 ** 4 }),
		(error) => error.syscall === "mkdir" && error.code !== "invalid-archive",
	);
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
		await assert.rejects(
			run(packed),
			(error) => error.code === "unsupported-entry" && error.details === "data/database.sqlite",
			format,
		);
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

it("an old file does not stand where a newer folder of its name is", async () => {
	const { result, files } = await run(
		tarOf(DB, entry("data/nginx/custom/a.conf", "old"), entry("data/custom_nginx/a.conf/b.conf", "new")),
	);
	assert.deepEqual(result.older, ["nginx/custom/a.conf"]);
	assert.deepEqual(files, ["data/custom_nginx/a.conf/b.conf", "db/database.sqlite"]);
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

it("does not take a renewal file or a certificate that is far too large to be one", async () => {
	for (const [rel, max] of [
		["letsencrypt/renewal/npm-1.conf", 64 * 1024],
		["letsencrypt/archive/npm-1/privkey1.pem", 1024 ** 2],
		["data/custom_ssl/npm-2/fullchain.pem", 1024 ** 2],
		["data/tls/mtls/npm-3.pem", 1024 ** 2],
	]) {
		const target = targetOf(findLayout(["data/database.sqlite", rel]), rel);
		assert.equal((await run(gzipSync(tarOf(DB, entry(rel, "x".repeat(max)))))).files.length, 2);
		const large = "x".repeat(max + 1);
		const refused = (error) => error.code === "too-large" && error.details === target;
		await assert.rejects(run(gzipSync(tarOf(DB, entry(rel, large)))), refused);
		await assert.rejects(readFolder(await mounted({ [rel]: large })), refused);
	}
});
