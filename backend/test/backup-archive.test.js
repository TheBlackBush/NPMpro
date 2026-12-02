import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { it } from "node:test";
import { createGzip, gzipSync } from "node:zlib";
import { create, Header } from "tar";
import { extractTo, packStage } from "../lib/backup/archive.js";
import { BackupError } from "../lib/backup/format.js";

const ENDED_EARLY = /ended early/u;
const NESTED_GZIP = /gzip inside the gzip/u;
const RATIO = /decompression ratio/u;

const tmp = (p) => mkdtemp(path.join(tmpdir(), p));
const allowFiles = (rel) => rel.startsWith("files/custom_nginx/");

const stage = async () => {
	const dir = await tmp("stage-");
	await writeFile(path.join(dir, "manifest.json"), "{}");
	await mkdir(path.join(dir, "data"));
	await writeFile(path.join(dir, "data", "proxy_hosts.json"), "[]");
	await mkdir(path.join(dir, "files", "custom_nginx"), { recursive: true });
	await writeFile(path.join(dir, "files", "custom_nginx", "http.conf"), "# x");
	return dir;
};

it("packs and extracts a stage", async () => {
	const out = await tmp("out-");
	const result = await extractTo({ source: packStage(await stage()), dir: out, allow: allowFiles });
	assert.equal(await readFile(path.join(out, "files", "custom_nginx", "http.conf"), "utf8"), "# x");
	assert.ok(result.entries >= 3);
});

const tarOf = async (build) => {
	const src = await tmp("src-");
	const entries = await build(src);
	return Readable.fromWeb(create({ gzip: true, cwd: src, portable: true }, entries));
};

it("refuses a symlink", async () => {
	const source = await tarOf(async (src) => {
		await mkdir(path.join(src, "files", "custom_nginx"), { recursive: true });
		await symlink("/etc/passwd", path.join(src, "files", "custom_nginx", "x.conf"));
		return ["files"];
	});
	await assert.rejects(
		extractTo({ source, dir: await tmp("out-"), allow: allowFiles }),
		(err) => err.code === "invalid-archive",
	);
});

it("refuses a path outside the allowlist", async () => {
	const source = await tarOf(async (src) => {
		await mkdir(path.join(src, "files", "npmpro"), { recursive: true });
		await writeFile(path.join(src, "files", "npmpro", "keys-ec.json"), "{}");
		return ["files"];
	});
	await assert.rejects(
		extractTo({ source, dir: await tmp("out-"), allow: allowFiles }),
		(err) => err.code === "invalid-archive",
	);
});

it("refuses a traversal path", async () => {
	// a hand-made archive with one entry named ../evil (tar.c cannot create one)
	const header = new Header({ path: "../evil", type: "File", size: 1, mode: 0o644, mtime: new Date(0) });
	header.encode();
	const body = Buffer.alloc(512);
	body.write("x");
	const source = Readable.from([gzipSync(Buffer.concat([header.block, body, Buffer.alloc(1024)]))]);
	await assert.rejects(
		extractTo({ source, dir: await tmp("out-"), allow: allowFiles }),
		(err) => err.code === "invalid-archive",
	);
});

it("stops at the entry limit", async () => {
	const source = packStage(await stage());
	await assert.rejects(
		extractTo({ source, dir: await tmp("out-"), allow: allowFiles, limits: { entries: 2, unpacked: 1e9 } }),
		(err) => err.code === "invalid-archive",
	);
});

it("stops at the size limit", async () => {
	const source = packStage(await stage());
	await assert.rejects(
		extractTo({ source, dir: await tmp("out-"), allow: allowFiles, limits: { entries: 100, unpacked: 2 } }),
		(err) => err.code === "invalid-archive",
	);
});

it("refuses a hard link", async () => {
	const header = new Header({
		path: "files/custom_nginx/h.conf",
		type: "Link",
		linkpath: "../../etc/passwd",
		mode: 0o644,
		mtime: new Date(0),
	});
	header.encode();
	const source = Readable.from([gzipSync(Buffer.concat([header.block, Buffer.alloc(1024)]))]);
	await assert.rejects(
		extractTo({ source, dir: await tmp("out-"), allow: allowFiles }),
		(err) => err.code === "invalid-archive",
	);
});

it("passes a source stream BackupError through and destroys the source on refusal", async () => {
	const wrong = new BackupError("wrong-passphrase", "x");
	const failing = new Readable({
		read() {
			this.destroy(wrong);
		},
	});
	await assert.rejects(
		extractTo({ source: failing, dir: await tmp("out-"), allow: allowFiles }),
		(err) => err === wrong,
	);

	const source = await tarOf(async (src) => {
		await writeFile(path.join(src, "evil.txt"), "x");
		return ["evil.txt"];
	});
	await assert.rejects(
		extractTo({ source, dir: await tmp("out-"), allow: allowFiles }),
		(err) => err.code === "invalid-archive",
	);
	assert.ok(source.destroyed);
});

