import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { Readable } from "node:stream";
import { entries } from "tar";
import { GZIP_MAGIC, plainTar } from "../backup/archive.js";
import { MigrationError } from "./errors.js";
import { findLayout, plainPath, targetOf } from "./old-layout.js";
import { createTaker, ensureSpace, LIMITS } from "./take-files.js";

const TRAILING_SLASH = /\/$/u;

const invalidArchive = (reason, options) =>
	new MigrationError("invalid-archive", `The file is not a usable tar archive: ${reason}`, options);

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
 * Reads every entry of a tar or tar.gz once; onFile gets the plain path and the body of each regular file, links and
 * devices are only counted. A path that leaves the archive, too many entries or too many unpacked bytes refuse it.
 */
const walk = async (file, onFile, limits) => {
	const source = createReadStream(file);
	const input = (await isGzip(file)) ? plainTar(source) : null;
	let count = 0;
	let bytes = 0;
	let links = 0;
	try {
		for await (const entry of entries(input ? input.tarInput : source, { strict: true })) {
			count += 1;
			bytes += entry.size ?? 0;
			if (count > limits.entries) throw invalidArchive("too many entries");
			if (bytes > limits.unpacked) throw invalidArchive("its content is too large");
			const rel = plainPath(entry.path.replace(TRAILING_SLASH, ""));
			if (rel === null) throw invalidArchive("a path leaves the archive");
			if (entry.type === "File") await onFile(rel, entry);
			else if (entry.type !== "Directory") links += 1;
		}
		await input?.drain();
		return { links };
	} catch (error) {
		if (error instanceof MigrationError) throw error;
		throw invalidArchive("it is damaged or has another format", { cause: error });
	} finally {
		source.destroy();
		input?.stop();
	}
};

/**
 * Takes the files of an older installation out of an uploaded archive into stageDir: db/... and data/... . The archive
 * is read twice, first for the names: the folder it starts with is not known before.
 *
 * @returns {Promise<{ project: string, skippedLinks: number }>}
 */
const readArchive = async ({ file, stageDir, limits = LIMITS, free }) => {
	const sizes = new Map();
	await walk(file, (rel, entry) => void sizes.set(rel, entry.size ?? 0), limits);
	const layout = findLayout([...sizes.keys()]);
	let needed = 0;
	for (const [rel, size] of sizes) if (targetOf(layout, rel) !== null) needed += size;
	// the files are in the stage, in the copy that is applied and in their place at the same time
	await ensureSpace(stageDir, needed * 3, { limits, free });
	const taker = createTaker({ stageDir, limits });
	const { links } = await walk(
		file,
		async (rel, entry) => {
			const target = targetOf(layout, rel);
			if (target !== null)
				await taker.write(target, entry.size > 0 ? Readable.fromWeb(entry.body) : Readable.from([]));
		},
		limits,
	);
	return { project: layout.project, skippedLinks: links };
};

export { readArchive };
