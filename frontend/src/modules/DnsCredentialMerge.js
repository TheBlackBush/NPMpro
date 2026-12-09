// What the DNS credential merge window needs from the list rows. Pure.

/**
 * The credentials a row may be merged into: another row of the same provider and owner
 *
 * @param   {{ id: number, provider: string, ownerUserId: number }} row
 * @param   {Array<object>|undefined} rows  the whole list
 * @returns {Array<object>}  sorted by name
 */
export function mergeTargets(row, rows) {
	return (rows ?? [])
		.filter((r) => r.id !== row.id && r.provider === row.provider && r.ownerUserId === row.ownerUserId)
		.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
}

/**
 * True when the list says both rows hold the same key (sameKeyAs is the lowest id of the group)
 */
export function sameKeyGroup(a, b) {
	return a.sameKeyAs === b.id || b.sameKeyAs === a.id || (a.sameKeyAs !== null && a.sameKeyAs === b.sameKeyAs);
}

/**
 * What a merge moves away from the source, from the row's expanded lists
 *
 * @returns {{ certificates: number, ddnsRecords: number, domains: number }}
 */
export function mergeSummary(source) {
	return {
		certificates: source.certificates?.length ?? 0,
		ddnsRecords: source.ddnsRecordCount ?? 0,
		domains: source.domains?.length ?? 0,
	};
}
