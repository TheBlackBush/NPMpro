import { Globe } from "lucide-react";
import { Button } from "src/components/Button";
import { StatusBadge } from "src/components/StatusBadge";
import { Checkbox } from "src/components/ui/checkbox";
import { TableCell, TableHead, TableHeader, TableRow } from "src/components/ui/table";
import { formatDateTime, intl, T } from "src/locale";
import { namesChanged } from "src/modules/DnsCheck";
import { reachPending, reachText, refusedTicks } from "src/modules/HostDnsRecords";
import { tabRows } from "src/modules/HostDnsTab";
import { showWarning } from "src/notifications";

const NOTE = "text-sm text-muted-foreground";

// the question of each record action: title, text, button and the toast, written out whole
export const ACTIONS = {
	adopt: {
		titleId: "host-dns.adopt",
		textId: "host-dns.adopt.confirm",
		doneId: "host-dns.adopt.done",
		variant: "default",
	},
	leave: {
		titleId: "host-dns.leave",
		textId: "host-dns.leave.confirm",
		doneId: "host-dns.leave.done",
		variant: "default",
	},
	remove: {
		titleId: "host-dns.remove",
		textId: "host-dns.remove.confirm",
		doneId: "host-dns.remove.done",
		variant: "destructive",
	},
};

/**
 * After a host save: a warning that names each ticked name the answer refused or failed, with its reason (the window
 * may close; the DNS tab shows the state when the host is opened again). Nothing when every ticked name was taken.
 *
 * @param {Array<{ name: string }>|undefined} wanted  the request's npmproDnsRecords
 * @param {Array<Object>|undefined} states  the answer's npmproDnsRecords
 */
export function showRefusedTicks(wanted, states) {
	const refused = refusedTicks(wanted, states);
	if (refused.length === 0) return;
	showWarning(
		<ul className="m-0 list-none p-0" data-dns-refused>
			{refused.map(({ name, id, detail }) => (
				<li key={name}>
					{intl.formatMessage(
						{ id: "host-dns.refused" },
						{ name, reason: id ? intl.formatMessage({ id }) : (detail ?? "") },
					)}
				</li>
			))}
		</ul>,
	);
}

// the text of a probe: checking, its answer, or that it could not run; null before a probe
export function ProbeText({ probe }) {
	if (probe?.status === "checking") {
		return (
			<T id={probe.address ? "host-dns.checking" : "host-dns.checking-plain"} data={{ address: probe.address }} />
		);
	}
	if (probe?.status === "failed") {
		return (
			<span data-dns-reach="failed">
				<T id="host-dns.reach.failed" />
			</span>
		);
	}
	const text = probe?.result ? reachText(probe.result) : null;
	return text ? (
		<span data-dns-reach={probe.result.result}>
			<T id={text.id} data={text.values} />
		</span>
	) : null;
}

// one ticked name: the box for the user's own confirmation, what Save will create and the options
export function TickDetails({ index, entry, row, reach, now, error, onChange, disabled }) {
	// no valid reach at the server (still checking, not reachable, or the answer is older than it remembers): the
	// user confirms
	const confirm = Boolean(reach) && reachPending({ reach }, now);
	const errorId = `dns-reach-${index}-error`;
	return (
		<div className="flex flex-col gap-2 pl-7">
			{confirm ? (
				<div className="flex flex-col gap-1 text-sm">
					<div className="flex items-start gap-2">
						<Checkbox
							id={`dns-reach-${index}`}
							checked={entry.reachConfirmed === true}
							disabled={disabled}
							aria-invalid={error ? true : undefined}
							aria-describedby={error ? errorId : undefined}
							onCheckedChange={(checked) => onChange({ ...entry, reachConfirmed: checked === true })}
						/>
						<label htmlFor={`dns-reach-${index}`}>
							<T id="host-dns.reach-confirm" />
						</label>
					</div>
					{error ? (
						<p id={errorId} className="pl-6 text-sm text-destructive" data-dns-reach-error>
							{error}
						</p>
					) : null}
				</div>
			) : null}
			{row.willCreate ? (
				<p className={NOTE} data-dns-will-create>
					<T id={row.willCreate.id} data={row.willCreate.values} />
				</p>
			) : null}
			{row.willReplace ? (
				<p className={NOTE} data-dns-will-replace>
					<T id={row.willReplace.id} data={row.willReplace.values} />
				</p>
			) : null}
			{row.showProxied ? (
				<div className="flex items-start gap-2 text-sm">
					<Checkbox
						id={`dns-proxied-${index}`}
						checked={entry.proxied === true}
						disabled={disabled}
						onCheckedChange={(checked) => onChange({ ...entry, proxied: checked === true })}
					/>
					<label htmlFor={`dns-proxied-${index}`}>
						<T id="host-dns.proxied" />
					</label>
				</div>
			) : null}
			{row.showIpv6 ? (
				<div className="flex flex-col gap-1 text-sm">
					<div className="flex items-start gap-2">
						<Checkbox
							id={`dns-ipv6-${index}`}
							checked={entry.ipv6 === true}
							disabled={disabled}
							aria-describedby={`dns-ipv6-note-${index}`}
							onCheckedChange={(checked) => onChange({ ...entry, ipv6: checked === true })}
						/>
						<label htmlFor={`dns-ipv6-${index}`}>
							<T id="host-dns.ipv6" />
						</label>
					</div>
					<p id={`dns-ipv6-note-${index}`} className={`${NOTE} pl-6`}>
						<T id="host-dns.ipv6.note" />
					</p>
				</div>
			) : null}
		</div>
	);
}