const snapshot = async (dir) => {
	const out = {};
	const walk = async (rel) => {
		for (const e of await readdir(path.join(dir, rel), { withFileTypes: true })) {
			const r = path.join(rel, e.name);
			out[r] = e.isDirectory() ? -1 : (await stat(path.join(dir, r))).size;
			if (e.isDirectory()) {
				await walk(r);
			}
		}
	};
	await walk("");
	return out;
};

const entryBlock = (name, body) => {
	const header = new Header({ path: name, type: "File", size: body.length, mode: 0o644, mtime: new Date(0) });
	header.encode();
	const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512);
	body.copy(padded);
	return Buffer.concat([header.block, padded]);
};

const chunked = (buf, size) => {
	const out = [];
	for (let i = 0; i < buf.length; i += size) {
		out.push(buf.subarray(i, i + size));
	}
	return out;
};

// Runs extractTo, expects a rejection, and checks that dir no longer changes once it has settled.
const rejectsAndStays = async (source, check) => {
	const dir = await tmp("out-");
	let error = null;
	try {
		await extractTo({ source, dir, allow: allowFiles });
	} catch (err) {
		error = err;
	}
	assert.ok(error, "extractTo should reject");
	check(error);
	const settled = await snapshot(dir);
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.deepEqual(await snapshot(dir), settled);
};

const withRefusal = (big) =>
	gzipSync(
		Buffer.concat([
			entryBlock("files/custom_nginx/big.conf", big),
			entryBlock("files/custom_nginx/after1.conf", Buffer.from("x")),
			entryBlock("files/custom_nginx/after2.conf", Buffer.from("x")),
			entryBlock("evil.txt", Buffer.from("x")),
			Buffer.alloc(1024),
		]),
	);
const invalid = (err) => assert.equal(err.code, "invalid-archive");

it("writes nothing in dir after a refusal has settled", { timeout: 20_000 }, async () => {
	const gz = withRefusal(randomBytes(32 * 1024 * 1024));
	await rejectsAndStays(Readable.from(chunked(gz, 1024 * 1024)), invalid);
});

it("writes nothing in dir after a refusal that lands mid-gzip", { timeout: 20_000 }, async () => {
	const gz = withRefusal(Buffer.alloc(64 * 1024 * 1024, "a"));
	await rejectsAndStays(Readable.from(chunked(gz, 4096)), invalid);
});

const midStream = (gz) => {
	const source = new PassThrough();
	source.write(gz.subarray(0, 300_000));
	return source;
};

// Destroys the source shortly after the extraction starts reading it, not on a fixed timer from creation: on a slow
// machine a fixed timer could fire before extractTo attached its listeners.
const destroyAfterStart = (source, error) => {
	source.once("readable", () => setTimeout(() => source.destroy(error), 50));
};

it("rethrows a mid-stream source BackupError unchanged", { timeout: 20_000 }, async () => {
	const wrong = new BackupError("wrong-passphrase", "x");
	const source = midStream(withRefusal(randomBytes(8 * 1024 * 1024)));
	destroyAfterStart(source, wrong);
	await rejectsAndStays(source, (err) => assert.equal(err, wrong));
});

it("wraps a mid-stream plain source error", { timeout: 20_000 }, async () => {
	const source = midStream(withRefusal(randomBytes(8 * 1024 * 1024)));
	destroyAfterStart(source, new Error("boom"));
	await rejectsAndStays(source, invalid);
});

it("rejects a truncated gzip", { timeout: 20_000 }, async () => {
	const gz = withRefusal(randomBytes(8 * 1024 * 1024));
	await rejectsAndStays(Readable.from([gz.subarray(0, 500_000)]), invalid);
});

it("rejects a source that closes silently mid-stream", { timeout: 20_000 }, async () => {
	const source = midStream(withRefusal(randomBytes(8 * 1024 * 1024)));
	destroyAfterStart(source);
	await rejectsAndStays(source, invalid);
});

it("rejects garbage and empty input", { timeout: 20_000 }, async () => {
	await rejectsAndStays(Readable.from([randomBytes(5000)]), invalid);
	await rejectsAndStays(Readable.from([]), invalid);
});

// A complete archive: a manifest, one 300 KB file and the end-of-archive blocks.
const completeArchive = () =>
	gzipSync(
		Buffer.concat([
			entryBlock("manifest.json", Buffer.from("{}")),
			entryBlock("files/custom_nginx/big.conf", randomBytes(300 * 1024)),
			Buffer.alloc(1024),
		]),
	);

