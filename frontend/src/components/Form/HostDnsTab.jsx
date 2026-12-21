import { useEffect, useRef, useState } from "react";
import { get, useFormContext, useFormState, useWatch } from "react-hook-form";
import { RowActions } from "src/components/RowActions";
import { Table, TableBody, TableCell, TableRow } from "src/components/ui/table";
import {
	useCanManage,
	useCheckHostDns,
	useHostDnsChecks,
	useHostDnsPlan,
	useHostDnsRecordAction,
	useHostDnsRecords,
	useProbeHostReach,
} from "src/hooks";
import { cn } from "src/lib/utils";
import { intl, T } from "src/locale";
import { showDeleteConfirmModal } from "src/modals";
import { recordPrefill } from "src/modules/DdnsSuggestions";
import { checkCounts, checkOfHost } from "src/modules/DnsCheck";
import { withMode } from "src/modules/HostDnsChoice";
import {
	reachBlocked,
	sameName,
	ticksOf,
	withChange,
	withOthersTicks,
	withoutTick,
	withTick,
} from "src/modules/HostDnsRecords";
import { DNS_TAB, dropsOnSave, leftOverRows, tabRows } from "src/modules/HostDnsTab";
import { CERTIFICATES } from "src/modules/Permissions";
import { STACK_MODES } from "src/modules/TableStack";
import { showApiError, showSuccess, showWarning } from "src/notifications";
import { useReadOnly } from "./HookForm";
import { HostDnsChoiceCell } from "./HostDnsChoiceCell";
import {
	ACTIONS,
	CheckBar,
	DetailsRow,
	LeftOverList,
	NamesHeader,
	PlanState,
	ProbeLiveRegion,
	StateCell,
	TabNotes,
	TickBox,
	TickDetails,
} from "./HostDnsTabParts";
import { useKeepUpdated } from "./KeepUpdatedHint";
import { useActiveTab } from "./ModalTabs";

const HOST_TYPE_IDS = { proxy: "proxy_host", redirection: "redirection_host", dead: "dead_host" };
const NONE = [];
const NOTE = "text-sm text-muted-foreground";
const CLOCK_MS = 30 * 1000;
const FOCUS_FRAMES = 10;
const STACK = STACK_MODES.viewport;
// the stacked phone layout: a name is a card (its tbody), its cells run on in a wrapping line
const NAME_BODY = "border-b md:last:border-b-0 max-md:mb-3 max-md:block max-md:rounded-lg max-md:border max-md:p-3";
const NAME_ROW = "border-0 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1";
const NAME_CELL = "whitespace-normal align-top max-md:p-0";

/**
 * The DNS tab of a host window: one table row per name of the form with the check's state, the state of its record, the
 * box "Create record" and a menu of the row's actions (Keep updated in the proxy window, Adopt and update, Leave alone,
 * Delete at the provider again); a window with no names yet says where they come from. A ticked name shows its details
 * under the row (the reach probe, what Save will create, the options). Below the table: the rows of names the host no
 * longer has. The check reads the saved host; a new host says to save first. Check again works in a View window too (it
 * changes nothing). The form field npmproDnsRecords holds the ticks once the user touched a box
 * (modules/HostDnsRecords.js wantedFromForm sends them); a save writes at the provider after the host is saved. A
 * ticked name whose probe did not show this server reachable refuses the save until its box "I checked from outside" is
 * ticked. The box of a record another user manages shows its state and is disabled. The provider reads for the boxes
 * (the plan) load when the tab is first opened, for a user who may tick.
 *
 * @param {Object} props
 * @param {"proxy"|"redirection"|"dead"} props.type
 * @param {number} [props.hostId]  the saved host's id; none for a new host
 * @param {(id?: number, prefill?: Object) => void} [props.onKeepUpdated]  opens the record window; without it no name
 *        offers Keep updated
 */
