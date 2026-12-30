import path from "node:path";
import { TYPES } from "../backup/types.js";
import { MigrationError } from "./errors.js";

// Where the older installations keep their files, and where the ones that are taken over go in NPMpro's data folder.
// Everything that is not named here is skipped. "npm" is nginx-proxy-manager, "plus" is its fork NPMplus.

const DATABASE = "database.sqlite";
const PLUS_FOLDER = "npmplus";
const OWN_FOLDER = "npmpro";
// the log next to the database is part of it: without it the last changes are missing
const SIDE_FILES = ["", "-wal", "-journal"];
// folders and files an installation without a SQLite database still has
const DATA_MARKER =
	/(?:^|\/)(?:custom_ssl|nginx\/(?:proxy_host|default_host|default_www)|tls\/certbot)\/|(?:^|\/)keys\.json$/u;
const NUMBERED = "npm-\\d+";
// the folders, as they are mounted below the import folder, that can hold a file that is taken
const WANTED_FOLDERS = new RegExp(
	`^(?:data(?:/(?:npmplus|npmpro|html|custom_nginx(?:/.*)?|custom_ssl(?:/${NUMBERED})?|nginx(?:/(?:custom|default_www))?|tls(?:/(?:mtls|custom(?:/${NUMBERED})?|certbot(?:/(?:renewal|accounts(?:/.*)?|archive(?:/${NUMBERED})?))?))?))?|letsencrypt(?:/(?:renewal|accounts(?:/.*)?|archive(?:/${NUMBERED})?))?)$`,
	"u",
);

const below = (root, rel) => (root === "" ? rel : `${root}/${rel}`);
const depthOf = (rel) => rel.split("/").length;
const folderOf = (rel) => (rel.includes("/") ? path.posix.dirname(rel) : "");

/**
 * @param   {string}  raw  the path of an archive entry
 * @returns {?string}  the plain relative path, null for one that leaves the archive
 */
const plainPath = (raw) => {
	if (raw.includes("\0")) return null;
	const parts = raw.split("/").filter((part) => part !== "" && part !== ".");
	return parts.includes("..") ? null : parts.join("/");
};

const rootsOf = (paths) => {
	const roots = { npm: new Set(), plus: new Set(), own: new Set() };
	for (const rel of paths) {
		if (path.posix.basename(rel) !== DATABASE) continue;
		const folder = folderOf(rel);
		const name = path.posix.basename(folder);
		if (name === PLUS_FOLDER) roots.plus.add(folderOf(folder));
		else if (name === OWN_FOLDER) roots.own.add(folderOf(folder));
		else roots.npm.add(folder);
	}
	return roots;
};

// the folder of certbot: inside the data folder, or a folder named letsencrypt anywhere (the shortest path), but not one
// that holds the data folder itself
const certbotRootOf = (paths, dataRoot) => {
	const inside = below(dataRoot, "tls/certbot");
	if (paths.some((rel) => rel.startsWith(`${inside}/`))) return inside;
	const found = new Set();
	for (const rel of paths) {
		const parts = rel.split("/");
		for (let at = parts.indexOf("letsencrypt"); at !== -1; at = parts.indexOf("letsencrypt", at + 1)) {
			if (at === parts.length - 1) break;
			const folder = parts.slice(0, at + 1).join("/");
			if (dataRoot === folder || dataRoot.startsWith(`${folder}/`)) continue;
			found.add(folder);
			break;
		}
	}
	return [...found].sort((a, b) => depthOf(a) - depthOf(b) || (a < b ? -1 : 1))[0] ?? null;
};

const isInside = (root, roots) => {
	for (let folder = root; folder !== ""; ) {
		folder = folderOf(folder);
		if (roots.has(folder)) return true;
	}
	return false;
};

/**
 * The installation these files belong to, wherever its folder starts
 *
 * @param   {string[]}  paths  plain relative file paths
 * @returns {{ project: "npm" | "plus", dataRoot: string, certbotRoot: ?string, database: string }}
 */
const findLayout = (paths) => {
	const roots = rootsOf(paths);
	if (roots.own.size > 0) {
		throw new MigrationError("npmpro-data", "This is the data of an NPMpro, restore a backup of it instead");
	}
	// a data folder that was used with both holds the newer one's folder: the old file next to it is a leftover
	const found = [
		...[...roots.plus].map((root) => ({ project: "plus", dataRoot: root })),
		...[...roots.npm].filter((root) => !roots.plus.has(root)).map((root) => ({ project: "npm", dataRoot: root })),
	];
	// a database inside the data folder of another one belongs to a website or is a copy
	const dataRoots = new Set(found.map((item) => item.dataRoot));
	const all = found.filter((item) => !isInside(item.dataRoot, dataRoots));
	if (all.length === 0) {
		if (paths.some((rel) => DATA_MARKER.test(rel))) {
			throw new MigrationError("no-sqlite", "The installation has no SQLite database: it uses a database server");
		}
		throw new MigrationError("nothing-found", "No installation was found in these files");
	}
	if (all.length > 1) {
		throw new MigrationError("several-found", "More than one installation was found", {
			details: all.map(({ dataRoot: root }) => root || "/"),
		});
	}
	const [{ project, dataRoot }] = all;
	const database = below(dataRoot, project === "plus" ? `${PLUS_FOLDER}/${DATABASE}` : DATABASE);
	return { project, dataRoot, certbotRoot: certbotRootOf(paths, dataRoot), database };
};

