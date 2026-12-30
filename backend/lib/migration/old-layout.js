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
// what every installation has in its data folder, also one without a SQLite database
const DATA_MARKER =
	/(?<=^|\/)(?:(?:custom_ssl|nginx\/(?:proxy_host|default_host|default_www)|tls\/certbot)\/|keys\.json$)/u;
const DATA_MARKERS = new RegExp(DATA_MARKER, "gu");
// what NPMpro makes at its first start next to its database
const OWN_KEY = /(?:^|\/)npmpro\/(?:secret\.key|secret-key\.check)$/u;
const NUMBERED = "npm-\\d+";
// the folders, as they are mounted below the import folder, that can hold a file that is taken
const WANTED_FOLDERS = new RegExp(
	`^(?:data(?:/(?:npmplus|npmpro|html|custom_nginx(?:/.*)?|custom_ssl(?:/${NUMBERED})?|nginx(?:/(?:custom|default_www))?|tls(?:/(?:mtls|custom(?:/${NUMBERED})?|certbot(?:/(?:renewal|accounts(?:/.*)?|archive(?:/${NUMBERED})?))?))?))?|(?:data/)?letsencrypt(?:/(?:renewal|accounts(?:/.*)?|archive(?:/${NUMBERED})?))?)$`,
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

const databasesOf = (paths) => {
	const found = { npm: new Map(), plus: new Map(), own: new Map() };
	for (const rel of paths) {
		if (path.posix.basename(rel) !== DATABASE) continue;
		const folder = folderOf(rel);
		const name = path.posix.basename(folder);
		if (name === PLUS_FOLDER) found.plus.set(folderOf(folder), rel);
		else if (name === OWN_FOLDER) found.own.set(folderOf(folder), rel);
		else found.npm.set(folder, rel);
	}
	return found;
};

// the folders that hold what a data folder holds, whether there is a database in them or not
const signedFolders = (paths) => {
	const found = new Set();
	for (const rel of paths) {
		for (const { index } of rel.matchAll(DATA_MARKERS)) found.add(rel.slice(0, Math.max(0, index - 1)));
	}
	return found;
};

// certbot's folder of this installation: in the data folder, or next to it or to a folder above it. One that lies
// anywhere else belongs to a copy or a website
const certbotRootOf = (paths, dataRoot) => {
	const places = [below(dataRoot, "tls/certbot")];
	for (let folder = dataRoot; folder !== ""; ) {
		folder = folderOf(folder);
		places.push(below(folder, "letsencrypt"), below(folder, "etc/letsencrypt"));
	}
	places.push(below(dataRoot, "letsencrypt"), below(dataRoot, "etc/letsencrypt"));
	const holds = (place) =>
		!(dataRoot === place || dataRoot.startsWith(`${place}/`)) && paths.some((rel) => rel.startsWith(`${place}/`));
	return places.find(holds) ?? null;
};

/**
 * The installation these files belong to, wherever its folder starts. Not every database is one: a data folder holds
 * websites, and copies lie around. The one whose folder looks like an installation is taken.
 *
 * @param   {string[]}  paths  plain relative file paths
 * @returns {{ project: "npm" | "plus", dataRoot: string, certbotRoot: ?string, database: string, others: string[] }}
 *          others: the databases that are left out
 */
const findLayout = (paths) => {
	const { npm, plus, own } = databasesOf(paths);
	const signed = signedFolders(paths);
	const all = [
		// the folder of the fork is a sign by itself
		...[...plus].map(([dataRoot, database]) => ({ project: "plus", dataRoot, database, isSigned: true })),
		// a data folder that was used with both holds the fork's folder: the database next to it is a leftover
		...[...npm].map(([dataRoot, database]) => ({
			project: "npm",
			dataRoot,
			database,
			isSigned: signed.has(dataRoot) && !plus.has(dataRoot),
		})),
	];
	const installations = all.filter(({ isSigned }) => isSigned);
	const keyed = new Set(paths.filter((rel) => OWN_KEY.test(rel)).map(folderOf));
	const looksOwn = ([root, rel]) => signed.has(root) || keyed.has(folderOf(rel));
	if (installations.length === 0 ? own.size > 0 : [...own].some(looksOwn)) {
		throw new MigrationError("npmpro-data", "This is the data of an NPMpro, restore a backup of it instead");
	}
	const found = installations.length > 0 ? installations : all;
	// an installation without a database next to it: any other database is a copy from before it used a server
	const isCovered = (folder) =>
		all.some(({ dataRoot }) => dataRoot === "" || `${folder}/`.startsWith(`${dataRoot}/`));
	if (installations.length === 0 && ![...signed].every(isCovered)) {
		throw new MigrationError("no-sqlite", "The installation has no SQLite database: it uses a database server");
	}
	if (found.length === 0) {
		throw new MigrationError("nothing-found", "No installation was found in these files");
	}
	if (found.length > 1) {
		throw new MigrationError("several-found", "More than one installation was found", {
			details: found.map(({ dataRoot: root }) => root || "/"),
		});
	}
	const [taken] = found;
	const others = [...npm.values(), ...plus.values(), ...own.values()].filter((rel) => rel !== taken.database);
	return {
		project: taken.project,
		dataRoot: taken.dataRoot,
		certbotRoot: certbotRootOf(paths, taken.dataRoot),
		database: taken.database,
		others: others.sort((a, b) => (a < b ? -1 : 1)),
	};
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
	OWN_KEY,
	/(?:^|\/)letsencrypt\//u,
	...DATA_FILES.map(([pattern]) => new RegExp(pattern.source.replace("^", "(?:^|\\/)"), "u")),
];
/** Whether the search for the installation or for its files can do anything with a path */
const isUseful = (rel) => USEFUL.some((pattern) => pattern.test(rel));

// the folders of the user's own nginx configuration, under the old and the new name
const CUSTOM_FOLDER = /(?:^|\/)(?:custom_nginx|nginx\/custom)\//u;
const NEW_CUSTOM_FOLDER = /(?:^|\/)custom_nginx\//u;
// not printable as it is: control and format characters, line separators
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

// name is a path below the data folder, or one that ends anywhere in it; a folder ends with a slash
const isCustomName = (rel) =>
	CUSTOM_FOLDER.test(rel) && (NEW_CUSTOM_FOLDER.test(rel) || rel.endsWith(".conf") || rel.endsWith("/"));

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

/**
 * The custom nginx files of the installation that are not taken: their names or folders are not accepted
 *
 * @param   {Object}    layout  from findLayout
 * @param   {string[]}  listed  the file paths selectFiles is asked with
 * @param   {Set}       left    the custom paths the listing did not keep, a folder with a slash at its end
 * @returns {string[]}  below the data folder, safe to show
 */
const skippedCustom = (layout, listed, left) => {
	const root = layout.dataRoot === "" ? "" : `${layout.dataRoot}/`;
	const names = [...left, ...listed.filter((rel) => isCustomName(rel) && targetOf(layout, rel) === null)]
		.filter((rel) => rel.startsWith(root))
		.map((rel) => rel.slice(root.length))
		.filter((name) => name.startsWith("custom_nginx/") || (name.startsWith("nginx/custom/") && isCustomName(name)));
	return [...new Set(names)].sort((a, b) => (a < b ? -1 : 1)).map((name) => name.replace(UNPRINTABLE, "\uFFFD"));
};

/** Whether a folder of the mounted import folder can hold a file that is taken */
const mayHold = (folder) => WANTED_FOLDERS.test(folder);

export {
	DATABASE,
	depthOf,
	findLayout,
	isCustomName,
	isUseful,
	mayHold,
	plainPath,
	selectFiles,
	skippedCustom,
	targetOf,
};
