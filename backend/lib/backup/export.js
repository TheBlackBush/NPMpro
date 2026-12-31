import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { cp, lstat, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { BackupError, FORMAT_VERSION } from "./format.js";
import { namedAccounts } from "./renewal-conf.js";
import { exportRows } from "./rows.js";
import { certificateFileFilter, selectRows } from "./select.js";
import { TYPES } from "./types.js";

const FILES_PREFIX = "files/";
const NUMERIC = /^\d+$/u;

const sha256 = (file) =>
	new Promise((resolve, reject) => {
		const hash = createHash("sha256");
		createReadStream(file)
			.on("error", reject)
			.on("data", (chunk) => hash.update(chunk))
			.on("end", () => resolve(hash.digest("hex")));
	});

// the regular files below dir as "/" separated paths; anything else (a symlink, a socket) is an error
const listFiles = async (dir, base = dir) => {
	const out = [];
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...(await listFiles(full, base)));
		else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join("/"));
		else throw new BackupError("invalid-archive", `${path.relative(base, full)} is not a regular file`);
	}
	return out;
};

// the filter for cp: regular files and folders the type allows; symlinks are never copied
const copyFilter =
	(dataDir, type, secrets, only = () => true) =>
	async (src) => {
		const rel = path.relative(dataDir, src).split(path.sep).join("/");
		if (!type.files.allow(rel) || (!secrets && type.files.secret(rel)) || !only(rel)) return false;
		const info = await lstat(src);
		return info.isFile() || info.isDirectory();
	};

const copyFiles = async ({ dataDir, stageDir, type, secrets, only }) => {
	for (const root of type.files.roots) {
		const from = path.join(dataDir, root);
		if (!existsSync(from)) continue;
		await cp(from, path.join(stageDir, "files", root), {
			recursive: true,
			verbatimSymlinks: true,
			filter: copyFilter(dataDir, type, secrets, only),
		});
	}
};

// a custom DDNS record's URL is for administrators, and a preset's details are for their owner: an export that must
// not carry them (a user who is no administrator) empties the secret of the custom rows and of every row of another owner
const withoutForeignSecrets = (rowsByTable, ownerId) =>
	Object.fromEntries(
		Object.entries(rowsByTable).map(([table, rows]) => [
			table,
			table === "npmpro_ddns_record"
				? rows.map((row) =>
						row.provider === "custom" || String(row.owner_user_id) !== String(ownerId)
							? { ...row, secret: null }
							: row,
					)
				: rows,
		]),
	);

// characters
const PART = 1024 ** 2;
// JSON.stringify(rowsByTable) in parts: the backend answers other requests between them
const jsonParts = function* (rowsByTable) {
	let before = "{";
	for (const [table, rows] of Object.entries(rowsByTable)) {
		let part = `${before}${JSON.stringify(table)}:[`;
		for (const [index, row] of rows.entries()) {
			part += `${index === 0 ? "" : ","}${JSON.stringify(row)}`;
			if (part.length < PART) continue;
			yield part;
			part = "";
		}
		yield `${part}]`;
		before = ",";
	}
	yield before === "{" ? "{}" : "}";
};

const writeData = async ({ knex, box, stageDir, types, secrets, items, customUrls, ownerId }) => {
	const counts = {};
	await knex.transaction(async (trx) => {
		for (const typeId of types) {
			const type = TYPES[typeId];
			if (type.tables.length === 0) continue;
			let rowsByTable = {};
			for (const { table, where } of type.tables) rowsByTable[table] = await exportRows(trx, table, where);
			if (type.exportFilter) rowsByTable = type.exportFilter(rowsByTable);
			rowsByTable = selectRows(typeId, rowsByTable, items?.[typeId]);
			if (customUrls === false) rowsByTable = withoutForeignSecrets(rowsByTable, ownerId);
			rowsByTable = secrets ? type.secrets.export(rowsByTable, box) : type.secrets.strip(rowsByTable);
			counts[typeId] = rowsByTable[type.tables[0].table].length;
			await writeFile(path.join(stageDir, "data", `${typeId}.json`), jsonParts(rowsByTable), {
				mode: 0o600,
			});
		}
	});
	return counts;
};

// the account ids a partial backup holds: undefined for all of them
const chosenAccounts = async (dataDir, ids, accounts) => {
	if (accounts === "none") return new Set();
	if (accounts !== "named") return;
	const texts = [];
	for (const id of ids) {
		const file = path.join(dataDir, "tls/certbot/renewal", `npm-${id}.conf`);
		if ((await lstat(file).catch(() => null))?.isFile()) texts.push(await readFile(file, "utf8"));
	}
	return namedAccounts(texts);
};

// ids as numbers where they are numeric
const numericItems = (items) =>
	Object.fromEntries(
		Object.entries(items).map(([typeId, ids]) => [
			typeId,
			ids.map((id) => (NUMERIC.test(String(id)) ? Number(id) : id)),
		]),
	);

