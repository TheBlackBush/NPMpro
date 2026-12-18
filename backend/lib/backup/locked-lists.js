// The access lists with a user whose password the backup did not carry: that user cannot sign in until an
// administrator sets a password. ids null means every list; an id a merge could not map is skipped.
const lockedAccessLists = async (knex, wanted = null) => {
	const ids = wanted?.filter((id) => id !== undefined && id !== null) ?? null;
	if (ids !== null && ids.length === 0) return [];
	const query = knex("access_list_auth")
		.join("access_list", "access_list.id", "access_list_auth.access_list_id")
		.where((qb) => qb.where("access_list_auth.password", "").orWhereNull("access_list_auth.password"))
		.select("access_list.id", "access_list.name", "access_list_auth.username")
		.orderBy(["access_list.id", "access_list_auth.id"]);
	if (ids !== null) query.whereIn("access_list.id", ids);
	const lists = new Map();
	for (const row of await query) {
		if (!lists.has(row.id)) lists.set(row.id, { id: row.id, name: row.name, users: [] });
		lists.get(row.id).users.push(row.username);
	}
	return [...lists.values()];
};

export { lockedAccessLists };
