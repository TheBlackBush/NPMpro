import { createWriteStream } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { create, entries } from "tar";
import { BackupError } from "./format.js";

const LIMITS = { entries: 200_000, unpacked: 8 * 1024 ** 3 };
// empty files are created while the next entries are read, at most this many at a time
const EMPTY_FILES_IN_FLIGHT = 32;
const TRAILING_SLASH = /\/$/u;
const DATA_FILE = /^data\/[a-z_]+\.json$/u;

// tar 8 returns a web stream; the callers pipe a Node stream
const packStage = (stageDir) =>
	Readable.fromWeb(
		create({ gzip: true, cwd: stageDir, portable: true, follow: false, strict: true }, [
			"manifest.json",
			"data",
			"files",
		]),
	);

const checkPath = (rel, type, allow) => {
	if (
		rel === "" ||
		path.posix.isAbsolute(rel) ||
		rel.split("/").includes("..") ||
		path.posix.normalize(rel) !== rel
	) {
		return "path is not a plain relative path";
	}
	if (type !== "File" && type !== "Directory") {
		return `entry type ${type} is not allowed`;
	}
	if (type === "Directory") {
		return rel === "data" || rel === "files" || rel.startsWith("files/") ? null : "unexpected folder";
	}
	if (rel === "manifest.json" || DATA_FILE.test(rel)) {
		return null;
	}
	return rel.startsWith("files/") && allow(rel) ? null : "file outside the allowed folders";
};

const MAX_RATIO = 1000;
const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);

const invalidArchive = (reason) => new BackupError("invalid-archive", `Invalid backup archive: ${reason}`);

/**
 * The plain tar of a gzip source, as an iterator that tar may stop without stopping the reading: zlib checks the gzip
 * trailer and the end of the source only once the rest is read with drain(). maxBytes limits all plain bytes, also the
 * ones no entry declares; a backup has no such limit.
 */
const plainTar = (source, { maxBytes = Number.POSITIVE_INFINITY } = {}) => {
	const gunzip = createGunzip();
	const chunks = gunzip.iterator({ destroyOnReturn: false });
	let ended = false;
	let plainBytes = 0;
	let head = Buffer.alloc(0);
	source.on("end", () => {
		ended = true;
	});
	source.on("error", (err) => gunzip.destroy(err));
	source.on("close", () => {
		if (!ended) {
			gunzip.destroy(invalidArchive("the data ended early"));
		}
	});
	source.pipe(gunzip);
	const next = async () => {
		const res = await chunks.next();
		if (res.done) {
			return res;
		}
		plainBytes += res.value.length;
		if (plainBytes > maxBytes) {
			throw invalidArchive("its content is too large");
		}
		// bytesWritten counts the gzip bytes zlib has used so far, so the ratio holds from the first chunk on
		if (plainBytes > MAX_RATIO * Math.max(gunzip.bytesWritten, 1)) {
			throw invalidArchive(`the decompression ratio is above ${MAX_RATIO}`);
		}
		if (head.length < GZIP_MAGIC.length) {
			head = Buffer.concat([head, res.value]).subarray(0, GZIP_MAGIC.length);
			// tar would decompress a second gzip layer itself, past the checks here
			if (head.equals(GZIP_MAGIC)) {
				throw invalidArchive("a gzip inside the gzip");
			}
		}
		return res;
	};
	const tarInput = {
		next,
		// tar stops at the end-of-archive blocks; the rest is still read by drain()
		return: () => Promise.resolve({ value: undefined, done: true }),
		[Symbol.asyncIterator]() {
			return this;
		},
	};
	const drain = async () => {
		while (!(await next()).done) {
			// the data after the end-of-archive blocks is ignored, as tar does
		}
	};
	return { tarInput, drain, stop: () => gunzip.destroy() };
};

/**
 * Extracts a backup's gzip tar into dir. zlib decompresses and tar only parses; the files are written here. Every
 * entry is checked before anything is written for it: a plain relative path, a file or folder that the allow callback
 * or the fixed layout takes, no second entry for a path (files open with wx), at most limits.entries entries and
 * limits.unpacked declared bytes. The gzip data may unpack to at most 1000 times its size and may not hold a second
 * gzip layer. Files with content are written one at a time; empty files are created while the next entries are read.
 * After the end-of-archive blocks the source is still read to its end, so the gzip trailer is checked and a late
 * source error (an encrypted file fails its authentication only at its end) still rejects. The first bad entry,
 * source error, early end of the source ("the data ended early") or zlib or tar error destroys the source, starts no
 * further entry and cuts the file being written short. The promise settles once, after every file it opened has
 * closed, so the caller may then remove dir. A bad entry rejects with BackupError("invalid-archive"); a BackupError
 * from the source (for example from decryption) is passed on; any other error is wrapped as invalid-archive.
 */
const extractTo = async ({ source, dir, allow, limits = LIMITS }) => {
	let count = 0;
	let bytes = 0;
	let sourceError = null;
	source.on("error", (err) => {
		sourceError ??= err;
	});
	const input = plainTar(source);
	// the folders made so far: 200000 entries in one folder would otherwise each run a mkdir
	const made = new Set();
	const makeDir = async (abs) => {
		if (!made.has(abs)) {
			await mkdir(abs, { recursive: true, mode: 0o755 });
			made.add(abs);
		}
	};
	// the empty files being created; their errors are thrown at the next entry or before the end
	const creating = new Set();
	let createError = null;
	const createEmpty = (abs) => {
		const work = open(abs, "wx", 0o644)
			.then((handle) => handle.close())
			.catch((err) => {
				createError ??= err;
			})
			.finally(() => creating.delete(work));
		creating.add(work);
	};
	const created = async () => {
		await Promise.all(creating);
		if (createError) {
			throw createError;
		}
	};
	try {
		for await (const entry of entries(input.tarInput, { strict: true })) {
			if (createError) {
				throw createError;
			}
			const rel = entry.path.replace(TRAILING_SLASH, "");
			count += 1;
			bytes += entry.size ?? 0;
			let reason = checkPath(rel, entry.type, allow);
			if (!reason && count > limits.entries) {
				reason = "too many entries";
			}
			if (!reason && bytes > limits.unpacked) {
				reason = "unpacked size too large";
			}
			if (reason) {
				throw invalidArchive(`${reason} (${rel})`);
			}
			const abs = path.join(dir, rel);
			if (entry.type === "Directory") {
				await makeDir(abs);
			} else {
				await makeDir(path.dirname(abs));
				if (entry.size === 0) {
					createEmpty(abs);
					if (creating.size >= EMPTY_FILES_IN_FLIGHT) {
						await Promise.race(creating);
					}
				} else {
					await pipeline(Readable.fromWeb(entry.body), createWriteStream(abs, { flags: "wx", mode: 0o644 }));
				}
			}
		}
		await created();
		await input.drain();
	} catch (err) {
		source.destroy?.();
		input.stop();
		await Promise.all(creating);
		const cause = sourceError ?? err;
		throw cause instanceof BackupError
			? cause
			: new BackupError("invalid-archive", "Invalid backup archive", { cause });
	}
	return { entries: count, bytes };
};

export { extractTo, GZIP_MAGIC, packStage, plainTar };
