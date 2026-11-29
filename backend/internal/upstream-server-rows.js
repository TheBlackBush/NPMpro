import { normalizeServers } from "../lib/upstream-servers.js";

const TABLES = {
	proxy_host: { table: "npmpro_proxy_host_server", column: "proxy_host_id" },
	location: { table: "npmpro_location_server", column: "location_id" },
	stream: { table: "npmpro_stream_server", column: "stream_id" },
};

const toRow = (server, column, ownerId, position) => ({
	...server,
	backup: server.backup ? 1 : 0,
	down: server.down ? 1 : 0,
	[column]: ownerId,
	position,
});

/** Replaces the extra servers of one owner (in a transaction) */
export const replaceServers = async (trx, owner, ownerId, servers) => {
	const { table, column } = TABLES[owner];
	await trx(table).where(column, ownerId).delete();
	const rows = normalizeServers(servers).map((server, position) => toRow(server, column, ownerId, position));
	if (rows.length > 0) await trx(table).insert(rows);
};

/** Deletes the extra servers of one owner; SQLite runs without foreign keys, so no cascade does it */
export const deleteServers = (trx, owner, ownerId) =>
	trx(TABLES[owner].table).where(TABLES[owner].column, ownerId).delete();

/** Deletes the servers of every location of a proxy host, before the locations go */
export const deleteLocationServers = (trx, proxyHostId) =>
	trx("npmpro_location_server")
		.whereIn("location_id", trx("npmpro_location").select("id").where("proxy_host_id", proxyHostId))
		.delete();

export { TABLES };
