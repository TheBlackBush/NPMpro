import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { create, entries } from "tar";
import { BackupError } from "./format.js";

const LIMITS = { entries: 200_000, unpacked: 8 * 1024 ** 3 };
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

/**
 * Extracts a backup's gzip tar into dir. tar only parses; the files are written here, one entry at a time. Every entry
 * is checked before anything is written for it. The first bad entry, or an error from the source, tar, truncated input
 * or a source closing early, destroys the source, starts no further entry and cuts the file being written short. The
 * promise settles after the write has closed, so the caller may then remove dir. A bad entry rejects with
 * BackupError("invalid-archive"); a source error (for example a BackupError from decryption) is passed on unchanged;
 * any other error is wrapped as invalid-archive.
 */
const extractTo = async ({ source, dir, allow, limits = LIMITS }) => {
	let count = 0;
	let bytes = 0;
	let sourceError = null;
	source.on("error", (err) => {
		sourceError ??= err;
	});
	try {
		for await (const entry of entries(source, { strict: true, maxDecompressionRatio: Number.POSITIVE_INFINITY })) {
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
				throw new BackupError("invalid-archive", `Invalid backup archive: ${reason} (${rel})`);
			}
			const abs = path.join(dir, rel);
			if (entry.type === "Directory") {
				await mkdir(abs, { recursive: true, mode: 0o755 });
			} else {
				await mkdir(path.dirname(abs), { recursive: true, mode: 0o755 });
				await pipeline(Readable.fromWeb(entry.body), createWriteStream(abs, { flags: "wx", mode: 0o644 }));
			}
		}
		if (sourceError) {
			throw sourceError;
		}
	} catch (err) {
		source.destroy?.();
		const cause = sourceError ?? err;
		throw cause instanceof BackupError
			? cause
			: new BackupError("invalid-archive", "Invalid backup archive", { cause });
	}
	return { entries: count, bytes };
};

export { extractTo, packStage };
