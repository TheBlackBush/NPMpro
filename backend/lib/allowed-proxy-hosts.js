// The proxy hosts of other owners a user may use too: user_permission.meta is { proxy_host_ids: [1, 2] }, the format of
// nginx-proxy-manager. The one place that reads the list and decides which hosts a request reaches. A leaf on purpose:
// it imports no model and nothing from internal/, so every module can use it.

// above the largest integer PostgreSQL refuses the whole query
const MAX_ID = 2_147_483_647;
// SQLite takes at most 32766 values in one query
const MAX_HOSTS = 10_000;

const isHostId = (id) => Number.isInteger(id) && id > 0 && id <= MAX_ID;

const objectOf = (meta) => {
	if (typeof meta !== "string") return meta;
	try {
		return JSON.parse(meta);
	} catch {
		return null;
	}
};

/**
 * The ids of a stored list: SQLite and MariaDB answer the column as text, MySQL and PostgreSQL as an object. A list that
 * is missing, unreadable, too long or holds anything but ids is empty.
 *
 * @param   {*}  meta  user_permission.meta
 * @returns {number[]}  each id once
 */
const proxyHostIdsOf = (meta) => {
	const ids = objectOf(meta)?.proxy_host_ids;
	if (!Array.isArray(ids) || ids.length > MAX_HOSTS || !ids.every(isHostId)) return [];
	return [...new Set(ids)];
};

/** @returns {string} the column value of a list, as text: every database takes it */
const metaOfProxyHostIds = (ids) => JSON.stringify({ proxy_host_ids: ids });

/**
 * The list a request works with. It has no effect for an administrator, with the visibility All Items, or when the
 * request may not see proxy hosts.
 *
 * @param   {Object}   options
 * @param   {boolean}  options.isAdminUser  the user is an administrator (also when an API token of theirs is not)
 * @param   {Object}   [options.stored]     the user's user_permission row
 * @param   {Object}   options.effective    the levels of the request (an API token's are never above its owner's)
 * @returns {number[]}
 */
const allowedProxyHostsOf = ({ isAdminUser, stored, effective }) => {
	if (isAdminUser || stored?.visibility !== "user" || !["view", "manage"].includes(effective?.proxy_hosts)) return [];
	return proxyHostIdsOf(stored.meta);
};

// the tables with an owner that the callers ask for; another name (a type called "proxy") must not end as "own only"
const TABLES = new Set(["proxy_host", "redirection_host", "dead_host", "stream", "certificate"]);

const allowedIds = (access, table) => {
	if (!TABLES.has(table)) throw new Error(`No table ${table} with an owner`);
	return table === "proxy_host" ? (access.allowedProxyHosts ?? []) : [];
};

/**
 * Limits a query on a host table to the rows the request may reach: all of them with the visibility All Items, else the
 * user's own, plus the allowed ones for proxy hosts
 *
 * @param   {Object}  query     Objection or knex, on one table
 * @param   {Object}  access
 * @param   {String}  table  the name of the table: proxy_host, ...
 * @returns {Object}  the query
 */
const whereReachable = (query, access, table) => {
	if (access.visibility === "all") return query;
	const userId = access.token.getUserId(1);
	const ids = allowedIds(access, table);
	if (ids.length === 0) return query.where("owner_user_id", userId);
	return query.where((either) => either.where("owner_user_id", userId).orWhereIn("id", ids));
};

/**
 * The same rule for a row that is read already
 *
 * @param   {Object}  access
 * @param   {String}  table
 * @param   {Object}  row  with id and owner_user_id
 * @returns {boolean}
 */
const isReachable = (access, table, row) =>
	access.visibility === "all" ||
	row.owner_user_id === access.token.getUserId(1) ||
	allowedIds(access, table).includes(row.id);

/**
 * Whether the request reaches the row only through the list
 *
 * @param   {Object}  access
 * @param   {Object}  row
 * @returns {boolean}
 */
const isOthersHost = (access, row) => access.visibility !== "all" && row.owner_user_id !== access.token.getUserId(1);

/** Takes a deleted proxy host out of every list, in the transaction of the delete */
const dropFromLists = async (trx, hostId) => {
	const rows = await trx("user_permission").whereNotNull("meta").select("id", "meta").orderBy("id").forUpdate();
	for (const row of rows) {
		const ids = proxyHostIdsOf(row.meta);
		if (!ids.includes(hostId)) continue;
		const meta = metaOfProxyHostIds(ids.filter((id) => id !== hostId));
		await trx("user_permission").where({ id: row.id }).update({ meta });
	}
};

export {
	allowedProxyHostsOf,
	dropFromLists,
	isOthersHost,
	isReachable,
	MAX_HOSTS,
	metaOfProxyHostIds,
	proxyHostIdsOf,
	whereReachable,
};
