import { lstat, opendir, readlink, realpath } from "node:fs/promises";
import path from "node:path";
import { MigrationError } from "./errors.js";
import { depthOf, findLayout, isCustomName, mayHold, selectFiles, skippedCustom } from "./old-layout.js";
import { createListing, createTaker, ensureSpace, LIMITS, openRegular } from "./take-files.js";

// The folders of the old installation mounted into the container: <import>/data and, for nginx-proxy-manager,
// <import>/letsencrypt. They are only read, and no link in them is followed.

const DENIED = new Set(["EACCES", "EPERM"]);
// too deep to look into any further: only its names are asked for
const NOT_OPENED = new Set([...DENIED, "ENOENT", "ENAMETOOLONG"]);
// what reading a listed file says when it is no longer what the listing saw
const CHANGED = new Set(["ENOENT", "ENOTDIR", "ELOOP"]);
// large folders without anything to take
const SKIPPED = new Set(["data/logs", "data/goaccess", "data/crowdsec", "data/nginx/cache"]);

const unreadable = (files) =>
	new MigrationError("unreadable", "Files of the old installation cannot be read, upload an archive instead", {
		details: files,
	});
const changed = (rel) =>
	new MigrationError("folder-changed", "The folder changed while it was read: stop the old container and try again", {
		details: [rel],
	});

/** Whether <import>/data is there */
const folderOffered = async (importDir) =>
	(await lstat(path.join(importDir, "data")).catch(() => null))?.isDirectory() ?? false;

const listFolder = async (importDir, limits) => {
	const files = [];
	const denied = [];
	const listing = createListing(limits, (reason) => {
		throw new MigrationError("too-large", `The folder cannot be taken over: ${reason}`, { status: 413 });
	});
	let links = 0;
	const refuse = (error, rel) => {
		if (error.code === "ENOENT") return;
		if (!DENIED.has(error.code)) throw error;
		// a folder that nothing is taken from may be closed
		if (mayHold(rel)) denied.push(`${rel}/`);
	};
	// a custom nginx folder with too many parts holds nothing that is taken, but its files are named. No recursion,
	// so that no more than one folder is open however deep it goes
	const nameBelow = async (top) => {
		const pending = [top];
		while (pending.length > 0) {
			const rel = pending.pop();
			try {
				for await (const entry of await opendir(path.join(importDir, rel))) {
					const below = `${rel}/${entry.name}`;
					listing.count(below);
					if (entry.isDirectory()) {
						listing.hold(below);
						pending.push(below);
					} else if (entry.isFile()) listing.keeps(below);
					else links += 1;
				}
			} catch (error) {
				if (!NOT_OPENED.has(error.code)) throw error;
				if (error.code !== "ENOENT") listing.leave(`${rel}/`);
			}
		}
	};
	const visit = async (rel) => {
		let folder;
		try {
			folder = await opendir(path.join(importDir, rel));
		} catch (error) {
			refuse(error, rel);
			return;
		}
		for await (const entry of folder) {
			const below = `${rel}/${entry.name}`;
			listing.count(below);
			// a link is not followed: a folder is only entered when the listing calls it one
			if (entry.isDirectory()) {
				// everything in one with the full number of parts is too deep to be taken
				if (!SKIPPED.has(below)) {
					if (depthOf(below) < limits.parts) await visit(below);
					else if (isCustomName(`${below}/`)) await nameBelow(below);
				}
			} else if (!entry.isFile()) links += 1;
			else if (listing.keeps(below)) files.push(below);
		}
	};
	for (const root of ["data", "letsencrypt"]) {
		let info;
		try {
			info = await lstat(path.join(importDir, root));
		} catch (error) {
			refuse(error, root);
			continue;
		}
		if (info.isSymbolicLink()) links += 1;
		else if (info.isDirectory()) await visit(root);
	}
	return { files, denied, links, left: listing.left };
};

/**
 * Opens a listed file, and only that one: a folder above it that became a link since the listing would lead elsewhere.
 * Null when it may not be read.
 */
const openListed = async (importDir, realImportDir, rel) => {
	let handle;
	try {
		handle = await openRegular(path.join(importDir, rel));
	} catch (error) {
		if (DENIED.has(error.code)) return null;
		throw CHANGED.has(error.code) ? changed(rel) : error;
	}
	if (handle === null) throw changed(rel);
	if ((await readlink(`/proc/self/fd/${handle.fd}`)) !== path.join(realImportDir, rel)) {
		await handle.close();
		throw changed(rel);
	}
	return handle;
};

/**
 * Takes the files of an older installation out of the mounted folders into stageDir, like readArchive
 *
 * @returns {Promise<{ project: string, skippedLinks: number, older: string[], others: string[],
 *          skippedCustom: string[] }>}
 */
const readFolder = async ({ importDir, stageDir, limits = LIMITS, free }) => {
	const { files, denied, links, left } = await listFolder(importDir, limits);
	if (denied.length > 0) throw unreadable(denied);
	const layout = findLayout(files);
	const { targets, older } = selectFiles(layout, files);
	const realImportDir = await realpath(importDir);
	let needed = 0;
	for (const rel of targets.keys()) {
		try {
			needed += (await lstat(path.join(importDir, rel))).size;
		} catch (error) {
			if (CHANGED.has(error.code)) throw changed(rel);
			if (!DENIED.has(error.code)) throw error;
			denied.push(rel);
		}
	}
	if (denied.length > 0) throw unreadable(denied);
	await ensureSpace(stageDir, needed * 3, { limits, free });
	const taker = createTaker({ stageDir, limits });
	for (const [rel, target] of targets) {
		const handle = await openListed(importDir, realImportDir, rel);
		if (handle === null) {
			denied.push(rel);
			continue;
		}
		try {
			// after a refused file the others are only checked, so that one answer names them all
			if (denied.length === 0) {
				const source = handle.createReadStream();
				try {
					await taker.write(target, source);
				} finally {
					source.destroy();
				}
			}
		} finally {
			// also when the write was refused before the stream took the handle: Node ends on one the collector closes
			await handle.close();
		}
	}
	if (denied.length > 0) throw unreadable(denied);
	return {
		project: layout.project,
		skippedLinks: links,
		older,
		others: layout.others,
		skippedCustom: skippedCustom(layout, files, left),
	};
};

export { folderOffered, readFolder };
