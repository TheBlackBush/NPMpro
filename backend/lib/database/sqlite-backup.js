import { mkdir, readdir, rename, rm } from "node:fs/promises";

const KEEP_BACKUPS = 5;
const BACKUP_PATTERN = /^database-.+\.sqlite$/u;
// outside BACKUP_PATTERN, so no later backup prunes it
const CONVERSION_PREFIX = "develop-conversion-";

/**
 * Copies the sqlite database before pending migrations change it, so an upgrade can be undone by restoring the copy
 * and starting the previous image. Keeps the newest few backups.
 *
 * @param   {Object}    options
 * @param   {string}    options.dir      the backup folder
 * @param   {Function}  options.copy     async (file) => void, writes a consistent copy of the database to file
 * @param   {Object}    options.log      { info }
 * @param   {string}    options.version  current database version
 * @param   {string}    options.reason   what the copy is for, in the log line
 * @param   {Function}  [options.now]    () => epoch ms
 * @returns {Promise}
 */
const backupSqlite = async ({ dir, copy, log, version, reason, now = Date.now, prefix = "database-" }) => {
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const stamp = new Date(now()).toISOString().replaceAll(/[:.]/gu, "-");
	const fileName = `${prefix}${stamp}-v${version}.sqlite`;
	const file = `${dir}/${fileName}`;
	// written under a name no check or pruning matches, so a copy that fails half way never counts as a backup
	const partial = `${dir}/.partial-${fileName}`;
	try {
		await copy(partial);
		await rename(partial, file);
	} catch (error) {
		await rm(partial, { force: true });
		throw error;
	}
	log.info(`Database backed up to ${file} before ${reason}`);

	const backups = (await readdir(dir)).filter((name) => BACKUP_PATTERN.test(name)).sort();
	for (const name of backups.slice(0, -KEEP_BACKUPS)) {
		await rm(`${dir}/${name}`, { force: true });
	}
};

/**
 * The copy before the conversion of an older develop image database: taken once (a start that fails and retries every
 * second must not replace the copy of the unconverted database) and never pruned
 *
 * @param   {Object}  options  see backupSqlite
 * @returns {Promise}
 */
const backupBeforeConversion = async (options) => {
	const names = await readdir(options.dir).catch(() => []);
	if (names.some((name) => name.startsWith(CONVERSION_PREFIX))) {
		options.log.info(`The database copy from before ${options.reason} is kept in ${options.dir}`);
		return;
	}
	await backupSqlite({ ...options, prefix: CONVERSION_PREFIX });
};

export { backupBeforeConversion, backupSqlite };
