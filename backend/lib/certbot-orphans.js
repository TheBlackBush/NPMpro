import { chmod, mkdir, readdir, rename } from "node:fs/promises";
import path from "node:path";
import { CONF_NAME, RENEWAL_DIR } from "./certbot-account.js";
import { rooted } from "./paths.js";

// The renewal confs of lineages whose certificate row is gone. certbot renews every conf in renewal/, so such a
// lineage would be renewed (and rate limited) for a certificate nobody uses. The conf is moved, never deleted; live/
// and archive/ stay where they are.

const ORPHAN_DIR = rooted("/data/tls/certbot/renewal-orphans");
const SHOWN_ORPHAN_DIR = "/data/tls/certbot/renewal-orphans/";
const NOT_CHECKED = "Orphan certbot lineages not checked:";
let zeroRowsWarned = false;

const stamp = (date) => date.toISOString().replace(/\D/gu, "").slice(0, 14);

const confsOf = async () => {
	try {
		return (await readdir(RENEWAL_DIR, { withFileTypes: true }))
			.filter((entry) => entry.isFile() && CONF_NAME.test(entry.name))
			.map((entry) => ({ name: entry.name, id: Number(CONF_NAME.exec(entry.name).groups.id) }));
	} catch (err) {
		if (err.code === "ENOENT" || err.code === "ENOTDIR") return [];
		throw err;
	}
};

const targetOf = async (name, now) => {
	const exists = (await readdir(ORPHAN_DIR)).includes(name);
	return path.join(ORPHAN_DIR, exists ? `${name}.${stamp(now())}` : name);
};

/**
 * Moves the renewal conf of every lineage without a certificate row to renewal-orphans/. Nothing is moved when the
 * rows could not be read or look empty, or while a restore or database move runs (the rows are not the truth then).
 * Each abort logs one warning; the one for empty rows only the first time in the process.
 *
 * @param   {{knownIds: () => Promise<number[]>, paused: () => boolean, log: {warn: Function, info: Function}, now: () => Date}} options
 * @returns {Promise<{moved: number[], aborted: ?string}>}
 */
const moveOrphanLineages = async ({ knownIds, paused, log, now }) => {
	const abort = (reason) => {
		log.warn(`${NOT_CHECKED} ${reason}`);
		return { moved: [], aborted: reason };
	};
	const confs = await confsOf();
	if (confs.length === 0) return { moved: [], aborted: null };
	if (paused()) return abort("a restore or database move is running");
	let ids;
	try {
		ids = await knownIds();
	} catch (err) {
		return abort(`the certificate rows could not be read (${err.message})`);
	}
	if (ids.length === 0) {
		// an instance without certificates would log this every run: once per process is enough
		const reason = "no certificate rows were read while renewal files exist";
		if (zeroRowsWarned) return { moved: [], aborted: reason };
		zeroRowsWarned = true;
		return abort(reason);
	}
	const known = new Set(ids);
	const orphans = confs.filter((conf) => !known.has(conf.id));
	if (orphans.length === 0) return { moved: [], aborted: null };
	await mkdir(ORPHAN_DIR, { recursive: true, mode: 0o700 });
	await chmod(ORPHAN_DIR, 0o700);
	const moved = [];
	for (const conf of orphans) {
		try {
			await rename(path.join(RENEWAL_DIR, conf.name), await targetOf(conf.name, now));
		} catch (err) {
			log.warn(`Certbot lineage npm-${conf.id} could not be moved to ${SHOWN_ORPHAN_DIR} (${err.message})`);
			continue;
		}
		log.warn(
			`Certbot lineage npm-${conf.id} has no certificate and is no longer renewed: its renewal file was moved to ${SHOWN_ORPHAN_DIR}`,
		);
		moved.push(conf.id);
	}
	return { moved, aborted: null };
};

export { moveOrphanLineages, ORPHAN_DIR };
