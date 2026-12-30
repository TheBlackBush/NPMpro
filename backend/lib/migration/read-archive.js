import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { entries } from "tar";
import { GZIP_MAGIC, plainTar } from "../backup/archive.js";
import { MigrationError } from "./errors.js";
import { findLayout, plainPath, selectFiles, skippedCustom, targetOf } from "./old-layout.js";
import { createListing, createTaker, ensureSpace, LIMITS } from "./take-files.js";

const TRAILING_SLASH = /\/$/u;
// the entry types that hold a file in a way that is not read
const SPECIAL = new Set(["ContiguousFile", "SparseFile"]);
// GNU tar in the posix format puts a sparse file below a folder of this name
const SPARSE_FOLDER = /(?<=^|\/)GNUSparseFile\.\d+\//u;
// write errors that the names in the archive cause
const ARCHIVE_FAULTS = new Set(["EEXIST", "ENOTDIR", "EISDIR", "ENAMETOOLONG"]);

const invalidArchive = (reason, options) =>
	new MigrationError("invalid-archive", `The file is not a usable tar archive: ${reason}`, options);

// all entries are refused alike: whether one is wanted is only known once the layout is
const twice = (rel) => new MigrationError("invalid-archive", "A file is there twice", { details: [rel] });

const isGzip = async (file) => {
	const handle = await open(file, "r");
	try {
		const { buffer, bytesRead } = await handle.read(Buffer.alloc(2), 0, 2, 0);
		return bytesRead === 2 && buffer.equals(GZIP_MAGIC);
	} finally {
		await handle.close();
	}
};

/**
 * The plain tar of the file. tar stops at the end-of-archive block and asks for no more; an archive that was cut at an
 * entry is only told apart by tar reading up to the end of the data.
 */
const openTar = async (file, limits) => {
	const source = createReadStream(file);
	const input = (await isGzip(file)) ? plainTar(source, { maxBytes: limits.plain }) : null;
	const chunks = input ? input.tarInput : source[Symbol.asyncIterator]();
	let exhausted = false;
	const tarInput = {
		next: async () => {
			const result = await chunks.next();
			exhausted ||= Boolean(result.done);
			return result;
		},
		return: () => Promise.resolve({ value: undefined, done: true }),
		[Symbol.asyncIterator]() {
			return this;
		},
	};
	return {
		tarInput,
		finish: async () => {
			if (exhausted) throw invalidArchive("it ends early");
			await input?.drain();
		},
		close: () => {
			source.destroy();
			input?.stop();
		},
	};
};

/**
 * Reads every entry of a tar or tar.gz once. onFile gets the plain path and the body of each regular file that can be of
 * use, onSpecial the path of one that is stored in a way that is not read; links and devices are only counted. The
 * archive is refused for a path that leaves it, too many or too long paths, or too many unpacked bytes.
 */
const walk = async (file, { onFile, onSpecial = () => {} }, limits) => {
	const tar = await openTar(file, limits);
	const listing = createListing(limits, (reason) => {
		throw invalidArchive(reason);
	});
	let bytes = 0;
	let links = 0;
	try {
		// tar itself refuses a long name or pax header above 1 MiB
		for await (const entry of entries(tar.tarInput, { strict: true })) {
			listing.count(entry.path);
			bytes += entry.size ?? 0;
			if (bytes > limits.unpacked) throw invalidArchive("its content is too large");
			const rel = plainPath(entry.path.replace(TRAILING_SLASH, ""));
			if (rel === null) throw invalidArchive("a path leaves the archive");
			if (entry.type === "File") {
				if (listing.keeps(rel)) await onFile(rel, entry);
			} else if (SPECIAL.has(entry.type)) {
				const name = rel.replace(SPARSE_FOLDER, "");
				if (listing.keeps(name)) onSpecial(name);
			} else if (entry.type !== "Directory") links += 1;
		}
		await tar.finish();
		return { links, left: listing.left };
	} catch (error) {
		if (error instanceof MigrationError) throw error;
		// a failing disk is not the archive's fault
		if (error.syscall && !ARCHIVE_FAULTS.has(error.code)) throw error;
		throw invalidArchive("it is damaged or has another format", { cause: error });
	} finally {
		tar.close();
	}
};

/**
 * Takes the files of an older installation out of an uploaded archive into stageDir: db/... and data/... . The archive
 * is read twice, first for the names: the folder it starts with is not known before.
 *
 * @returns {Promise<{ project: string, skippedLinks: number, older: string[], others: string[],
 *          skippedCustom: string[] }>}  the wanted files that a newer one replaces, the databases that are not the
 *          installation's, and its custom nginx files that are not taken
 */
const readArchive = async ({ file, stageDir, limits = LIMITS, free }) => {
	const sizes = new Map();
	const repeated = new Set();
	const special = new Set();
	const onFile = (rel, entry) => {
		if (sizes.has(rel)) repeated.add(rel);
		sizes.set(rel, entry.size ?? 0);
	};
	const { left } = await walk(file, { onFile, onSpecial: (rel) => special.add(rel) }, limits);
	const layout = findLayout([...sizes.keys(), ...special]);
	const unreadable = [...special].filter((rel) => targetOf(layout, rel) !== null);
	if (unreadable.length > 0) {
		throw new MigrationError(
			"unsupported-entry",
			"A file is stored as a sparse or contiguous entry: pack the folder again without that (GNU tar without -S)",
			{ details: unreadable },
		);
	}
	for (const rel of repeated) if (targetOf(layout, rel) !== null) throw twice(rel);
	const { targets, older } = selectFiles(layout, [...sizes.keys()]);
	let needed = 0;
	for (const rel of targets.keys()) needed += sizes.get(rel);
	// the files are in the stage, in the copy that is applied and in their place at the same time
	await ensureSpace(stageDir, needed * 3, { limits, free });
	const taker = createTaker({ stageDir, limits });
	const { links } = await walk(
		file,
		{
			onFile: async (rel, entry) => {
				const target = targets.get(rel);
				if (target !== undefined)
					await taker.write(target, entry.size > 0 ? Readable.fromWeb(entry.body) : Readable.from([]));
			},
		},
		limits,
	);
	return {
		project: layout.project,
		skippedLinks: links,
		older,
		others: layout.others,
		skippedCustom: skippedCustom(layout, [...sizes.keys()], left),
	};
};

export { readArchive };