// the plan while it loads (a polite region that is always there) and when it failed, with Try again
export function PlanState({ loading, failed, retry }) {
	if (failed) {
		return (
			<div className="mb-3 flex flex-wrap items-center gap-2 text-sm" data-dns-plan-failed>
				<span className="text-destructive" role="alert">
					<T id="host-dns.plan-failed" />
				</span>
				<Button type="button" variant="outline" size="xs" onClick={retry}>
					<T id="host-dns.plan-retry" />
				</Button>
			</div>
		);
	}
	return (
		<p className={`${NOTE} mb-2 empty:mb-0`} aria-live="polite" data-dns-plan-loading={loading || undefined}>
			{loading ? <T id="host-dns.plan-loading" /> : null}
		</p>
	);
}

// the row under a name: the probe's text, then the details of its tick
export function DetailsRow({ colSpan, probe, children }) {
	return (
		<TableRow className="border-0 hover:bg-transparent max-md:block" role="row">
			<TableCell colSpan={colSpan} className="p-0 whitespace-normal max-md:block" role="cell">
				<span className={`${NOTE} block pb-2 pl-2 max-md:pl-0`}>
					<ProbeText probe={probe} />
				</span>
				{children ? <div className="pb-3 max-md:pb-0">{children}</div> : null}
			</TableCell>
		</TableRow>
	);
}

// the plain Create record box of a name; below md its label says what it does (the header row is hidden there)
export function TickBox({ id, name, checked, disabled, described, onChange }) {
	return (
		<div className="flex items-center gap-2">
			<Checkbox
				id={id}
				checked={checked}
				disabled={disabled}
				aria-label={intl.formatMessage({ id: "host-dns.create-label" }, { name })}
				aria-describedby={described ? `${id}-note` : undefined}
				onCheckedChange={onChange}
			/>
			<label htmlFor={id} className="text-sm md:hidden">
				<T id="host-dns.column.create" />
			</label>
		</div>
	);
}

// the state cell: the check's state, under it the details (Proxied, addresses, how it was found, why not), then the
// record row's state; on wide screens and in the stacked phone layout alike
export function StateCell({ line, row, record }) {
	const details = Boolean(line && (line.proxied || line.addresses.length || line.via || line.reason));
	return (
		<div className="flex flex-col items-start gap-1">
			{line ? (
				<StatusBadge tone={line.tone} data-dns-state={line.state}>
					<T id={line.stateId} />
				</StatusBadge>
			) : (
				<span className="text-muted-foreground">
					<T id="dns-check.not-checked" />
				</span>
			)}
			{details ? (
				<div className="flex flex-wrap items-center gap-x-2 gap-y-1" data-dns-details>
					{line.proxied ? (
						<StatusBadge tone="info" dot={false}>
							<T id="dns-check.proxied" />
						</StatusBadge>
					) : null}
					{line.addresses.length ? (
						<span className="font-mono text-xs text-muted-foreground wrap-anywhere" data-dns-addresses>
							{line.addresses.join(", ")}
						</span>
					) : null}
					{line.via ? (
						<span className="text-muted-foreground">
							<T id={line.via.id} data={line.via.values} />
						</span>
					) : null}
					{line.reason ? (
						<span className="text-muted-foreground">
							<T id={line.reason.id} />
							{line.reason.detail ? `: ${line.reason.detail}` : null}
						</span>
					) : null}
				</div>
			) : null}
			{row.line ? (
				<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
					<RecordState row={row} record={record} />
				</div>
			) : null}
		</div>
	);
}

