import { migrate as logger } from "../logger.js";

const migrateName = "traffic_local_split";

const COUNTS = ["traffic_minute", "traffic_hour"];
const VISITORS = "traffic_visitor";
const SPLIT_COLUMNS = ["local_requests", "local_bytes", "tailscale_requests", "tailscale_bytes"];
// the row of the reader position and the visitor key: never in a backup, moved with the database
const STATE_ID = "traffic-state";

// MySQL DDL is not transactional, so a rerun after a partial run must work; one statement per table, as an old server
// may copy the whole table for each
const addColumns = async (knex, tableName, columns, define) => {
	const missing = [];
	for (const column of columns) if (!(await knex.schema.hasColumn(tableName, column))) missing.push(column);
	if (missing.length === 0) return;
	await knex.schema.alterTable(tableName, (table) => {
		for (const column of missing) define(table, column).notNull().defaultTo(0);
	});
	logger.info(`[${migrateName}] ${tableName}: ${missing.join(", ")} added`);
};

const parseMeta = (meta) => (typeof meta === "string" ? JSON.parse(meta) : meta) ?? {};

/**
 * Migrate: counts the requests of the local network and of Tailscale next to the totals, and notes since when, if
 * there are counts from before
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @returns {Promise}
 */
const up = async (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);

	for (const tableName of COUNTS) {
		await addColumns(knex, tableName, SPLIT_COLUMNS, (table, column) => table.bigInteger(column));
	}
	// 0 no class, 1 local network, 2 Tailscale
	await addColumns(knex, VISITORS, ["net_class"], (table, column) => table.tinyint(column));

	let counted = false;
	for (const tableName of [...COUNTS, VISITORS]) {
		counted ||= Boolean(await knex(tableName).first("id"));
	}
	if (!counted) return;
	const state = await knex("setting").where({ id: STATE_ID }).first();
	const meta = parseMeta(state?.meta);
	if (meta.split_at !== undefined) return;
	const next = JSON.stringify({ ...meta, split_at: Date.now() });
	if (state) {
		await knex("setting").where({ id: STATE_ID }).update({ meta: next });
	} else {
		await knex("setting").insert({
			id: STATE_ID,
			name: "Traffic state",
			description: "Access log reader position and visitor key",
			value: STATE_ID,
			meta: next,
		});
	}
	logger.info(`[${migrateName}] older traffic counts found, the time of the split is stored`);
};

/**
 * Undo Migrate
 *
 * @param   {Object}  _knex
 * @returns {Promise}
 */
const down = (_knex) => {
	throw new Error(`[${migrateName}] You can't migrate down this one.`);
};

export { down, up };
