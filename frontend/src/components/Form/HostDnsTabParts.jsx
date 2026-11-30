import { Button } from "src/components/Button";
import { Checkbox } from "src/components/ui/checkbox";
import { intl, T } from "src/locale";
import { reachPending, reachText, refusedTicks } from "src/modules/HostDnsRecords";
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
 * may close; the card shows the state when the host is opened again). Nothing when every ticked name was taken.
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
