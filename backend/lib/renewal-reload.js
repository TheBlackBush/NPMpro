import nodeFs from "node:fs/promises";
import path from "node:path";
import { liveCertPath } from "./certificate-files.js";
import { OCSP_DIRS } from "./ocsp-fetch.js";

/**
 * The state of each file as "<mtimeMs>:<size>"; a file that cannot be read is left out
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
			const stat = await fs.stat(file);
			states.set(file, `${stat.mtimeMs}:${stat.size}`);
		} catch {}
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
		} catch {}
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
