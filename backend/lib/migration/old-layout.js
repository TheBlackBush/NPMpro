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

const below = (root, rel) => (root === "" ? rel : `${root}/${rel}`);
const depthOf = (rel) => rel.split("/").length;
const folderOf = (rel) => (rel.includes("/") ? path.posix.dirname(rel) : "");

/**
 * @param   {string}  raw  the path of an archive entry
 * @returns {?string}  the plain relative path, null for one that leaves the archive
 */
const plainPath = (raw) => {
	if (typeof raw !== "string" || raw.includes("\0")) return null;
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

// the folder of certbot: inside the data folder, or a folder named letsencrypt anywhere (the shortest path)
const certbotRootOf = (paths, dataRoot) => {
	const inside = below(dataRoot, "tls/certbot");
	if (paths.some((rel) => rel.startsWith(`${inside}/`))) return inside;
	const found = new Set();
	for (const rel of paths) {
		const parts = rel.split("/");
		const at = parts.indexOf("letsencrypt");
		if (at !== -1 && at < parts.length - 1) found.add(parts.slice(0, at + 1).join("/"));
	}
	return [...found].sort((a, b) => depthOf(a) - depthOf(b) || (a < b ? -1 : 1))[0] ?? null;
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
	const all = [
		...[...roots.plus].map((root) => ({ project: "plus", dataRoot: root })),
		...[...roots.npm].filter((root) => !roots.plus.has(root)).map((root) => ({ project: "npm", dataRoot: root })),
	];
	if (all.length === 0) {
		if (paths.some((rel) => DATA_MARKER.test(rel))) {
			throw new MigrationError("no-sqlite", "The installation has no SQLite database: it uses a database server");
		}
		throw new MigrationError("nothing-found", "No installation was found in these files");
	}
	if (all.length > 1) {
		throw new MigrationError("several-found", "More than one installation was found", {
			details: all.map((found) => found.dataRoot || "/"),
		});
	}
	const [{ project, dataRoot }] = all;
	const database = below(dataRoot, project === "plus" ? `${PLUS_FOLDER}/${DATABASE}` : DATABASE);
	return { project, dataRoot, certbotRoot: certbotRootOf(paths, dataRoot), database };
};

// [old path below the data folder, NPMpro's path]; both projects are asked with every line, an upgraded folder can hold
// the older names
const DATA_FILES = [
	[new RegExp(`^custom_ssl/(?<name>${NUMBERED}/[a-z_]+\\.pem)$`, "u"), "tls/custom/"],
	[new RegExp(`^tls/custom/(?<name>${NUMBERED}/[a-z_]+\\.pem)$`, "u"), "tls/custom/"],
	[new RegExp(`^tls/mtls/(?<name>${NUMBERED}\\.pem)$`, "u"), "tls/mtls/"],
	[/^nginx\/custom\/(?<name>[A-Za-z0-9._-]+\.conf)$/u, "custom_nginx/"],
	[/^custom_nginx\/(?<name>(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+)$/u, "custom_nginx/"],
	[/^nginx\/default_www\/(?<name>index\.html)$/u, "public/html/"],
	[/^html\/(?<name>index\.html)$/u, "public/html/"],
];
const CERTBOT_FILES = [
	new RegExp(`^archive/${NUMBERED}/[a-z]+\\d+\\.pem$`, "u"),
	new RegExp(`^renewal/${NUMBERED}\\.conf$`, "u"),
	/^accounts\/.+$/u,
];

/**
 * @param   {Object}  layout  from findLayout
 * @param   {string}  rel     a plain relative file path
 * @returns {?string}  "db/database.sqlite..." or "data/<path in NPMpro's data folder>", null for a file that stays out
 */
const targetOf = (layout, rel) => {
	for (const suffix of SIDE_FILES) if (rel === `${layout.database}${suffix}`) return `db/${DATABASE}${suffix}`;
	const { certbotRoot, dataRoot } = layout;
	if (certbotRoot !== null && rel.startsWith(`${certbotRoot}/`)) {
		const name = rel.slice(certbotRoot.length + 1);
		const target = `tls/certbot/${name}`;
		const taken = CERTBOT_FILES.some((pattern) => pattern.test(name)) && TYPES.certificates.files.allow(target);
		return taken ? `data/${target}` : null;
	}
	if (dataRoot !== "" && !rel.startsWith(`${dataRoot}/`)) return null;
	const name = dataRoot === "" ? rel : rel.slice(dataRoot.length + 1);
	for (const [pattern, folder] of DATA_FILES) {
		const match = pattern.exec(name);
		if (match) return `data/${folder}${match.groups.name}`;
	}
	return null;
};

export { DATABASE, findLayout, plainPath, targetOf };
