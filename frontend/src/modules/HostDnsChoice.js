// The Create record cell of a name under a wildcard or over another record: which choice it offers,
// the request mode of each, and the line that says what Save will do. Pure; the cell only draws it.

const KEPT_STATES = ["ok", "pending", "failed", "paused"];

/** The request modes of a name (backend npmpro_dns_records[].mode) */
export const MODES = Object.freeze({ own: "own_record", adopt: "adopt", wildcard: "wildcard" });

const lower = (name) => String(name ?? "").toLowerCase();

/**
 * Whether a field entry is a tick (an entry with mode wildcard is a name going back to its wildcard)
 *
 * @param   {Object|undefined} entry
 * @returns {boolean}
 */
export const isTick = (entry) => Boolean(entry) && entry.mode !== MODES.wildcard;

/**
 * The ticks with a name's mode set (the name is added as a tick when it has no entry), or the choice undone with mode
 * undefined: the mode key goes, and an entry the choice itself added (existed false) goes with it, so a name on its
 * wildcard has no entry at all
 *
 * @param   {Object[]} ticks
 * @param   {string}   name
 * @param   {string|undefined} mode
 * @param   {boolean}  [existed]  whether the name had an entry before the choice (default true)
 * @returns {Array<Object>}
 */
export function withMode(ticks, name, mode, existed = true) {
	const found = ticks.find((entry) => lower(entry.name) === lower(name));
	if (!found) {
		return mode === undefined
			? ticks
			: [...ticks, { name, proxied: false, ipv6: false, reachConfirmed: false, mode }];
	}
	if (mode === undefined && !existed) return ticks.filter((entry) => entry !== found);
	const { mode: _old, ...rest } = found;
	const next = mode === undefined ? rest : { ...rest, mode };
	return ticks.map((entry) => (entry === found ? next : entry));
}

export const firstFound = (existing) => {
	const first = existing?.[0];
	return first ? { type: first.type, value: (first.values ?? []).join(", ") } : null;
};

/**
 * What the Create record cell offers besides the plain box
 *
 * @param   {Object|undefined} plan    the name's plan entry (camelCase)
 * @param   {Object|null|undefined} record  the name's stored state (camelCase)
 * @param   {{ isNew: boolean, canTick: boolean, readOnly: boolean, hostDisabled?: boolean }} rights
 * @returns {null|{ kind: "pick"|"to-own"|"adopt"|"no-adopt"|"to-wildcard"|"kept-adopted", wildcard?: string,
 *          found?: { type: string, value: string }, ipv6?: boolean }}
 *          pick: a new host's name under a wildcard (Use the wildcard or Own record); to-own: a saved host's name the
 *          wildcard serves; adopt: a free name that holds another record that may be taken over; no-adopt: one that
 *          may not (a note, no box); to-wildcard: a kept record NPMpro created under a wildcard; kept-adopted: an
 *          adopted record under a wildcard (a note, the box stays); null: the plain box;
 *          ipv6: the kept record has an AAAA record too
 */
export function cellChoice(plan, record, rights) {
	if (!rights.canTick || rights.readOnly || rights.hostDisabled === true || !plan) return null;
	if (record?.reason === "host-dns.other-owner") return null;
	if (record && ["exists", "orphan"].includes(record.state)) return null;
	if (record && KEPT_STATES.includes(record.state)) {
		if (!plan.wildcardAbove) return null;
		if (record.origin !== "created") return { kind: "kept-adopted", wildcard: plan.wildcardAbove };
		// a record made with IPv6 also has an AAAA record, which the save deletes too
		return { kind: "to-wildcard", wildcard: plan.wildcardAbove, ...(record.ipv6 === true ? { ipv6: true } : {}) };
	}
	if (plan.available !== true) {
		if (plan.ownAllowed !== true || !plan.coveredBy) return null;
		return { kind: rights.isNew ? "pick" : "to-own", wildcard: plan.coveredBy };
	}
	if (plan.onTick !== "exists") return null;
	return { kind: plan.adoptAllowed === true ? "adopt" : "no-adopt", found: firstFound(plan.existing) };
}

/**
 * The text of a converted or chosen name: { id, values } or null
 * own_record: host-dns.will-create-own; adopt: host-dns.will-replace; wildcard: host-dns.will-delete, or
 * host-dns.will-delete-ipv6 for a record made with IPv6
 *
 * @param   {Object|null} choice  cellChoice
 * @param   {Object|undefined} entry  the name's field entry
 * @param   {Object|undefined} plan
 * @returns {{ id: string, values: Object }|null}
 */
export function choiceText(choice, entry, plan) {
	if (!choice || !entry?.mode) return null;
	if (entry.mode === MODES.own) {
		return {
			id: "host-dns.will-create-own",
			values: {
				address: plan?.address ?? "",
				provider: plan?.providerLabel ?? "",
				zone: plan?.zone ?? "",
				wildcard: choice.wildcard ?? "",
			},
		};
	}
	if (entry.mode === MODES.adopt) {
		return {
			id: "host-dns.will-replace",
			values: { type: choice.found?.type ?? "A", value: choice.found?.value ?? "", address: plan?.address ?? "" },
		};
	}
	return {
		id: choice.ipv6 === true ? "host-dns.will-delete-ipv6" : "host-dns.will-delete",
		values: { address: plan?.address ?? "", provider: plan?.providerLabel ?? "", wildcard: choice.wildcard ?? "" },
	};
}
