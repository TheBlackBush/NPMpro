import { writeFile } from "node:fs/promises";
import { applyDefaultSite, assertDefaultSiteMeta } from "../lib/default-site.js";
import errs from "../lib/error.js";
import { rooted } from "../lib/paths.js";
import { DEDICATED_IDS, HIDDEN_IDS, isDedicatedSettingId } from "../lib/setting-ids.js";
import { forReader, forReaderRows } from "../lib/token-filter.js";
import { sealedValues } from "../lib/value-registry.js";
import settingModel from "../models/setting.js";
import internalAuditLog from "./audit-log.js";
import internalNginx from "./nginx.js";
import { runtimeExclusive } from "./runtime-queue.js";

// A row of a setting that holds sealed values never leaves with them: the registry names the meta keys, and each
// is replaced by `<key>_set`
const SEALED_META_KEYS = sealedValues()
	.filter((entry) => entry.store.startsWith("setting:") && entry.metaKey)
	.reduce(
		(byId, entry) => byId.set(entry.rowFilter.id, [...(byId.get(entry.rowFilter.id) ?? []), entry.metaKey]),
		new Map(),
	);

const sanitizeRow = (row) => {
	const keys = SEALED_META_KEYS.get(row?.id);
	if (!keys) return row;
	const meta = { ...row.meta };
	for (const key of keys) {
		const value = meta[key];
		delete meta[key];
		meta[`${key}_set`] = Boolean(value);
	}
	return { ...row, meta };
};

// the row as the API shows it (sealed values replaced), before the reader's filter
const readRow = async (id) => {
	const row = await settingModel.query().where("id", id).first();
	if (!row?.id || HIDDEN_IDS.includes(row.id)) {
		throw new errs.ItemNotFoundError(id);
	}
	return sanitizeRow(row);
};

const internalSetting = {
	/**
	 * @param  {Access}  access
	 * @param  {Object}  data
	 * @param  {String}  data.id  the fields to change come with it
	 * @return {Promise<Object>}  the row as the API shows it (sealed values replaced by `<key>_set`)
	 */
	update: async (access, data) => {
		access.canAdmin();
		const refused = () => new errs.ValidationError("This setting has its own endpoint under /api/settings");
		if (isDedicatedSettingId(data.id)) throw refused();

		const existingRow = await readRow(data.id);
		if (DEDICATED_IDS.includes(existingRow.id)) throw refused();

		const merged = { ...existingRow, ...data };
		if (["html", "redirect"].includes(merged.value) && !String(merged.meta?.[merged.value] ?? "").trim()) {
			throw new errs.ValidationError(`meta.${merged.value} is required for ${merged.value}`);
		}
		const save = () => settingModel.query().where({ id: data.id }).patch(data);
		if (merged.id === "default-site") {
			assertDefaultSiteMeta(merged.meta ?? {});
			// in the runtime settings queue, like the host configs: a runtime save's nginx -t never sees it half written,
			// and the row is saved before the next queued change starts. The config is tested and loaded (with the HTML
			// page written first in html mode) before the row is saved; on any failure the saved row's page and config
			// are put back and the row is not changed.
			await runtimeExclusive(() =>
				applyDefaultSite(internalNginx, merged, existingRow, {
					writeHtml: (html) => writeFile(rooted("/data/public/html/index.html"), html, { encoding: "utf8" }),
					save,
				}),
			);
		} else {
			await save();
		}

		const row = await readRow(data.id);

		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "setting",
			meta: row,
		});
		return forReader(access, `settings-row:${row.id}`, row);
	},

	/**
	 * @param  {Access}   access
	 * @param  {Object}   data
	 * @param  {String}   data.id
	 * @return {Promise<Object>}  the row as the API shows it (sealed values replaced by `<key>_set`)
	 */
	get: async (access, data) => {
		access.canAdmin();

		const row = await readRow(data.id);
		return forReader(access, `settings-row:${row.id}`, row);
	},

	/**
	 * @param   {Access}  access
	 * @returns {Promise<Object[]>}  the visible rows, sealed values replaced by `<key>_set`
	 */
	getAll: async (access) => {
		access.canAdmin();
		const rows = await settingModel.query().orderBy("description", "ASC");
		return forReaderRows(access, rows.filter((row) => !HIDDEN_IDS.includes(row.id)).map(sanitizeRow));
	},
};

export default internalSetting;