// [old path below the data folder, NPMpro's path, whether it is the older name]; both projects are asked with every
// line, an upgraded folder can hold the older names
const DATA_FILES = [
	[new RegExp(`^custom_ssl/(?<name>${NUMBERED}/[a-z_]+\\.pem)$`, "u"), "tls/custom/", true],
	[new RegExp(`^tls/custom/(?<name>${NUMBERED}/[a-z_]+\\.pem)$`, "u"), "tls/custom/", false],
	[new RegExp(`^tls/mtls/(?<name>${NUMBERED}\\.pem)$`, "u"), "tls/mtls/", false],
	[/^nginx\/custom\/(?<name>[A-Za-z0-9._-]+\.conf)$/u, "custom_nginx/", true],
	[/^custom_nginx\/(?<name>(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+)$/u, "custom_nginx/", false],
	[/^nginx\/default_www\/(?<name>index\.html)$/u, "public/html/", true],
	[/^html\/(?<name>index\.html)$/u, "public/html/", false],
];
const CERTBOT_FILES = [
	new RegExp(`^archive/${NUMBERED}/[a-z]+\\d+\\.pem$`, "u"),
	new RegExp(`^renewal/${NUMBERED}\\.conf$`, "u"),
	/^accounts\/.+$/u,
];

// every pattern findLayout and selectFiles look for, wherever the data folder starts
const USEFUL = [
	/(?:^|\/)database\.sqlite(?:-wal|-journal)?$/u,
	DATA_MARKER,
	/(?:^|\/)letsencrypt\//u,
	...DATA_FILES.map(([pattern]) => new RegExp(pattern.source.replace("^", "(?:^|\\/)"), "u")),
];
/** Whether the search for the installation or for its files can do anything with a path */
const isUseful = (rel) => USEFUL.some((pattern) => pattern.test(rel));

// { target, slot, older, name }: name is the path below the data folder; what has one slot never comes from two places:
// a custom certificate is one folder, and an older file cannot stand where a newer folder is
const matchOf = (layout, rel) => {
	for (const suffix of SIDE_FILES)
		if (rel === `${layout.database}${suffix}`) return { target: `db/${DATABASE}${suffix}` };
	const { certbotRoot, dataRoot } = layout;
	if (certbotRoot !== null && rel.startsWith(`${certbotRoot}/`)) {
		const name = rel.slice(certbotRoot.length + 1);
		const target = `tls/certbot/${name}`;
		const taken = CERTBOT_FILES.some((pattern) => pattern.test(name)) && TYPES.certificates.files.allow(target);
		return taken ? { target: `data/${target}` } : null;
	}
	if (dataRoot !== "" && !rel.startsWith(`${dataRoot}/`)) return null;
	const name = dataRoot === "" ? rel : rel.slice(dataRoot.length + 1);
	for (const [pattern, folder, older] of DATA_FILES) {
		const match = pattern.exec(name);
		if (!match) continue;
		const [first] = match.groups.name.split("/");
		return { target: `data/${folder}${match.groups.name}`, slot: `${folder}${first}`, older, name };
	}
	return null;
};

/**
 * @param   {Object}  layout  from findLayout
 * @param   {string}  rel     a plain relative file path
 * @returns {?string}  "db/database.sqlite..." or "data/<path in NPMpro's data folder>", null for a file that stays out
 */
const targetOf = (layout, rel) => matchOf(layout, rel)?.target ?? null;

/**
 * The files to take: where an old and a new name lead to one place, the newer one wins
 *
 * @param   {Object}    layout  from findLayout
 * @param   {string[]}  paths   plain relative file paths
 * @returns {{ targets: Map<string, string>, older: string[] }}  path => target, and the paths that are left out for a
 *          newer one, below the data folder
 */
const selectFiles = (layout, paths) => {
	const found = [];
	const newer = new Set();
	for (const rel of paths) {
		const match = matchOf(layout, rel);
		if (!match) continue;
		found.push({ rel, ...match });
		if (!match.older) newer.add(match.slot);
	}
	const targets = new Map();
	const older = [];
	for (const file of found) {
		if (file.older && newer.has(file.slot)) older.push(file.name);
		else targets.set(file.rel, file.target);
	}
	return { targets, older: older.sort((a, b) => (a < b ? -1 : 1)) };
};

/** Whether a folder of the mounted import folder can hold a file that is taken */
const mayHold = (folder) => WANTED_FOLDERS.test(folder);

export { DATABASE, depthOf, findLayout, isUseful, mayHold, plainPath, selectFiles, targetOf };
