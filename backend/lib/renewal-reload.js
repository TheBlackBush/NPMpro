import { createHash } from "node:crypto";
import nodeFs from "node:fs/promises";
import path from "node:path";
import { liveCertPath } from "./certificate-files.js";
import { OCSP_DIRS } from "./ocsp-fetch.js";

/**
 * The sha256 of each file's bytes: a rewrite with the same bytes is no change. A file that does not exist is left
 * out; any other read error is thrown, so an unreadable file is never taken for a missing one.
 *
 * @param   {string[]}  paths
 * @param   {Object}    [options]
 * @param   {Object}    [options.fs]  node:fs/promises compatible
 * @returns {Promise<Map<string, string>>}
 */
const fileStates = async (paths, { fs = nodeFs } = {}) => {
	const states = new Map();
	for (const file of paths) {
		try {
			states.set(
				file,
				createHash("sha256")
					.update(await fs.readFile(file))
					.digest("hex"),
			);
		} catch (err) {
			if (err.code !== "ENOENT") throw err;
		}
	}
	return states;
};

/**
 * @param   {Map<string, string>}  before
 * @param   {Map<string, string>}  after
 * @returns {string[]}  the paths that were added, removed or changed
 */
const changedPaths = (before, after) =>
	[...new Set([...before.keys(), ...after.keys()])].filter((file) => before.get(file) !== after.get(file));

/**
 * The .der files of the OCSP folders of the kinds that are switched on
 *
 * @param   {string[]}  kinds  "acme" and "custom"
 * @param   {Object}    [options]
 * @param   {Object}    [options.fs]
 * @param   {Object}    [options.dirs]
 * @returns {Promise<string[]>}
 */
const responseFiles = async (kinds, { fs = nodeFs, dirs = OCSP_DIRS } = {}) => {
	const files = [];
	for (const kind of kinds) {
		try {
			for (const name of await fs.readdir(dirs[kind])) {
				if (name.endsWith(".der")) files.push(path.join(dirs[kind], name));
			}
		} catch (err) {
			if (err.code !== "ENOENT") throw err;
		}
	}
	return files;
};

/**
 * The fullchain.pem of every Let's Encrypt certificate in use
 *
 * @param   {number[]}  ids  the ids of the certificates that an enabled host or the default host uses
 * @returns {string[]}
 */
const fullchainFiles = (ids) => ids.map((id) => `${liveCertPath(id)}/fullchain.pem`);

export { changedPaths, fileStates, fullchainFiles, responseFiles };
