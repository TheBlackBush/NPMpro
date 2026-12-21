// The DNS tab of a host window: the rows of its names (the host check's line, the record option's plan and state, the
// tick), the one-line summary on the Details tab and the orphans of names the host no longer has. Pure; the tab and the
// summary only draw it. The rules of a name's boxes and states stay in HostDnsRecords.js and DnsCheck.js.

import { cardLines, nameLine, namesChanged, WORST_FIRST } from "./DnsCheck.js";
import { cellChoice, isTick } from "./HostDnsChoice.js";
import { deletesOnSave, nameRow, ofOtherOwner, sameName } from "./HostDnsRecords.js";

/** The DNS tab of a host window, between Details and the next tab */
export const DNS_TAB = Object.freeze({ id: "dns", labelId: "host-dns.tab", fields: ["npmproDnsRecords"] });

/**
 * One row per name of the form (unique, in form order): the check line, the plan and record row, the tick
 *
 * @param   {Object}   input
 * @param   {string[]} input.names        the form's domain names
 * @param   {Object}   [input.check]      the host's last check entry (checkOfHost)
 * @param   {Object}   [input.plan]       the plan answer (useHostDnsPlan)
 * @param   {Object[]} input.records      the host's stored record rows
 * @param   {Object[]} input.ticks        the field's entries (or ticksOf of the records)
 * @param   {Object}   input.rights       { canTick, readOnly, isNew, ipv6Address, hostDisabled }
 * @param   {Map}      [input.keepUpdated]  the keep-updated entries by lower case name (the proxy window only)
 * @returns {Array<{ name: string, line: Object|null, row: Object, entry: Object|undefined,
 *          converting: string|null, choice: Object|null, actions: string[] }>}
 *          line: nameLine of the check or null; row: nameRow; actions: the row menu keys that apply (keep-updated,
 *          adopt, leave, remove), in that order
 */
export function tabRows({ names, check, plan, records, ticks, rights, keepUpdated }) {
	return cardLines(names, check?.names).map(({ name, result }) => {
		const record = (records ?? []).find((one) => sameName(one.name, name));
		const found = (ticks ?? []).find((one) => sameName(one.name, name));
		const entry = isTick(found) ? found : undefined;
		const planEntry = plan?.names?.find((one) => sameName(one.name, name));
		const hostDisabled = plan?.hostDisabled === true || rights.hostDisabled === true;
		const row = nameRow(planEntry, record, {
			...rights,
			mode: found?.mode,
			ipv6: entry?.ipv6 === true,
			ipv6Address: plan?.ipv6Address ?? rights.ipv6Address ?? null,
			hostDisabled,
		});
		const choice = cellChoice(planEntry, record, { ...rights, hostDisabled });
		const keep = !rights.readOnly && keepUpdated?.get(name.toLowerCase()) ? ["keep-updated"] : [];
		return {
			name,
			line: result ? nameLine(result) : null,
			row,
			entry,
			converting: found?.mode ?? null,
			choice,
			actions: [...keep, ...row.actions],
		};
	});
}

/**
 * The Details line: counts per check state in worst first order, how many names are not checked, whether names changed
 *
 * @param   {string[]} names  the form's domain names
 * @param   {Object}   [check]  the host's last check entry
 * @returns {{ counts: Array<{ state: string, count: number }>, unchecked: number, changed: boolean, checked: boolean }}
 */
export function summaryOf(names, check) {
	const lines = cardLines(names, check?.names).map(({ result }) => (result ? nameLine(result).state : "skipped"));
	return {
		counts: WORST_FIRST.map((state) => ({
			state,
			count: lines.filter((one) => one === state).length,
		})).filter(({ count }) => count > 0),
		unchecked: lines.filter((state) => state === "skipped").length,
		changed: check ? namesChanged(names, check.names) : false,
		checked: Boolean(check),
	};
}

/**
 * The orphan rows of names the host no longer has
 *
 * @param   {Object[]} [records]  the host's stored record rows
 * @param   {string[]} [names]    the form's domain names
 * @returns {Object[]}
 */
export const leftOverRows = (records, names) =>
	(records ?? []).filter(
		(record) => record.state === "orphan" && !(names ?? []).some((name) => sameName(name, record.name)),
	);

/**
 * Whether a save deletes records at the provider: a stored record NPMpro created whose name has no tick (unticked, or a
 * name removed from the form, which the server releases too). A record another user manages goes only when its name
 * leaves the host. Never in a View window.
 *
 * @param   {Object[]} [records]   the host's stored record rows
 * @param   {Object[]} [ticks]     the field's entries (or ticksOf of the records)
 * @param   {string[]} [names]     the form's domain names
 * @param   {boolean}  [readOnly]
 * @returns {boolean}
 */
export const dropsOnSave = (records, ticks, names, readOnly = false) =>
	!readOnly &&
	deletesOnSave(
		(records ?? []).filter((record) =>
			ofOtherOwner(record)
				? !(names ?? []).some((name) => sameName(name, record.name))
				: !(ticks ?? []).some((one) => isTick(one) && sameName(one.name, record.name)),
		),
	);