// the state of the stored record row, with the provider's text
export function RecordState({ row, record }) {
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
 * The rows of names the host no longer has whose record is still at the provider, each with its actions as buttons
 *
 * @param {Object} props
 * @param {Object[]} props.records     the orphan rows (leftOverRows)
 * @param {Object[]} props.allRecords  the host's stored record rows
 * @param {{ canTick: boolean, readOnly: boolean }} props.rights
 * @param {(action: string, record: Object) => void} props.onAsk  opens the question of an action
 */
export function LeftOverList({ records, allRecords, rights, onAsk }) {
	if (records.length === 0) return null;
	return (
		<section className="mt-4">
			<h3 className="mb-2 text-sm font-medium">
				<T id="host-dns.left-over" />
			</h3>
			<ul className="m-0 list-none divide-y rounded-md border p-0" data-dns-left-over>
				{records.map((record) => {
					const orphan = tabRows({ names: [record.name], records: allRecords, ticks: [], rights })[0];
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
									onClick={() => onAsk(action, record)}
								>
									<T id={ACTIONS[action].titleId} />
								</Button>
							))}
						</li>
					);
				})}
			</ul>
		</section>
	);
}

/**
 * The top line of the DNS tab: when the host was checked (and that its names changed since), the Check again button
 * and, for a host not saved yet, why the button is off
 *
 * @param {Object} props
 * @param {Object} [props.entry]       the host's last check
 * @param {string[]} props.formNames   the form's domain names
 * @param {number} [props.hostId]      the saved host's id; none for a new host
 * @param {boolean} props.pending      a check is running
 * @param {boolean} props.readOnly     a View window: names that changed are not said to need a save
 * @param {() => void} props.onCheck
 */
export function CheckBar({ entry, formNames, hostId, pending, readOnly, onCheck }) {
	return (
		<div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
			<p className={`${NOTE} m-0`}>
				{entry ? (
					<>
						<T id="dns-check.checked-on" data={{ date: formatDateTime(entry.checkedOn) }} />
						{namesChanged(formNames, entry.names) ? (
							<>
								{" "}
								<T id={readOnly ? "dns-check.changed-view" : "dns-check.changed"} />
							</>
						) : null}
					</>
				) : (
					<T id="dns-check.not-checked" />
				)}
			</p>
			<Button size="sm" onClick={onCheck} isLoading={pending} disabled={!hostId} data-dns-check-button>
				<Globe data-icon="inline-start" aria-hidden="true" />
				<T id="host-dns.check-again" />
			</Button>
			{hostId ? null : (
				<span className={NOTE} data-dns-tab-save-first>
					<T id="host-dns.save-first" />
				</span>
			)}
		</div>
	);
}

// the header row of the names table; the Create record column only for a user who may tick
export function NamesHeader({ canManage, className }) {
	return (
		<TableHeader className={className} role="rowgroup">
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
	);
}

// one live region for the probe texts, outside the table and there from the start, so each is announced
export function ProbeLiveRegion({ shown, probes }) {
	return (
		<div className="sr-only" aria-live="polite">
			{shown.map((one) => (
				<p key={one.name.toLowerCase()}>
					{one.name}: <ProbeText probe={probes[one.name.toLowerCase()]} />
				</p>
			))}
		</div>
	);
}

// the notes under the names table: what a tick does, and that Save deletes the records of unticked kept names
export function TabNotes({ dropsRecords }) {
	return (
		<>
			<p className={`${NOTE} mt-3 mb-0`}>
				<T id="host-dns.tab.note" />
			</p>
			{dropsRecords ? (
				<p className={`${NOTE} mt-2 mb-0`} data-dns-off-note>
					<T id="host-dns.off-note" />
				</p>
			) : null}
		</>
	);
}
