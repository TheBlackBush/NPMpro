// The takeover of an installation of nginx-proxy-manager or NPMplus: what the wizard shows, without React. The only
// frontend file that names the two projects; the translations get the names as arguments: {npm}, {plus} and {project}.

import { importOptional } from "./ChunkReload.js";
import { isMoveActive } from "./DatabaseMove.js";

export const PROJECTS = {
	npm: {
		name: "nginx-proxy-manager",
		file: "npm-export.tar.gz",
		// the way for an installation with a database server
		guide: "https://github.com/TheBlackBush/NPMpro/wiki/Migrating-from-Nginx-Proxy-Manager#with-the-old-folders",
		command:
			"docker stop npm\n(umask 077; docker run --rm --volumes-from npm:ro alpine tar -C / -cz --exclude=data/logs data etc/letsencrypt > npm-export.tar.gz)",
	},
	plus: {
		name: "NPMplus",
		file: "npmplus-export.tar.gz",
		guide: "https://github.com/TheBlackBush/NPMpro/wiki/Upgrading-from-NPMplus",
		command:
			"docker stop npmplus\n(umask 077; docker run --rm --volumes-from npmplus:ro alpine tar -C / -cz --exclude=data/nginx/logs --exclude='data/nginx/*.log*' --exclude=data/goaccess data > npmplus-export.tar.gz)",
	},
};

/** Opens the window. A chunk of its own: few instances ever need it, so it stays out of the startup files */
export const openMigration = async () => {
	// optional: the page works without it, so a failed load says so in place of reloading the page
	const { showMigrationModal } = await importOptional(() => import("src/modals/MigrationModal"));
	showMigrationModal();
};

export const STEPS = ["source", "preview", "database", "result"];
/** The kinds of the preview in the order of the menu, with their label ids */
export const KINDS = [
	["proxyHosts", "proxy-hosts"],
	["redirectionHosts", "redirection-hosts"],
	["deadHosts", "dead-hosts"],
	["streams", "streams"],
	["certificates", "certificates"],
	["accessLists", "access-lists"],
	["dnsCredentials", "dns-credentials"],
	["users", "users"],
	["customNginx", "migration.custom-nginx"],
	["settingsDefaultSite", "settings.backup.type.settings_default_site"],
];
/** The reasons an instance is in use, as text; each reason is the id of its label: label(id) */
export const reasonText = (reasons, label) => reasons.map(label).join(", ");

// a note that only informs; every other one needs something from the user
const CHANGED = new Set(["cache-assets", "block-exploits", "websockets", "provider-changed"]);

/** Only an instance on its default SQLite file is asked: a server that is in use already is filled directly */
export const asksForDatabase = (database) => database?.source === "default";

export const stepsFor = (database) => STEPS.filter((step) => step !== "database" || asksForDatabase(database));

// the default site has raw setting values as its items, not names: those stay out of the list
const namesOf = (preview, key) => (key === "settingsDefaultSite" ? [] : (preview.items[key] ?? []));

/**
 * A React key for each entry of a list whose texts can repeat (two certificates with one name)
 *
 * @returns {Array<{ key: string, item: * }>}
 */
export const keyed = (items, textOf = String) => {
	const seen = new Map();
	return items.map((item) => {
		const text = textOf(item);
		const nth = seen.get(text) ?? 0;
		seen.set(text, nth + 1);
		return { key: `${nth}:${text}`, item };
	});
};

/** How many entries a list does not show: the preview holds at most 200 names of a kind or note. No list: none */
export const unlisted = (shown, count) => (shown.length > 0 ? Math.max(0, count - shown.length) : 0);

/**
 * @param   {Object}   preview
 * @param   {Object}   choices  { users, customNginx }
 * @returns {Array<{ key: string, labelId: string, count: number, names: string[] }>}  what comes over, empty kinds out
 */
export const takenKinds = (preview, { users, customNginx }) =>
	KINDS.filter(([key]) => (key !== "users" || users) && (key !== "customNginx" || customNginx))
		.map(([key, labelId]) => ({ key, labelId, count: preview.counts[key], names: namesOf(preview, key) }))
		.filter(({ count }) => count > 0);

export const splitNotes = (notes) => ({
	changed: notes.filter(({ code }) => CHANGED.has(code)),
	attention: notes.filter(({ code }) => !CHANGED.has(code)),
});

/** Whether a failed takeover can be tried again without the custom nginx files */
export const canRetryWithoutCustom = (error, { customNginx }, preview) =>
	customNginx &&
	preview.counts.customNginx > 0 &&
	error?.payload?.error?.message_i18n === "backup.error.nginx-failed";

