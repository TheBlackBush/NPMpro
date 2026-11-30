import { Globe } from "lucide-react";
import { useEffect, useState } from "react";
import { get, useFormContext, useFormState, useWatch } from "react-hook-form";
import { Button } from "src/components/Button";
import { RowActions } from "src/components/RowActions";
import { StatusBadge } from "src/components/StatusBadge";
import { Checkbox } from "src/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "src/components/ui/table";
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
import { formatDateTime, intl, T } from "src/locale";
import { showDeleteConfirmModal } from "src/modals";
import { recordPrefill } from "src/modules/DdnsSuggestions";
import { checkCounts, checkOfHost, namesChanged } from "src/modules/DnsCheck";
import {
	deletesOnSave,
	reachBlocked,
	sameName,
	ticksOf,
	withChange,
	withoutTick,
	withTick,
} from "src/modules/HostDnsRecords";
import { DNS_TAB, leftOverRows, tabRows } from "src/modules/HostDnsTab";
import { CERTIFICATES } from "src/modules/Permissions";
import { STACK_MODES } from "src/modules/TableStack";
import { showApiError, showSuccess, showWarning } from "src/notifications";
import { useReadOnly } from "./HookForm";
import { ACTIONS, PlanState, ProbeText, TickDetails } from "./HostDnsTabParts";
import { useKeepUpdated } from "./KeepUpdatedHint";
import { useActiveTab } from "./ModalTabs";

const HOST_TYPE_IDS = { proxy: "proxy_host", redirection: "redirection_host", dead: "dead_host" };
const NONE = [];
const NOTE = "text-sm text-muted-foreground";
const CLOCK_MS = 30 * 1000;
const FOCUS_FRAMES = 10;
const STACK = STACK_MODES.viewport;
// the stacked phone layout: a name is a card (its tbody), its cells run on in a wrapping line
const NAME_BODY = "border-b last:border-b-0 max-md:mb-3 max-md:block max-md:rounded-lg max-md:border max-md:p-3";
const NAME_ROW = "border-0 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-1";
const NAME_CELL = "whitespace-normal align-top max-md:p-0";

// the state cell: the check's line (state, addresses, how it was found, why not), then the record row's state
function StateCell({ line, row, record }) {
	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
			{line ? (
				<StatusBadge tone={line.tone} data-dns-state={line.state}>
					<T id={line.stateId} />
				</StatusBadge>
			) : (
				<span className="text-muted-foreground">
					<T id="dns-check.not-checked" />
				</span>
			)}
			{line?.proxied ? (
				<StatusBadge tone="info" dot={false}>
					<T id="dns-check.proxied" />
				</StatusBadge>
			) : null}
			{line?.addresses.length ? (
				<span className="font-mono text-xs text-muted-foreground wrap-anywhere">
					{line.addresses.join(", ")}
				</span>
			) : null}
			{line?.via ? (
				<span className="text-muted-foreground">
					<T id={line.via.id} data={line.via.values} />
				</span>
			) : null}
			{line?.reason ? (
				<span className="text-muted-foreground">
					<T id={line.reason.id} />
					{line.reason.detail ? `: ${line.reason.detail}` : null}
				</span>
			) : null}
			{row.line ? <RecordState row={row} record={record} /> : null}
		</div>
	);
}

// the state of the stored record row, with the provider's text
function RecordState({ row, record }) {
	return (
		<>
			<StatusBadge tone={row.line.tone} data-dns-record-state={record?.state}>
				<T id={row.line.id} data={row.line.values} />
			</StatusBadge>
			{row.line.detail ? <span className="text-muted-foreground wrap-anywhere">{row.line.detail}</span> : null}
		</>
	);
}

