import { useWatch } from "react-hook-form";
import { StatusBadge } from "src/components/StatusBadge";
import { Button } from "src/components/ui/button";
import { useHostDnsChecks } from "src/hooks";
import { intl, T } from "src/locale";
import { checkOfHost, nameLine } from "src/modules/DnsCheck";
import { DNS_TAB, summaryOf } from "src/modules/HostDnsTab";
import { useReadOnly } from "./HookForm";
import { useOpenTab } from "./ModalTabs";

/**
 * The one line under Domain Names on the Details tab: how many names are in each check state, how many are not
 * checked, and a link to the DNS tab. It reads the stored checks only and never asks a provider. A new host says to
 * save first.
 *
 * @param {Object} props
 * @param {"proxy"|"redirection"|"dead"} props.type
 * @param {number} [props.hostId]  the saved host's id; none for a new host
 */
export function HostDnsSummary({ type, hostId }) {
	const names = useWatch({ name: "domainNames" });
	const { data: checks } = useHostDnsChecks();
	const open = useOpenTab();
	const readOnly = useReadOnly();
	const summary = summaryOf(names, hostId ? checkOfHost(checks, type, hostId) : undefined);
	return (
		<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-dns-summary>
			<span className="font-medium">
				<T id="host-dns.summary.label" />
			</span>
			{hostId ? (
				<>
					{summary.counts.map(({ state, count }) => {
						const line = nameLine({ state });
						return (
							<StatusBadge key={state} tone={line.tone} data-dns-state={state}>
								{intl.formatMessage(
									{ id: "host-dns.summary.count" },
									{ count, state: intl.formatMessage({ id: line.stateId }) },
								)}
							</StatusBadge>
						);
					})}
					{summary.unchecked > 0 ? (
						<span className="text-muted-foreground">
							<T id="host-dns.summary.unchecked" data={{ count: summary.unchecked }} />
						</span>
					) : null}
					{summary.changed ? (
						<span className="text-muted-foreground">
							<T id={readOnly ? "dns-check.changed-view" : "dns-check.changed"} />
						</span>
					) : null}
				</>
			) : (
				<span className="text-muted-foreground" data-dns-save-first>
					<T id="host-dns.save-first" />
				</span>
			)}
			<Button type="button" variant="link" size="sm" onClick={() => open(DNS_TAB.id)}>
				<T id="host-dns.summary.open" />
			</Button>
		</div>
	);
}