/**
 * Writes the chosen types into stageDir: manifest.json, data/<type>.json and files/...
 *
 * @param   {Object}   options
 * @param   {Object}   options.knex
 * @param   {Object}   options.box
 * @param   {string}   options.dataDir
 * @param   {string}   options.stageDir
 * @param   {string[]} options.types     type ids
 * @param   {boolean}  options.secrets   whether secrets go into the backup
 * @param   {Object}   [options.items]   { [typeId]: ids[] }; only these rows (and child rows, certificate files) go in
 * @param   {string}   [options.accounts]  partial backups: ACME accounts: "named" (those the chosen certificates name),
 *                                         "none" or all
 * @param   {boolean}  [options.customUrls]  false (a non-admin): the URL of a custom DDNS record and the details of
 *                                           another owner's preset record are left out
 * @param   {number}   [options.ownerId]  the exporting user, whose preset secrets stay when customUrls is false
 * @param   {Object}   options.meta      { npmproVersion, dbVersion, dbMigrations, createdBy: { name, email },
 *                                         createdAt }
 * @returns {Promise<{ manifest: Object, summary: Object }>}
 */
const exportStage = async ({
	knex,
	box,
	dataDir,
	stageDir,
	types,
	secrets,
	items,
	accounts,
	customUrls,
	ownerId,
	meta,
}) => {
	await mkdir(path.join(stageDir, "data"), { recursive: true, mode: 0o700 });
	await mkdir(path.join(stageDir, "files"), { recursive: true, mode: 0o700 });
	const counts = await writeData({ knex, box, stageDir, types, secrets, items, customUrls, ownerId });
	for (const typeId of types) {
		const type = TYPES[typeId];
		const only =
			items?.certificates !== undefined && typeId === "certificates"
				? certificateFileFilter(items.certificates, await chosenAccounts(dataDir, items.certificates, accounts))
				: undefined;
		await copyFiles({ dataDir, stageDir, type, secrets, only });
		if (type.tables.length === 0) {
			const copied = await listFiles(path.join(stageDir, "files"));
			counts[typeId] = copied.filter((rel) => type.files.allow(rel)).length;
		}
	}
	const files = [];
	for (const rel of (await listFiles(path.join(stageDir, "files"))).sort((a, b) => (a < b ? -1 : Number(a > b)))) {
		const full = path.join(stageDir, "files", rel);
		files.push({ path: `${FILES_PREFIX}${rel}`, size: (await stat(full)).size, sha256: await sha256(full) });
	}
	const manifest = {
		format: FORMAT_VERSION,
		npmpro_version: meta.npmproVersion,
		created_at: meta.createdAt,
		created_by: meta.createdBy,
		secrets,
		types,
		counts,
		db_version: meta.dbVersion,
		db_migrations: [...(meta.dbMigrations ?? [])].sort((a, b) => (a < b ? -1 : Number(a > b))),
		files,
		...(items === undefined ? {} : { partial: true, items: numericItems(items) }),
	};
	await writeFile(path.join(stageDir, "manifest.json"), JSON.stringify(manifest, null, "\t"), { mode: 0o600 });
	const { format, created_at, npmpro_version } = manifest;
	const summary = { format, types, counts, created_at, npmpro_version, secrets };
	return { manifest, summary: items === undefined ? summary : { ...summary, partial: true } };
};

// the files below a stage folder; the folder itself must be a real directory (or absent)
const listStageFiles = async (dir, name) => {
	const info = await lstat(dir).catch(() => null);
	if (!info) return [];
	if (!info.isDirectory()) throw invalid(`${name} is not a directory`);
	return listFiles(dir);
};

const invalid = (reason) => new BackupError("invalid-archive", reason);

// a manifest file path that stays inside files/
const isStagePath = (value) =>
	typeof value === "string" &&
	value.startsWith(FILES_PREFIX) &&
	path.posix.normalize(value) === value &&
	value.split("/").every((part) => part !== "" && part !== "." && part !== "..");

/**
 * Checks an extracted stage against its manifest: every listed file exists with the listed size and hash, nothing
 * else is under files/, and data/ holds only the types the manifest names.
 *
 * @param   {string}  stageDir
 * @param   {Object}  manifest
 * @returns {Promise<void>}  rejects with BackupError("invalid-archive")
 */
const verifyStage = async (stageDir, manifest) => {
	if (!Array.isArray(manifest?.files) || !Array.isArray(manifest.types)) throw invalid("The manifest is incomplete");
	const present = new Set(
		(await listStageFiles(path.join(stageDir, "files"), "files")).map((rel) => `${FILES_PREFIX}${rel}`),
	);
	const listed = new Set();
	for (const entry of manifest.files) {
		if (!isStagePath(entry?.path)) throw invalid("The manifest lists an invalid file path");
		if (listed.has(entry.path)) throw invalid(`${entry.path} is listed twice`);
		listed.add(entry.path);
		// only paths the walk found are read: it has already refused every symlink under files/
		if (!present.has(entry.path)) throw invalid(`${entry.path} is missing`);
		const full = path.join(stageDir, entry.path);
		if ((await stat(full)).size !== entry.size || (await sha256(full)) !== entry.sha256) {
			throw invalid(`${entry.path} does not match the manifest`);
		}
	}
	for (const rel of present) {
		if (!listed.has(rel)) throw invalid(`${rel} is not in the manifest`);
	}
	for (const rel of await listStageFiles(path.join(stageDir, "data"), "data")) {
		const typeId = rel.endsWith(".json") ? rel.slice(0, -".json".length) : null;
		if (typeId === null || !manifest.types.includes(typeId)) throw invalid(`data/${rel} is not a chosen type`);
	}
};

export { exportStage, jsonParts, verifyStage };
