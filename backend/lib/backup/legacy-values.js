import { RESPONSE_BUFFERING_MODES } from "../response-buffering.js";
import { BackupError } from "./format.js";

// Values a backup from an older NPMpro holds in another form than the API's today. Response buffering of proxy hosts
// and custom locations was a switch (true wrote proxy_buffering off): 1 or 0 from a database export, true or false
// from a boolean column, "1" or "0" as text. Any other value that is not a mode comes from a broken or edited file: a
// restore refuses the file, a merge leaves the host out (merge-plan.js).
const COLUMN = "npmpro_proxy_response_buffering";
const TABLES = ["proxy_host", "npmpro_location"];
const OLD_VALUES = new Map([
	[1, "off_auto"],
	["1", "off_auto"],
	[true, "off_auto"],
	["true", "off_auto"],
	[0, "on_auto"],
	["0", "on_auto"],
	[false, "on_auto"],
	["false", "on_auto"],
]);

/**
 * Whether a row's response buffering can be written: one of the modes, or no value (the column default applies)
 *
 * @param   {Object}   row
 * @returns {boolean}
 */
const knownResponseBuffering = (row) => !Object.hasOwn(row, COLUMN) || RESPONSE_BUFFERING_MODES.includes(row[COLUMN]);

/**
 * The rows of a backup type with the old switch values as modes; every other value stays as it is
 *
 * @param   {Object<string, Object[]>}  rowsByTable
 * @returns {Object<string, Object[]>}  new arrays for the two tables, the other tables as they were
 */
const upgradeResponseBuffering = (rowsByTable) => {
	const out = { ...rowsByTable };
	for (const table of TABLES) {
		if (!Array.isArray(rowsByTable[table])) continue;
		out[table] = rowsByTable[table].map((row) =>
			Object.hasOwn(row, COLUMN) && OLD_VALUES.has(row[COLUMN])
				? { ...row, [COLUMN]: OLD_VALUES.get(row[COLUMN]) }
				: row,
		);
	}
	return out;
};

/**
 * Refuses a restore whose proxy hosts or custom locations hold a value that is no mode (after the mapping)
 *
 * @param   {Object}  data  loadStageData() of the restored types
 */
const assertKnownResponseBuffering = (data) => {
	for (const table of TABLES) {
		const row = (data?.proxy_hosts?.[table] ?? []).find((entry) => !knownResponseBuffering(entry));
		if (row) {
			throw new BackupError(
				"invalid-archive",
				`data/proxy_hosts.json: ${table} ${row.id} has an unknown ${COLUMN}`,
			);
		}
	}
};

/**
 * The proxy hosts a merge leaves out: their own value or one of their custom locations' is no mode
 *
 * @param   {Object}       data  loadStageData() of the merged types
 * @returns {Set<string>}  host ids as text
 */
const hostsWithUnknownResponseBuffering = (data) => {
	const rows = data?.proxy_hosts ?? {};
	const ids = new Set();
	for (const host of rows.proxy_host ?? []) {
		if (!knownResponseBuffering(host)) ids.add(String(host.id));
	}
	for (const location of rows.npmpro_location ?? []) {
		if (!knownResponseBuffering(location)) ids.add(String(location.proxy_host_id));
	}
	return ids;
};

export {
	assertKnownResponseBuffering,
	hostsWithUnknownResponseBuffering,
	knownResponseBuffering,
	upgradeResponseBuffering,
};