/**
 * The DNS tab of a host window: one table row per name of the form with the check's state, the state of its record,
 * the box "Create record" and a menu of the row's actions (Keep updated in the proxy window, Adopt and update, Leave
 * alone, Delete at the provider again). A ticked name shows its details under the row (the reach probe, what Save will
 * create, the options). Below the table: the rows of names the host no longer has. The check reads the saved host; a
 * new host says to save first. Check again works in a View window too (it changes nothing). The form field
 * npmproDnsRecords holds the ticks once the user touched a box (modules/HostDnsRecords.js wantedFromForm sends them); a
 * save writes at the provider after the host is saved. A ticked name whose probe did not show this server reachable
 * refuses the save until its box "I checked from outside" is ticked. The provider reads for the boxes (the plan) load
 * when the tab is first opened, for a user who may tick.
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
	const ticks = entries ?? ticksOf(records, formNames);
	const entry = hostId ? checkOfHost(checks, type, hostId) : undefined;
	const rows = tabRows({
		names: unique,
		check: entry,
		plan,
		records,
		ticks,
		rights: { canTick: canManage, readOnly },
		keepUpdated: keep,
	});
	const leftOver = leftOverRows(records, unique);
	const hostNames = (host?.domainNames ?? NONE).map((name) => name.toLowerCase());
	// a stored row whose box is not ticked: Save deletes its record at the provider
	const dropsOnSave =
		!readOnly && deletesOnSave(records.filter((record) => !ticks.some((one) => sameName(one.name, record.name))));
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
	useEffect(() => {
		if (!isActive || submitCount === 0 || firstError < 0) return;
		let frames = 0;
		let handle = null;
		const focus = () => {
			const box = document.querySelector(`#dns-reach-${firstError}`);
			if (box?.offsetParent) box.focus();
			else if (frames < FOCUS_FRAMES) {
				frames += 1;
				handle = requestAnimationFrame(focus);
			}
		};
		focus();
		return () => cancelAnimationFrame(handle);
	}, [isActive, submitCount, firstError]);

	// the ticks as the form holds them now (an answer that comes later must not use the ticks of its click)
	const latest = () => getValues("npmproDnsRecords") ?? ticksOf(records, getValues("domainNames") ?? NONE);
	// after a refused save the messages follow each change
	const store = (next) => setValue("npmproDnsRecords", next, { shouldDirty: true, shouldValidate: isSubmitted });
	const setProbe = (name, value) => setProbes((current) => ({ ...current, [name.toLowerCase()]: value }));

	// the probe's state goes into the tick too (validate reads it), except for an orphan's name: its row resumes
	const markReach = (name, reach) => {
		if (records.some((record) => record.state === "orphan" && sameName(record.name, name))) return;
		const found = latest().find((one) => sameName(one.name, name));
		if (found) store(withChange(latest(), { ...found, reach }));
	};

	const tick = async (name) => {
		store(withTick(latest(), name));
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
			<div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
				<p className={`${NOTE} m-0`}>
					{entry ? (
						<>
							<T id="dns-check.checked-on" data={{ date: formatDateTime(entry.checkedOn) }} />
							{namesChanged(formNames, entry.names) ? (
								<>
									{" "}
									<T id="dns-check.changed" />
								</>
							) : null}
						</>
					) : (
						<T id="dns-check.not-checked" />
					)}
				</p>
				<Button size="sm" onClick={run} isLoading={isPending} disabled={!hostId} data-dns-check-button>
					<Globe data-icon="inline-start" aria-hidden="true" />
					<T id="host-dns.check-again" />
				</Button>
				{hostId ? null : (
					<span className={NOTE} data-dns-save-first>
						<T id="host-dns.save-first" />
					</span>
				)}
			</div>
			{opened && canManage && !readOnly ? (
				<PlanState
					loading={!plan && planQuery.isFetching && !planQuery.isError}
					failed={planQuery.isError}
					retry={() => void planQuery.refetch()}
				/>
			) : null}
			<div className="md:rounded-md md:border">
				<Table role="table" className={STACK.table} data-dns-records>
					<TableHeader className={STACK.headerHidden} role="rowgroup">
						<TableRow role="row">
							<TableHead role="columnheader">
								<T id="host-dns.column.name" />
							</TableHead>
							<TableHead role="columnheader">
								<T id="host-dns.column.state" />
							</TableHead>
							{canManage ? (
								<TableHead role="columnheader">
									<T id="host-dns.column.create" />
								</TableHead>
							) : null}
							<TableHead role="columnheader">
								<span className="sr-only">
									<T id="host-dns.column.actions" />
								</span>
							</TableHead>
						</TableRow>
					</TableHeader>
					{rows.map((one, index) => {
						const { name, line, row, entry: tickEntry } = one;
						const record = records.find((stored) => sameName(stored.name, name));
						const probe = probes[name.toLowerCase()];
						const id = `dns-tick-${type}-${index}`;
						const blockedNote = Boolean(row.blocked && !tickEntry && !row.line);
						const existingNote = Boolean(row.existing && !row.line);
						const details = Boolean(tickEntry && !row.managed);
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
									<TableCell className={NAME_CELL} role="cell">
										<StateCell line={line} row={row} record={record} />
										{existingNote ? (
											<p id={`${id}-note`} className={`${NOTE} mt-1 mb-0`} data-dns-existing>
												<T id={row.existing.id} data={row.existing.values} />
											</p>
										) : null}
									</TableCell>
									{canManage ? (
										<TableCell className={NAME_CELL} role="cell">
											{row.tickable || tickEntry ? (
												<Checkbox
													id={id}
													checked={Boolean(tickEntry)}
													disabled={readOnly || !(row.tickable || tickEntry)}
													aria-label={intl.formatMessage(
														{ id: "host-dns.create-label" },
														{ name },
													)}
													aria-describedby={existingNote ? `${id}-note` : undefined}
													onCheckedChange={(value) =>
														value === true ? tick(name) : untick(name)
													}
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
								<TableRow className="border-0 hover:bg-transparent max-md:block" role="row">
									<TableCell colSpan={4} className="p-0 whitespace-normal max-md:block" role="cell">
										{/* one live region per name, there from the start, so each probe text is announced */}
										<p className={`${NOTE} m-0`} aria-live="polite">
											{details || (probe?.result && reachBlocked(probe.result)) ? (
												<span className="block pb-2 pl-2 max-md:pl-0">
													<ProbeText probe={probe} />
												</span>
											) : null}
										</p>
										{details ? (
											<div className="pb-3 max-md:pb-0">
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
											</div>
										) : null}
									</TableCell>
								</TableRow>
							</TableBody>
						);
					})}
				</Table>
			</div>
			<p className={`${NOTE} mt-3 mb-0`}>
				<T id="host-dns.tab.note" />
			</p>
			{dropsOnSave ? (
				<p className={`${NOTE} mt-2 mb-0`} data-dns-off-note>
					<T id="host-dns.off-note" />
				</p>
			) : null}
			{leftOver.length > 0 ? (
				<section className="mt-4">
					<h3 className="mb-2 text-sm font-medium">
						<T id="host-dns.left-over" />
					</h3>
					<ul className="m-0 list-none divide-y rounded-md border p-0" data-dns-left-over>
						{leftOver.map((record) => {
							const orphan = tabRows({
								names: [record.name],
								records,
								ticks: NONE,
								rights: { canTick: canManage, readOnly },
							})[0];
							return (
								<li
									key={record.name.toLowerCase()}
									className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
									data-dns-record={record.name}
								>
									<span className="font-mono wrap-anywhere">{record.name}</span>
									{orphan.row.line ? <RecordState row={orphan.row} record={record} /> : null}
									{orphan.actions.map((action) => (
										<Button
											key={action}
											type="button"
											variant="outline"
											size="xs"
											data-dns-record-action={action}
											aria-label={intl.formatMessage(
												{ id: "host-dns.action-label" },
												{
													action: intl.formatMessage({ id: ACTIONS[action].titleId }),
													name: record.name,
												},
											)}
											onClick={() => ask(action, record)}
										>
											<T id={ACTIONS[action].titleId} />
										</Button>
									))}
								</li>
							);
						})}
					</ul>
				</section>
			) : null}
		</>
	);
}
