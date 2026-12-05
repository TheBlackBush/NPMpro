import { TYPES } from "../backup/types.js";
import { InstanceKeyError } from "../instance-key.js";
import { createSecretBox } from "../secret-box.js";
import { sealedValues } from "../value-registry.js";

// The sealed value walker (item 44, PR 4): every sealed value the value registry names is listed, sampled, opened,
// re-sealed with another key or cleared from here, so a new sealed entry of the registry is walked without a change.
// Nothing here logs, returns in an error or prints a value; the functions that write run in the transaction they get.
// A value of database.json (the registry's file: store) is not a row: it is handled by the rotation and the start check,
// and the refusal of forget when database.json cannot be opened (R14) belongs to the command (Task 4.9), not to this walker.

const SEALED_PREFIX = "v1:";
const LEGACY_TOTP_STORE = "auth";

const isSealed = (value) => typeof value === "string" && value.startsWith(SEALED_PREFIX);
const fixedBox = (key) => createSecretBox({ forEncrypt: () => key, current: () => key });
const labelOf = (entry) => `${entry.store}.${entry.key}`;
const isLegacyPlain = (entry, value) => entry.store === LEGACY_TOTP_STORE && !isSealed(value);
const hasText = (value) => typeof value === "string" && value !== "";
const flag = (value) => Boolean(Number(value));

const parseMeta = (meta) => {
	if (typeof meta === "string") {
		try {
			return JSON.parse(meta) ?? {};
		} catch {
			return {};
		}
	}
	return meta ?? {};
};

// the rows of an entry that hold a non-empty value: [{ entry, id, value, userId? }]; sample: at most one sealed value
const itemsOf = async (knex, entry, sample = false) => {
	if (entry.metaKey) {
		const row = await knex(entry.table).where(entry.rowFilter).first("id", entry.column);
		const value = row ? parseMeta(row[entry.column])[entry.metaKey] : undefined;
		return hasText(value) && (!sample || isSealed(value)) ? [{ entry, id: row.id, value }] : [];
	}
	const columns = [entry.idColumn, entry.column, ...(entry.table === LEGACY_TOTP_STORE ? ["user_id"] : [])];
	const query = knex(entry.table).select(columns).whereNotNull(entry.column).whereNot(entry.column, "");
	for (const [column, wanted] of Object.entries(entry.rowFilter ?? {})) query.whereIn(column, [wanted].flat());
	if (sample) query.where(entry.column, "like", `${SEALED_PREFIX}%`).limit(1);
	const rows = await query.orderBy(entry.idColumn);
	return rows.map((row) => ({
		entry,
		id: row[entry.idColumn],
		value: row[entry.column],
		...(row.user_id === undefined ? {} : { userId: row.user_id }),
	}));
};

const writeValue = async (trx, entry, id, value) => {
	if (entry.metaKey) {
		const row = await trx(entry.table).where(entry.rowFilter).first(entry.column);
		const meta = parseMeta(row?.[entry.column]);
		if (value === undefined) delete meta[entry.metaKey];
		else meta[entry.metaKey] = value;
		await trx(entry.table)
			.where(entry.rowFilter)
			.update({ [entry.column]: JSON.stringify(meta) });
		return;
	}
	await trx(entry.table)
		.where({ [entry.idColumn]: id })
		.update({ [entry.column]: value });
};

/**
 * The payload of a sealed text. A legacy plain TOTP secret (not sealed) counts as open and is returned as it is.
 *
 * @param   {Buffer}  key
 * @param   {String}  text
 * @returns {*}
 */
const openWith = (key, text) => (isSealed(text) ? fixedBox(key).decrypt(text) : text);

const opens = (key, entry, value) => {
	if (isLegacyPlain(entry, value)) return true;
	if (!isSealed(value)) return false;
	try {
		openWith(key, value);
		return true;
	} catch {
		return false;
	}
};

/**
 * Every non-empty sealed value the registry names, except the file values.
 *
 * @param   {Object}  knex
 * @returns {Promise<Array<{entry: Object, id: *, value: String, userId?: *}>>}
 */
const listSealed = async (knex) => {
	const found = [];
	for (const entry of rowEntries()) found.push(...(await itemsOf(knex, entry)));
	return found;
};

/**
 * At most one sealed value per entry, for the start check: [{ value }].
 *
 * @param   {Object}  knex
 * @returns {Promise<Array<{value: String}>>}
 */
const sampleSealed = async (knex) => {
	const found = [];
	for (const entry of rowEntries()) {
		for (const { value } of await itemsOf(knex, entry, true)) found.push({ value });
	}
	return found;
};

/**
 * Re-seals every value with newKey, inside the transaction. The payload is unchanged; a legacy plain TOTP secret is
 * sealed as { totp }. A value oldKey cannot open stops the walk (the caller rolls the transaction back).
 *
 * @param   {Object}  trx
 * @param   {Buffer}  oldKey
 * @param   {Buffer}  newKey
 * @returns {Promise<Object>}  the number of values re-sealed per entry
 */