export function HostDnsTab({ type, hostId: savedId, onKeepUpdated }) {
	// a new host's window holds the id 0: no saved host
	const hostId = savedId || undefined;
	const { setValue, getValues } = useFormContext();
	const { errors, isSubmitted, submitCount } = useFormState();
	const readOnly = useReadOnly();
	const canManage = useCanManage(CERTIFICATES);
	const active = useActiveTab();
	const [names, entries] = useWatch({ name: ["domainNames", "npmproDnsRecords"] });
	const formNames = Array.isArray(names) ? names : NONE;
	const { data: checks } = useHostDnsChecks();
	const { mutateAsync: check, isPending } = useCheckHostDns();
	const { data: host } = useHostDnsRecords(type, hostId);
	const records = host?.npmproDnsRecords ?? NONE;
	const { mutateAsync: probeReach } = useProbeHostReach();
	const { mutateAsync: runAction } = useHostDnsRecordAction(type, hostId);
	const keep = useKeepUpdated(formNames, Boolean(onKeepUpdated));
	// the plan loads when the tab is first opened and stays
	const [opened, setOpened] = useState(active === DNS_TAB.id);
	useEffect(() => {
		if (active === DNS_TAB.id) setOpened(true);
	}, [active]);
	// the probes of this window by lower case name: { status, result, address, at }
	const [probes, setProbes] = useState({});
	const unique = [...new Map(formNames.map((name) => [name.toLowerCase(), name])).values()];
	const planQuery = useHostDnsPlan(type, hostId, unique, opened && canManage && !readOnly);
	const plan = planQuery.data;
	const ticks = withOthersTicks(entries ?? ticksOf(records, formNames), records);
	const entry = hostId ? checkOfHost(checks, type, hostId) : undefined;
	const rows = tabRows({
		names: unique,
		check: entry,
		plan,
		records,
		ticks,
		rights: { canTick: canManage, readOnly, isNew: !hostId },
		keepUpdated: keep,
	});
	const leftOver = leftOverRows(records, unique);
	// the names whose probe text shows: ticked (not yet managed) names, and a name whose probe blocked its tick
	const showsProbe = (one) =>
		Boolean(one.entry && !one.row.managed) ||
		Boolean(probes[one.name.toLowerCase()]?.result && reachBlocked(probes[one.name.toLowerCase()].result));
	const hostNames = (host?.domainNames ?? NONE).map((name) => name.toLowerCase());
	// a stored row whose box is not ticked: Save deletes its record at the provider
	const dropsRecords = dropsOnSave(records, ticks, formNames, readOnly);
	// the clock moves on while a reachable answer is shown, so the confirmation box returns when the server forgets it
	const [now, setNow] = useState(() => Date.now());
	const watching = Object.values(probes).some((probe) => probe.result?.result === "reachable");
	useEffect(() => {
		if (!watching) return;
		const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
		return () => clearInterval(timer);
	}, [watching]);

	// the message on a ticked name's confirmation box after a refused save, by its place in the field
	const errorAt = (name) => {
		const position = Array.isArray(entries) ? entries.findIndex((one) => sameName(one.name, name)) : -1;
		return position < 0 ? null : (get(errors, `npmproDnsRecords.${position}.reachConfirmed`)?.message ?? null);
	};
	// a save refused only for these boxes moves the focus to the first one (the field has no input of its own, and it
	// comes last in the form's order); its tab opens first, so the box is waited for a few frames
	const onlyHere = Object.keys(errors).every((key) => key === "npmproDnsRecords");
	const firstError = onlyHere ? unique.findIndex((name) => errorAt(name) !== null) : -1;
	const isActive = active === DNS_TAB.id;
	// once per refused save: opening the tab again later (a click, the arrow keys) leaves the focus on the tab
	const focusedFor = useRef(0);
	useEffect(() => {
		if (!isActive || submitCount === 0 || firstError < 0 || focusedFor.current === submitCount) return;
		let frames = 0;
		let handle = null;
		const focus = () => {
			const box = document.querySelector(`#dns-reach-${firstError}`);
			if (box?.offsetParent) {
				box.focus();
				focusedFor.current = submitCount;
			} else if (frames < FOCUS_FRAMES) {
				frames += 1;
				handle = requestAnimationFrame(focus);
			}
		};
		focus();
		return () => cancelAnimationFrame(handle);
	}, [isActive, submitCount, firstError]);

	// the ticks as the form holds them now (an answer that comes later must not use the ticks of its click)
	const latest = () =>
		withOthersTicks(getValues("npmproDnsRecords") ?? ticksOf(records, getValues("domainNames") ?? NONE), records);
	// after a refused save the messages follow each change
	const store = (next) => setValue("npmproDnsRecords", next, { shouldDirty: true, shouldValidate: isSubmitted });
	const setProbe = (name, value) => setProbes((current) => ({ ...current, [name.toLowerCase()]: value }));

	// the probe's state goes into the tick too (validate reads it), except for an orphan's name: its row resumes
	const markReach = (name, reach) => {
		if (records.some((record) => record.state === "orphan" && sameName(record.name, name))) return;
		const found = latest().find((one) => sameName(one.name, name));
		if (found) store(withChange(latest(), { ...found, reach }));
	};

	const tick = async (name, mode) => {
		store(mode ? withMode(latest(), name, mode) : withTick(latest(), name));
		const checking = { status: "checking", address: plan?.address ?? null };
		setProbe(name, checking);
		markReach(name, checking);
		try {
			const result = await probeReach({
				hostType: HOST_TYPE_IDS[type],
				hostId: hostId && hostNames.includes(name.toLowerCase()) ? hostId : undefined,
				name,
			});
			const done = { status: "done", result, address: result.address, at: Date.now() };
			setProbe(name, done);
			setNow(Date.now());
			if (reachBlocked(result)) store(withoutTick(latest(), name));
			else markReach(name, done);
		} catch {
			const failed = { status: "failed", at: Date.now() };
			setProbe(name, failed);
			markReach(name, failed);
		}
	};
	const untick = (name) => store(withoutTick(latest(), name));
	// a kept name's mode (Convert to wildcard, Undo) changes the entry only: no probe
	const setMode = (name, mode, existed) => store(withMode(latest(), name, mode, existed));
	const change = (next) => store(withChange(latest(), next));

	const run = async () => {
		try {
			const hosts = await check([{ type, id: hostId }]);
			showSuccess(intl.formatMessage({ id: "dns-check.toast" }, checkCounts(hosts)));
		} catch (err) {
			showApiError(err);
		}
	};

	const ask = (action, record) => {
		const spec = ACTIONS[action];
		showDeleteConfirmModal({
			title: <T id={spec.titleId} />,
			children: <T id={spec.textId} />,
			subject: record.name,
			confirmLabel: <T id={spec.titleId} />,
			confirmVariant: spec.variant,
			invalidations: [],
			onConfirm: async () => {
				let answer;
				try {
					answer = await runAction({ action, id: record.recordId });
				} catch (err) {
					showApiError(err);
					throw err;
				}
				// a provider that still refuses keeps the row an orphan: say so, the line shows the new error
				if (action === "remove" && answer?.state === "orphan") {
					showWarning(
						answer.message ?? intl.formatMessage({ id: "ddns.orphan.still" }, { name: record.name }),
					);
					return;
				}
				// the row is gone at the server; only a tab the user changed holds the name to drop
				if (action === "leave" && getValues("npmproDnsRecords") !== undefined) untick(record.name);
				showSuccess(intl.formatMessage({ id: spec.doneId }, { name: record.name }));
			},
		});
	};

	// the menu items of a row: Keep updated opens the record window, the others ask first
	const menuItems = (one, record) =>
		one.actions.map((action) =>
			action === "keep-updated"
				? {
						key: action,
						label: <T id="ddns.suggestions.keep-updated" />,
						onSelect: () => onKeepUpdated(undefined, recordPrefill(keep.get(one.name.toLowerCase()))),
					}
				: {
						key: action,
						label: <T id={ACTIONS[action].titleId} />,
						destructive: action === "remove",
						onSelect: () => ask(action, record),
					},
		);

	return (
		<>
			<CheckBar
				entry={entry}
				formNames={formNames}
				hostId={hostId}
				pending={isPending}
				readOnly={readOnly}
				onCheck={run}
			/>
			{opened && canManage && !readOnly ? (
				<PlanState
					loading={!plan && planQuery.isFetching && !planQuery.isError}
					failed={planQuery.isError}
					retry={() => void planQuery.refetch()}
				/>
			) : null}
			<ProbeLiveRegion shown={rows.filter(showsProbe)} probes={probes} />
			{/* a window with no names yet says where they come from instead of showing an empty table */}
			{rows.length === 0 ? (
				<p className={`${NOTE} mb-0`} data-dns-empty>
					<T id="host-dns.no-names" />
				</p>
			) : (
				<div className="md:rounded-md md:border">
					<Table role="table" className={STACK.table} data-dns-records>
						<NamesHeader canManage={canManage} className={STACK.headerHidden} />
						{rows.map((one, index) => {
							const { name, line, row, entry: tickEntry } = one;
							const record = records.find((stored) => sameName(stored.name, name));
							const probe = probes[name.toLowerCase()];
							const id = `dns-tick-${type}-${index}`;
							// the cell of a choice draws the covered, existing and blocked lines itself
							const choice = one.choice;
							const plain = !choice || choice.kind === "kept-adopted";
							const blockedNote = Boolean(plain && row.blocked && !tickEntry && !row.line);
							const existingNote = Boolean(plain && row.existing && !row.line);
							const details = Boolean(tickEntry && !row.managed);
							const probeShown = showsProbe(one);
							const items = menuItems(one, record);
							return (
								<TableBody
									key={name.toLowerCase()}
									className={NAME_BODY}
									role="rowgroup"
									data-dns-record={name}
								>
									<TableRow className={NAME_ROW} role="row" data-dns-name={name}>
										<TableCell
											className={cn(
												NAME_CELL,
												"font-mono wrap-anywhere md:min-w-48 max-md:basis-full",
											)}
											role="cell"
										>
											{name}
										</TableCell>
										{/* on a phone the wildcard or own record choice goes under the state, as on the other cards */}
										<TableCell
											className={cn(NAME_CELL, choice?.kind === "pick" && "max-md:basis-full")}
											role="cell"
										>
											<StateCell line={line} row={row} record={record} />
											{existingNote ? (
												<p id={`${id}-note`} className={`${NOTE} mt-1 mb-0`} data-dns-existing>
													<T id={row.existing.id} data={row.existing.values} />
												</p>
											) : null}
										</TableCell>
										{canManage ? (
											<TableCell className={NAME_CELL} role="cell">
												{plain && (row.tickable || row.locked || tickEntry) ? (
													<TickBox
														id={id}
														name={name}
														checked={Boolean(tickEntry)}
														disabled={readOnly || row.locked}
														described={existingNote}
														onChange={(value) =>
															value === true ? tick(name) : untick(name)
														}
													/>
												) : null}
												{choice ? (
													<HostDnsChoiceCell
														id={id}
														name={name}
														choice={choice}
														entry={tickEntry}
														converting={one.converting}
														plan={plan?.names?.find((p) => sameName(p.name, name))}
														disabled={readOnly}
														onTick={tick}
														onUntick={untick}
														onMode={setMode}
													/>
												) : null}
												{blockedNote ? (
													<p className={`${NOTE} m-0`} data-dns-blocked>
														<T id={row.blocked.id} data={row.blocked.values} />
														{row.blocked.detail ? `: ${row.blocked.detail}` : null}
													</p>
												) : null}
											</TableCell>
										) : null}
										<TableCell className={cn(NAME_CELL, "max-md:ml-auto")} role="cell">
											<RowActions
												label={intl.formatMessage({ id: "host-dns.row-actions" }, { name })}
												focusKey={`${type}-dns-${index}`}
												title={name}
												items={items}
											/>
										</TableCell>
									</TableRow>
									{probeShown ? (
										<DetailsRow colSpan={canManage ? 4 : 3} probe={probe}>
											{details ? (
												<TickDetails
													index={index}
													entry={tickEntry}
													row={row}
													reach={tickEntry.reach ?? probe}
													now={now}
													error={errorAt(name)}
													onChange={change}
													disabled={readOnly}
												/>
											) : null}
										</DetailsRow>
									) : null}
								</TableBody>
							);
						})}
					</Table>
				</div>
			)}
			<TabNotes dropsRecords={dropsRecords} />
			<LeftOverList
				records={leftOver}
				allRecords={records}
				rights={{ canTick: canManage, readOnly }}
				onAsk={ask}
			/>
		</>
	);
}
