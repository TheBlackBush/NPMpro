import { lstat, opendir } from "node:fs/promises";
import path from "node:path";
import { MigrationError } from "./errors.js";
import { findLayout, targetOf } from "./old-layout.js";
import { createTaker, ensureSpace, LIMITS, openRegular } from "./take-files.js";

// The folders of the old installation mounted into the container: <import>/data and, for nginx-proxy-manager,
// <import>/letsencrypt. They are only read.

const DENIED = new Set(["EACCES", "EPERM"]);
// large folders without anything to take
const SKIPPED = new Set(["data/logs", "data/goaccess", "data/crowdsec", "data/nginx/cache"]);

const unreadable = (files) =>
	new MigrationError("unreadable", "Files of the old installation cannot be read, upload an archive instead", {
		details: files.slice(0, 50),
	});

/** Whether <import>/data is there */
const folderOffered = async (importDir) =>
	(await lstat(path.join(importDir, "data")).catch(() => null))?.isDirectory() ?? false;

const listFolder = async (importDir, limits) => {
	const files = [];
	const denied = [];
	const visit = async (rel) => {
		let folder;
		try {
			folder = await opendir(path.join(importDir, rel));
		} catch (error) {
			if (error.code === "ENOENT") return;
			if (!DENIED.has(error.code)) throw error;
			denied.push(`${rel}/`);
			return;
		}
		for await (const entry of folder) {
			const below = `${rel}/${entry.name}`;
			// a link is not followed: a folder is only entered when the listing calls it one
			if (entry.isDirectory()) {
				if (!SKIPPED.has(below)) await visit(below);
			} else if (entry.isFile()) {
				files.push(below);
				if (files.length > limits.entries) {
					throw new MigrationError("too-large", "The folder holds too many files", { status: 413 });
				}
			}
		}
	};
	await visit("data");
	await visit("letsencrypt");
	return { files, denied };
};

/**
 * Takes the files of an older installation out of the mounted folders into stageDir, like readArchive
 *
 * @returns {Promise<{ project: string, skippedLinks: number }>}
 */
const readFolder = async ({ importDir, stageDir, limits = LIMITS, free }) => {
	const { files, denied } = await listFolder(importDir, limits);
	if (denied.length > 0) throw unreadable(denied);
	const layout = findLayout(files);
	const wanted = files.map((rel) => ({ rel, target: targetOf(layout, rel) })).filter(({ target }) => target !== null);
	const taker = createTaker({ stageDir, limits });
	let needed = 0;
	for (const { rel } of wanted) needed += (await lstat(path.join(importDir, rel))).size;
	await ensureSpace(stageDir, needed * 3, { limits, free });
	for (const { rel, target } of wanted) {
		let handle = null;
		try {
			handle = await openRegular(path.join(importDir, rel));
		} catch (error) {
			if (!DENIED.has(error.code)) throw error;
			denied.push(rel);
		}
		// after a refused file the others are only checked, so that one answer names them all
		if (handle && denied.length === 0) await taker.write(target, handle.createReadStream());
		else await handle?.close();
	}
	if (denied.length > 0) throw unreadable(denied);
	return { project: layout.project, skippedLinks: 0 };
};

export { folderOffered, readFolder };