/** Whether the installation has no SQLite database: it can only be upgraded in place, as the wiki describes */
export const needsServerGuide = (error) => error?.payload?.error?.message_i18n === "migration.error.no-sqlite";

/** Whether the preview is gone (30 minutes, a restart): the files have to be chosen again */
export const isExpired = (error) =>
	["backup.error.token-expired", "migration.error.session-expired"].includes(error?.payload?.error?.message_i18n);

/**
 * Whether the apply got no answer of the backend (the network, or an error page of nginx): the takeover may have
 * finished or still run, so it is not offered again
 */
export const answerLost = (error) => {
	const answer = error?.payload?.error;
	return !answer || answer.message_i18n === "error.network";
};

/**
 * What the request that starts the move left behind when its answer got lost: the running move to follow, the finished
 * one, or nothing to go by (the backend may still be testing the target, so "no move yet" proves nothing)
 *
 * @param   {?Object} database  GET /database, null when it could not be read
 * @param   {string}  engine    the target's
 * @returns {{ moveId: string } | { result: "restarted" | "unknown" }}
 */
export const lostMoveAnswer = (database, engine) => {
	const move = database?.move;
	if (isMoveActive(move) && move.target?.engine === engine) return { moveId: move.id };
	return { result: database?.engine === engine ? "restarted" : "unknown" };
};

const MOVE_SEARCH_MS = 30_000;
const MOVE_SEARCH_PAUSE_MS = 1000;

/**
 * Looks for the move whose request got no answer. One read is not enough: it can fail with the request before it, or
 * reach the backend before the move does. So GET /database is asked again until the move shows up, running or finished,
 * for at most 30 seconds, also when a read never answers
 *
 * @param   {Object}   options
 * @param   {string}   options.engine   the target's
 * @param   {Function} options.read     () => Promise: GET /database
 * @param   {Function} options.wait     (ms) => Promise
 * @param   {Function} options.stopped  () => boolean: nobody waits for the answer any more
 * @returns {Promise<?{ moveId?: string, database?: Object, result?: "restarted" | "unknown" }>} lostMoveAnswer of the
 *          read that found the move, with that read; "unknown" after the 30 seconds; null when stopped
 */
export const findLostMove = async ({ engine, read, wait, stopped }) => {
	let expired = false;
	const limit = wait(MOVE_SEARCH_MS).then(() => {
		expired = true;
		return { result: "unknown" };
	});
	const search = async () => {
		while (!(expired || stopped())) {
			// biome-ignore lint/performance/noAwaitInLoops: a poll, each read waits for the answer before the next
			const database = await read().catch(() => null);
			const found = lostMoveAnswer(database, engine);
			if (found.result !== "unknown") return stopped() ? null : { ...found, database };
			await wait(MOVE_SEARCH_PAUSE_MS);
		}
		return null;
	};
	const found = await Promise.race([search(), limit]);
	return stopped() ? null : found;
};

/**
 * Whether the result may offer to save usernames: with no move, or after a finished one. While a move runs, or can be
 * tried again, or may still run, a name saved now would land in the database that is being left
 *
 * @param   {?Object} move  { result }, null when no move has ended
 * @param   {boolean} busy  a move is being started or runs
 */
export const offersUsernames = (move, busy) => !busy && (move === null || move.result === "restarted");

/**
 * What came over, in the order of the menu. Custom nginx files have no rows, so the answer does not count them: their
 * number is the preview's
 *
 * @returns {Array<{ key: string, labelId: string, count: number }>}
 */
export const resultKinds = (result, preview, { customNginx }) =>
	KINDS.map(([key, labelId]) => {
		const custom = customNginx ? preview.counts.customNginx : 0;
		return { key, labelId, count: key === "customNginx" ? custom : result.counts[key] };
	}).filter(({ count }) => count > 0);

// the takeover runs as a restore, whose texts speak of a backup
const OWN_TEXTS = {
	"backup.error.token-expired": "migration.error.session-expired",
	"backup.error.nginx-failed": "migration.failed.nginx",
	"backup.error.restore-failed": "migration.failed.restore",
	"backup.error.rollback-failed": "migration.failed.rollback",
	"backup.error.busy": "migration.failed.busy",
};

/** The error as the wizard shows it */
export const takeoverError = (error) => {
	const answer = error?.payload?.error;
	const own = OWN_TEXTS[answer?.message_i18n];
	return own ? { payload: { ...error.payload, error: { ...answer, message_i18n: own } } } : error;
};