// Gives all of buf, then calls finish 50 ms after the reader asked for more: an AES-GCM decryption fails like this,
// once the last byte has been read.
const lateEnd = (buf, finish) => {
	let sent = false;
	return new Readable({
		read() {
			if (sent) {
				setTimeout(() => finish(this), 50);
				return;
			}
			sent = true;
			this.push(buf);
		},
	});
};

it("rejects a source error that comes after the end of the archive", { timeout: 20_000 }, async () => {
	const wrong = new BackupError("wrong-passphrase", "x");
	const source = lateEnd(completeArchive(), (stream) => stream.destroy(wrong));
	await rejectsAndStays(source, (err) => assert.equal(err, wrong));
});

it("rejects a source that closes without ending after the end of the archive", { timeout: 20_000 }, async () => {
	const source = lateEnd(completeArchive(), (stream) => stream.destroy());
	await rejectsAndStays(source, (err) => {
		invalid(err);
		assert.match(err.message, ENDED_EARLY);
	});
});

it("reads a complete archive to the end of its source", { timeout: 20_000 }, async () => {
	const source = lateEnd(completeArchive(), (stream) => stream.push(null));
	const result = await extractTo({ source, dir: await tmp("out-"), allow: allowFiles });
	assert.equal(result.entries, 2);
});

it("rejects a cut or missing gzip trailer", { timeout: 20_000 }, async () => {
	const gz = completeArchive();
	for (const cut of [4, 8]) {
		await assert.rejects(
			extractTo({
				source: Readable.from([gz.subarray(0, gz.length - cut)]),
				dir: await tmp("out-"),
				allow: allowFiles,
			}),
			(err) => err.code === "invalid-archive",
		);
	}
});

it("refuses a gzip inside the gzip", { timeout: 20_000 }, async () => {
	await rejectsAndStays(Readable.from([gzipSync(completeArchive())]), (err) => {
		invalid(err);
		assert.match(err.message, NESTED_GZIP);
	});
});

it("refuses a decompression bomb quickly", { timeout: 20_000 }, async () => {
	// 400 MB of zeros declared as one entry, about 400 KB of gzip
	const size = 400 * 1024 * 1024;
	const gzip = createGzip();
	const parts = [];
	gzip.on("data", (part) => parts.push(part));
	const done = new Promise((resolve) => gzip.on("end", resolve));
	const header = new Header({
		path: "files/custom_nginx/zero.conf",
		type: "File",
		size,
		mode: 0o644,
		mtime: new Date(0),
	});
	header.encode();
	gzip.write(header.block);
	const zeros = Buffer.alloc(1024 * 1024);
	for (let i = 0; i < size / zeros.length; i += 1) {
		gzip.write(zeros);
	}
	gzip.end(Buffer.alloc(1024));
	await done;
	const gz = Buffer.concat(parts);
	assert.ok(gz.length < 1024 * 1024);
	const dir = await tmp("out-");
	const started = performance.now();
	await assert.rejects(
		extractTo({ source: Readable.from(chunked(gz, 64 * 1024)), dir, allow: allowFiles }),
		(err) => {
			invalid(err);
			assert.match(err.message, RATIO);
			return true;
		},
	);
	assert.ok(performance.now() - started < 2000, "the bomb is refused within 2 s");
	const written = await snapshot(dir);
	assert.ok((written[path.join("files", "custom_nginx", "zero.conf")] ?? 0) < 64 * 1024 * 1024);
});

it("extracts empty files and folders that are made once", async () => {
	const source = Readable.from([
		gzipSync(
			Buffer.concat([
				entryBlock("manifest.json", Buffer.alloc(0)),
				entryBlock("files/custom_nginx/a.conf", Buffer.alloc(0)),
				entryBlock("files/custom_nginx/b.conf", Buffer.from("b")),
				Buffer.alloc(1024),
			]),
		),
	]);
	const dir = await tmp("out-");
	assert.deepEqual(await extractTo({ source, dir, allow: allowFiles }), { entries: 3, bytes: 1 });
	assert.deepEqual(await snapshot(dir), {
		"manifest.json": 0,
		files: -1,
		[path.join("files", "custom_nginx")]: -1,
		[path.join("files", "custom_nginx", "a.conf")]: 0,
		[path.join("files", "custom_nginx", "b.conf")]: 1,
	});
});

it("refuses a second entry for an empty file", async () => {
	const source = Readable.from([
		gzipSync(
			Buffer.concat([
				entryBlock("files/custom_nginx/a.conf", Buffer.alloc(0)),
				entryBlock("files/custom_nginx/a.conf", Buffer.alloc(0)),
				Buffer.alloc(1024),
			]),
		),
	]);
	await assert.rejects(
		extractTo({ source, dir: await tmp("out-"), allow: allowFiles }),
		(err) => err.code === "invalid-archive" && err.cause?.code === "EEXIST",
	);
});
