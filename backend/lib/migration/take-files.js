import { constants, createWriteStream } from "node:fs";
import { mkdir, open, statfs } from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { MigrationError } from "./errors.js";
import { depthOf, isCustomName, isUseful } from "./old-layout.js";

// Writing the files that are taken over into the private stage folder, with the limits both sources share.

const LIMITS = {
	entries: 200_000,
	// what an archive may claim to unpack to, the skipped files included
	unpacked: 8 * 1024 ** 3,
	// and what it may really unpack to, with headers, padding and whatever no entry declares
	plain: 9 * 1024 ** 3,
	// one path in bytes, the parts of one that can be taken, and all paths that are kept: they are held in memory
	path: 4096,
	parts: 16,
	paths: 32 * 1024 ** 2,
	database: 1024 ** 3,
	file: 16 * 1024 ** 2,
	// what is parsed later; real ones have a few kilobytes
	renewal: 64 * 1024,
	pem: 1024 ** 2,
	taken: 2 * 1024 ** 3,
	// stays free on the volume of the data folder
	reserve: 256 * 1024 ** 2,
};

/**
 * What both sources ask for every entry they list, before anything is made of its path
 *
 * @param   {Object}    limits
 * @param   {Function}  refuse  (reason) throws the error of the source
 * @returns {{ count: Function, keeps: Function, hold: Function, leave: Function, left: Set }}  count(path) is asked for
 *          every entry as it is named, keeps(rel) for the plain path of a file: whether it is worth keeping. Others are
 *          skipped, a data folder can hold websites. left: the skipped ones that are custom nginx files, to be named;
 *          leave(rel) adds one. hold(rel) counts a path that stays in memory
 */
const createListing = (limits, refuse) => {
	let entries = 0;
	let bytes = 0;
	const left = new Set();
	const hold = (rel) => {
		bytes += Buffer.byteLength(rel);
		if (bytes > limits.paths) refuse("its file names are too large");
	};
	const leave = (rel) => {
		hold(rel);
		left.add(rel);
	};
	return {
		left,
		hold,
		leave,
		count: (raw) => {
			entries += 1;
			if (entries > limits.entries) refuse("too many entries");
			if (Buffer.byteLength(raw) > limits.path) refuse("a path is too long");
		},
		keeps: (rel) => {
			const kept = depthOf(rel) <= limits.parts && isUseful(rel);
			if (kept) hold(rel);
			else if (isCustomName(rel)) leave(rel);
			return kept;
		},
	};
};

const tooLarge = (rel) =>
	new MigrationError("too-large", "A file is larger than this takes over", { status: 413, details: [rel] });

const noSpace = (options) =>
	new MigrationError("no-space", "There is not enough free space in the data folder", { status: 507, ...options });

/** Whether a write failed for want of space, said by the system or by SQLite */
const isDiskFull = (error) => error?.code === "ENOSPC" || error?.code === "SQLITE_FULL";

const limitOf = (target, limits) => {
	if (target.startsWith("db/")) return limits.database;
	if (target.startsWith("data/tls/certbot/renewal/")) return limits.renewal;
	return target.startsWith("data/tls/") && target.endsWith(".pem") ? limits.pem : limits.file;
};

const freeBytes = async (dir) => {
	const info = await statfs(dir);
	return info.bavail * info.bsize;
};

/** Refuses work that would leave less than the reserve on the volume of dir */
const ensureSpace = async (dir, bytes, { limits = LIMITS, free = freeBytes } = {}) => {
	if ((await free(dir)) < bytes + limits.reserve) {
		throw noSpace();
	}
};

/**
 * A writer into stageDir: write(target, readable) takes one file, never over another and never more bytes than
 * the limits, whatever size the source named
 */
const createTaker = ({ stageDir, limits = LIMITS }) => {
	let taken = 0;
	const seen = new Set();
	return {
		write: async (target, readable) => {
			if (seen.has(target))
				throw new MigrationError("invalid-archive", "A file is there twice", { details: [target] });
			seen.add(target);
			const max = limitOf(target, limits);
			let own = 0;
			const count = new Transform({
				transform(chunk, _encoding, done) {
					own += chunk.length;
					taken += chunk.length;
					done(own > max || taken > limits.taken ? tooLarge(target) : null, chunk);
				},
			});
			const file = path.join(stageDir, target);
			try {
				await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
				await pipeline(readable, count, createWriteStream(file, { flags: "wx", mode: 0o600 }));
			} catch (error) {
				throw isDiskFull(error) ? noSpace({ cause: error }) : error;
			}
		},
	};
};

/** Opens a regular file without following a link in its last part */
const openRegular = async (file) => {
	// biome-ignore lint/suspicious/noBitwiseOperators: open(2) flags
	const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	if ((await handle.stat()).isFile()) return handle;
	await handle.close();
	return null;
};

export { createListing, createTaker, ensureSpace, freeBytes, isDiskFull, LIMITS, noSpace, openRegular };
