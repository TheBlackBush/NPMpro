import { metaOfProxyHostIds, proxyHostIdsOf } from "../allowed-proxy-hosts.js";

// The lists of allowed proxy hosts (user_permission.meta) in a restore and a merge: a list never points at another host
// than the administrator chose. Its ids are only right on the instance, or in the backup, they were chosen in.

/** A permission row from a backup with a readable list: a damaged text would fail the insert on MySQL and PostgreSQL */
const withReadableList = (row) => ({ ...row, meta: metaOfProxyHostIds(proxyHostIdsOf(row.meta)) });

/**
 * The lists as they are now, to put back when a restore or merge is rolled back
 *
 * @param   {Object}  knex
 * @returns {Promise<Object[]>}  { user_id, meta }
 */
const readHostLists = async (knex) => await knex("user_permission").select("user_id", "meta");

/** Puts the lists of readHostLists back */
const writeHostLists = async (trx, lists) => {
	for (const { user_id, meta } of lists) {
		await trx("user_permission")
			.where({ user_id })
			.update({ meta: meta === null ? null : metaOfProxyHostIds(proxyHostIdsOf(meta)) });
	}
};

/**
 * Settles every list after a restore of users, proxy hosts or both. Both: the restored lists keep the hosts that came
 * with them. Only one of them: an id may mean another host, so the restored lists (only users) or every list (only
 * proxy hosts) are emptied. The restoring administrator's kept row belongs to the hosts from before.
 *
 * @param   {Object}   trx
 * @param   {Object}   options
 * @param   {boolean}  options.users        users were restored
 * @param   {boolean}  options.hosts        proxy hosts were restored
 * @param   {number}   options.adminUserId
 * @returns {Promise<number>}  how many users lost hosts of their list
 */
const settleHostLists = async (trx, { users, hosts, adminUserId }) => {
	if (!(users || hosts)) return 0;
	const known = new Set(users && hosts ? await trx("proxy_host").pluck("id") : []);
	let changed = 0;
	for (const row of await trx("user_permission").whereNotNull("meta").select("id", "user_id", "meta")) {
		const isAdminRow = Number(row.user_id) === Number(adminUserId);
		if (isAdminRow && !hosts) continue;
		const ids = proxyHostIdsOf(row.meta);
		const kept = isAdminRow ? [] : ids.filter((id) => known.has(id));
		if (kept.length === ids.length) continue;
		await trx("user_permission")
			.where({ id: row.id })
			.update({ meta: metaOfProxyHostIds(kept) });
		changed += 1;
	}
	return changed;
};

/**
 * The second pass of a merge: the list of each added or replaced user with the ids their hosts have on this instance; a
 * host the merge did not write is left out
 *
 * @param   {Object}  trx
 * @param   {Array<{ userId: number, ids: number[] }>}  lists
 * @param   {Map<string, number>}  hostIds  backup id -> instance id
 */
const writeMergedLists = async (trx, lists, hostIds) => {
	for (const { userId, ids } of lists) {
		const mapped = ids.map((id) => hostIds.get(String(id))).filter((id) => id !== undefined);
		await trx("user_permission")
			.where({ user_id: userId })
			.update({ meta: metaOfProxyHostIds([...new Set(mapped)]) });
	}
};

export { readHostLists, settleHostLists, withReadableList, writeHostLists, writeMergedLists };