const resealAll = async (trx, oldKey, newKey) => {
	const sealer = fixedBox(newKey);
	const counts = {};
	for (const entry of rowEntries()) {
		counts[labelOf(entry)] = 0;
		for (const { id, value } of await itemsOf(trx, entry)) {
			let payload;
			if (isSealed(value)) {
				try {
					payload = openWith(oldKey, value);
				} catch {
					throw new InstanceKeyError(
						`The saved value ${labelOf(entry)} (${id}) cannot be opened with the current key`,
					);
				}
			} else if (isLegacyPlain(entry, value)) payload = { totp: value };
			else continue;
			await writeValue(trx, entry, id, sealer.encrypt(payload));
			counts[labelOf(entry)] += 1;
		}
	}
	return counts;
};

const fullRow = (trx, table, id) => trx(table).where({ id }).first();

// the empty state of each entry, the one a restore without secrets leaves
const CLEAR_META = (trx, { entry, id }) => writeValue(trx, entry, id, undefined);

const CLEARERS = {
	npmpro_dns_credential: (trx, { entry, id }, key) => writeValue(trx, entry, id, fixedBox(key).encrypt({})),
	npmpro_ddns_record: async (trx, { id }) => {
		const row = await fullRow(trx, "npmpro_ddns_record", id);
		const { npmpro_ddns_record: rows } = TYPES.ddns.restoreRows({ npmpro_ddns_record: [{ ...row, secret: null }] });
		const [restarted] = rows;
		await trx("npmpro_ddns_record")
			.where({ id })
			.update({
				secret: null,
				enabled: flag(restarted.enabled),
				state: restarted.state,
				failures: restarted.failures,
				next_try_on: restarted.next_try_on,
				error: restarted.error,
				meta:
					restarted.meta !== null && typeof restarted.meta === "object"
						? JSON.stringify(restarted.meta)
						: restarted.meta,
			});
	},
	npmpro_webhook: async (trx, { entry, id }) => {
		const row = await fullRow(trx, "npmpro_webhook", id);
		// a lost URL or secret leaves the whole row unusable; a lost previous secret is only dropped
		const emptied = { ...row, [entry.column]: entry.column === "previous_secret" ? null : "" };
		const {
			npmpro_webhook: [restored],
		} = TYPES.webhooks.restoreRows({ npmpro_webhook: [emptied] });
		await trx("npmpro_webhook")
			.where({ id })
			.update({
				enabled: flag(restored.enabled),
				disabled_reason: restored.disabled_reason ?? null,
				url: restored.url,
				url_hint: restored.url_hint,
				secret: restored.secret,
				previous_secret: restored.previous_secret,
				previous_secret_until: restored.previous_secret_until,
				failing_since: restored.failing_since,
			});
	},
	npmpro_backup_schedule: (trx, { id }) =>
		trx("npmpro_backup_schedule").where({ id }).update({ passphrase: null, enabled: false, next_run_at: null }),
	// the EAB pair serves one registration: when either value is lost, both go
	npmpro_acme_account: (trx, { id }) =>
		trx("npmpro_acme_account").where({ id }).update({ eab_kid: null, eab_hmac_key: null }),
	auth: (trx, { id }) => trx("auth").where({ id }).delete(),
};

// a sealed table entry is handled when its values are found (a settings meta key or an id column) and it has a clearer
const clearerOf = (entry) => (entry.metaKey ? CLEAR_META : CLEARERS[entry.table]);
const resealable = (entry) => Boolean(entry.metaKey || (entry.table && entry.idColumn && entry.column));
const handles = (entry) => resealable(entry) && typeof clearerOf(entry) === "function";

// the table entries of the registry; one the walker has no handling for stops the walk with a named error
const rowEntries = () =>
	sealedValues()
		.filter((entry) => !entry.store.startsWith("file:"))
		.map((entry) => {
			if (!handles(entry))
				throw new InstanceKeyError(`The sealed value ${labelOf(entry)} has no walker handling`);
			return entry;
		});

const clearItem = (trx, item, key) => {
	const clear = item.entry.metaKey
		? (t, one) => writeValue(t, one.entry, one.id, undefined)
		: CLEARERS[item.entry.table];
	return clear(trx, item, key);
};

/**
 * Clears, inside the transaction, every value key cannot open, to the empty state a restore without secrets leaves
 * (a setting key removed, a webhook or DDNS record off, a schedule paused, a TOTP factor deleted).
 *
 * @param   {Object}  trx
 * @param   {Buffer}  key
 * @returns {Promise<Array<{entry: String, id: *, userId?: *}>>}  what was cleared
 */
const forgetUnopenable = async (trx, key) => {
	const cleared = [];
	for (const entry of rowEntries()) {
		for (const item of await itemsOf(trx, entry)) {
			if (opens(key, entry, item.value)) continue;
			await clearItem(trx, item, key);
			cleared.push({
				entry: labelOf(entry),
				id: item.id,
				...(item.userId === undefined ? {} : { userId: item.userId }),
			});
		}
	}
	return cleared;
};

export { forgetUnopenable, handles, listSealed, openWith, resealAll, sampleSealed };
