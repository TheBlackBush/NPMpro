import { MIGRATIONS } from "./schema.js";

// What a newer develop image stores and only a later NPMpro migration has a place for: the shared upstream groups, the
// country rules of access lists, the notes and which hosts have the dummy certificate. The converter packs it into one settings row, and the migration
// 20261225120000_develop_carry_over writes it into NPMpro's columns and removes the row.
const CARRY_ID = "develop-carry-over";
const HOST_TABLES = ["proxy_host", "redirection_host", "dead_host", "stream"];
const UPSTREAM_KINDS = ["proxy", "stream"];

const list = (value) => {
	const parsed = typeof value === "string" ? JSON.parse(value || "[]") : value;
	return Array.isArray(parsed) ? parsed : [];
};

const upstreamsOf = async (knex, kind) => {
	const table = `npmplus_${kind}_upstream`;
	if (!((await knex.schema.hasTable(table)) && (await knex.schema.hasTable(`${table}_server`)))) return [];
	const servers = await knex(`${table}_server`).orderBy(["upstream_id", "position", "id"]);
	return (await knex(table).orderBy("id")).map((row) => ({
		id: row.id,
		name: row.name,
		method: row.method,
		hash_key: row.hash_key,
		random_two: Boolean(row.random_two),
		sticky: Boolean(row.sticky_cookie),
		servers: servers
			.filter((server) => server.upstream_id === row.id)
			.map((server) => ({
				host: server.host,
				port: server.port,
				service: server.service,
				weight: server.weight,
				max_fails: server.max_fails,
				fail_timeout: server.fail_timeout,
				backup: Boolean(server.backup),
				down: Boolean(server.down),
				drain: Boolean(server.drain),
			})),
	}));
};

const countryRulesOf = async (knex) => {
	if (!(await knex.schema.hasColumn("access_list", "npmplus_geo_mode"))) return [];
	const rows = await knex("access_list")
		.select("id", "name", "npmplus_geo_mode", "npmplus_geo_countries", "npmplus_geo_status")
		.orderBy("id");
	return rows
		.map((row) => ({
			id: row.id,
			name: row.name,
			mode: row.npmplus_geo_mode,
			countries: list(row.npmplus_geo_countries),
			status: Number(row.npmplus_geo_status),
		}))
		.filter(({ mode, countries }) => mode === "allow" || countries.length > 0);
};

const notesOf = async (knex) => {
	const notes = [];
	for (const table of HOST_TABLES) {
		if (!(await knex.schema.hasColumn(table, "npmplus_notes"))) continue;
		const rows = await knex(table).whereNot("npmplus_notes", "").select("id", "npmplus_notes").orderBy("id");
		notes.push(...rows.map((row) => ({ table, id: row.id, text: row.npmplus_notes })));
	}
	return notes;
};

const NULLABLE = "20261130222038_nullable_placeholders.js";
// since that migration 0 is the dummy certificate and NULL is none; before it 0 was none. A later step turns NULL into
// 0, so this is read here, once
const dummyCertificatesOf = async (knex) => {
	if (!(await knex(MIGRATIONS.tableName).where("name", NULLABLE).first())) return [];
	const rows = [];
	for (const table of HOST_TABLES) {
		const ids = await knex(table).where({ certificate_id: 0, enabled: 1 }).orderBy("id").pluck("id");
		rows.push(...ids.map((id) => ({ table, id })));
	}
	return rows;
};

// an access list has neither a group nor notes in NPMpro
const namePlainLosses = async (knex, { log }) => {
	for (const [column, what] of [
		["npmplus_group", "group"],
		["npmplus_notes", "notes"],
	]) {
		if (!(await knex.schema.hasColumn("access_list", column))) continue;
		const ids = await knex("access_list").whereNot(column, "").orderBy("id").pluck("id");
		if (ids.length > 0) {
			log.warn(
				`Database conversion: NPMpro access lists have no ${what}, so the ${what} of access list ${ids.join(", ")} will be missing`,
			);
		}
	}
};

const packed = async (knex) => {
	const upstreams = {};
	for (const kind of UPSTREAM_KINDS) upstreams[kind] = await upstreamsOf(knex, kind);
	return {
		upstreams,
		countries: await countryRulesOf(knex),
		notes: await notesOf(knex),
		dummyCertificates: await dummyCertificatesOf(knex),
	};
};

const dropColumns = async (knex, table, columns) => {
	for (const column of columns) {
		if (await knex.schema.hasColumn(table, column)) {
			await knex.schema.alterTable(table, (t) => t.dropColumn(column));
		}
	}
};

/**
 * Packs the values into the settings row, then drops their tables and columns. The row is written first and never
 * twice, so a start that died in between goes on dropping and loses nothing.
 *
 * @param   {Object}  knex
 * @param   {Object}  ctx  { log }
 * @returns {Promise}
 */
const carryOver = async (knex, { log }) => {
	if (!(await knex("setting").where("id", CARRY_ID).first())) {
		const data = await packed(knex);
		await namePlainLosses(knex, { log });
		// also when it holds nothing: the row says that the values were read
		await knex("setting").insert({
			id: CARRY_ID,
			name: "",
			description: "",
			value: "",
			meta: JSON.stringify(data),
		});
	}
	for (const kind of UPSTREAM_KINDS) {
		await knex.schema.dropTableIfExists(`npmplus_${kind}_upstream_server`);
		await knex.schema.dropTableIfExists(`npmplus_${kind}_upstream`);
	}
	await dropColumns(knex, "user_permission", ["npmplus_proxy_upstreams", "npmplus_stream_upstreams"]);
	await dropColumns(knex, "access_list", [
		"npmplus_geo_mode",
		"npmplus_geo_countries",
		"npmplus_geo_status",
		"npmplus_group",
		"npmplus_notes",
	]);
	for (const table of HOST_TABLES) await dropColumns(knex, table, ["npmplus_notes"]);
};

export { CARRY_ID, carryOver };
