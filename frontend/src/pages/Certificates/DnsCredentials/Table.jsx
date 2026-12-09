import { createColumnHelper } from "@tanstack/react-table";
import { Activity, Eraser, Eye, GitMerge, KeyRound, SquarePen, Trash2 } from "lucide-react";
import { useMemo, useRef } from "react";
import { EmptyData, GravatarFormatter, RowActions, ValueWithDateFormatter } from "src/components";
import { TableLayout } from "src/components/Table/TableLayout";
import { useAppTable } from "src/components/Table/useAppTable";
import { Badge } from "src/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "src/components/ui/popover";
import { useCanManage, useDnsCredentials, useDnsProviders, useTestDnsCredential } from "src/hooks";
import { intl, T } from "src/locale";
import { showDnsChallengesModal, showMergeDnsCredentialModal } from "src/modals";
import { DNS_CREDENTIAL_LIST_EXPAND } from "src/modules/CertificateTabs";
import { testStateOf } from "src/modules/DnsCheck";
import { mergeTargets } from "src/modules/DnsCredentialMerge";
import { displayDomain } from "src/modules/DnsDomainForms";
import { CERTIFICATES } from "src/modules/Permissions";
import { showApiError, showError, showSuccess, showWarning } from "src/notifications";

function UsedBy({ certificates }) {
	if (certificates.length === 0) {
		return <span className="text-muted-foreground">0</span>;
	}
	return (
		<Popover>
			<PopoverTrigger asChild>
				<button
					type="button"
					className="rounded-sm text-start underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
					aria-label={`${intl.formatMessage({ id: "dns-credentials.used-by" })}: ${certificates.length}`}
				>
					{certificates.length}
				</button>
			</PopoverTrigger>
			<PopoverContent align="start" className="w-auto max-w-80">
				{certificates.map((cert) => (
					<div key={cert.id}>{cert.niceName}</div>
				))}
			</PopoverContent>
		</Popover>
	);
}

// under the name: another credential of the same owner and provider holds the same key (a merge candidate)
function SameKeyHint({ sameKeyAs }) {
	const { data: rows } = useDnsCredentials(DNS_CREDENTIAL_LIST_EXPAND);
	if (!sameKeyAs) return null;
	const other = rows?.find((r) => r.id === sameKeyAs);
	return (
		<div className="text-xs text-muted-foreground wrap-anywhere">
			{intl.formatMessage({ id: "dns-credentials.same-key" }, { name: other?.name || `#${sameKeyAs}` })}
		</div>
	);
}

const SHOWN_DOMAINS = 2;

// the first names and "+N"; the full list opens in a popover
function Domains({ domains }) {
	if (domains.length === 0) {
		return <span className="text-muted-foreground">0</span>;
	}
	const more = domains.length - SHOWN_DOMAINS;
	return (
		<div className="flex min-w-0 flex-wrap items-center gap-x-2">
			<span className="wrap-anywhere">{domains.slice(0, SHOWN_DOMAINS).map(displayDomain).join(", ")}</span>
			{more > 0 ? (
				<Popover>
					<PopoverTrigger asChild>
						<button
							type="button"
							className="rounded-sm text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
							aria-label={`${intl.formatMessage({ id: "dns-domains" })}: ${domains.length}`}
						>
							{intl.formatMessage({ id: "dns-domains.more" }, { count: more })}
						</button>
					</PopoverTrigger>
					<PopoverContent align="start" className="w-auto max-w-80">
						{domains.map((name) => (
							<div key={name} className="wrap-anywhere" title={name}>
								{displayDomain(name)}
							</div>
						))}
					</PopoverContent>
				</Popover>
			) : null}
		</div>
	);
}

// the result of a Test as a toast: green for works, red for a refusal, amber for a failure
const showTestResult = (credential, answer) => {
	const state = testStateOf(answer);
	const text = `${credential.name || `#${credential.id}`}: ${intl.formatMessage({ id: state.messageId }, state.values)}`;
	if (state.tone === "success") showSuccess(text);
	else if (state.tone === "destructive") showError(text);
	else showWarning(text);
};

function DnsCredentialActions({ credential, onDelete, onEdit }) {
	const canManage = useCanManage(CERTIFICATES);
	const { data: providers } = useDnsProviders();
	const { mutateAsync: testCredential } = useTestDnsCredential();
	// the same query as the list, so the other rows are at hand
	const { data: rows } = useDnsCredentials(DNS_CREDENTIAL_LIST_EXPAND);
	const targets = mergeTargets(credential, rows);
	const supported = providers?.find((p) => p.id === credential.provider)?.listsDomains === true;
	const cleans = providers?.find((p) => p.id === credential.provider)?.cleansChallenges === true;
	const running = useRef(false);
	const test = async () => {
		// a second select while a test of this credential runs sends nothing
		if (running.current) return;
		running.current = true;
		try {
			showTestResult(credential, await testCredential(credential.id));
		} catch (err) {
			showApiError(err);
		} finally {
			running.current = false;
		}
	};
	const inUse = (credential.certificates?.length ?? 0) > 0;
	return (
		<RowActions
			// names the row, so the buttons of a list are told apart
			label={intl.formatMessage({ id: "list.row-actions" }, { name: credential.name || `#${credential.id}` })}
			focusKey={`dns-credential-${credential.id}`}
			title={<T id="object.actions-title" tData={{ object: "dns-credential" }} data={{ id: credential.id }} />}
			items={[
				{
					key: "edit",
					// a user who may only view gets the View window
					label: <T id={canManage ? "action.edit" : "action.view"} />,
					icon: canManage ? SquarePen : Eye,
					primary: true,
					ariaLabel: canManage
						? intl.formatMessage({ id: "list.row-edit" }, { name: credential.name || `#${credential.id}` })
						: intl.formatMessage({ id: "list.row-view" }, { name: credential.name || `#${credential.id}` }),
					onSelect: () => onEdit?.(credential.id),
				},
				{
					key: "test",
					label: <T id="dns-credentials.test" />,
					icon: Activity,
					onSelect: test,
					// a provider without a read call, or a credential that cannot be decrypted, has nothing to test with
					disabled: !supported || Boolean(credential.decryptError),
					note: supported
						? credential.decryptError
							? intl.formatMessage({ id: "dns-credentials.decrypt-error-short" })
							: undefined
						: intl.formatMessage({ id: "dns-credentials.test.unsupported" }),
					hidden: !canManage,
				},
				{
					key: "cleanup",
					label: <T id="dns-challenges.menu" />,
					icon: Eraser,
					onSelect: () =>
						showDnsChallengesModal({ credentialId: credential.id, credentialName: credential.name }),
					// a provider without a confirmed TXT list and delete, or a credential that cannot be decrypted
					disabled: !cleans || Boolean(credential.decryptError),
					note: cleans
						? credential.decryptError
							? intl.formatMessage({ id: "dns-credentials.decrypt-error-short" })
							: undefined
						: intl.formatMessage({ id: "dns-challenges.menu.unsupported" }),
					hidden: !canManage,
				},
				{
					key: "merge",
					label: <T id="action.merge-into" />,
					icon: GitMerge,
					onSelect: () => showMergeDnsCredentialModal(credential, targets),
					// needs another credential of the same provider and owner, and one that can be read
					hidden: !canManage || targets.length === 0,
					disabled: Boolean(credential.decryptError),
					note: credential.decryptError
						? intl.formatMessage({ id: "dns-credentials.decrypt-error-short" })
						: undefined,
				},
				{
					key: "delete",
					label: <T id="action.delete" />,
					icon: Trash2,
					onSelect: () => onDelete?.(credential.id),
					destructive: true,
					separatorBefore: true,
					// a credential used by a certificate cannot be deleted (the Used by column shows why)
					hidden: !canManage || inUse,
				},
			]}
		/>
	);
}

const columnHelper = createColumnHelper();

// Shared with the wrapper, which hands the sortable columns to the phone "Sort by" in ListToolbar.
// The columns keep their identity between renders and the row handlers reach the cells through the table meta
// (`meta.actions`); see the top of src/components/Table/hostColumns.jsx.
export function useColumns() {
	const { data: providers } = useDnsProviders();
	return useMemo(
		() => [
			columnHelper.accessor((row) => row.owner?.name, {
				id: "owner",
				enableSorting: false,
				cell: (info) => {
					const value = info.row.original.owner;
					return (
						<GravatarFormatter
							url={value ? value.avatar : ""}
							name={value ? value.name : intl.formatMessage({ id: "user.deleted" })}
						/>
					);
				},
				meta: {
					className: "w-px whitespace-nowrap pr-4",
					mobile: "hide-lg",
				},
			}),
			columnHelper.accessor((row) => row.name, {
				id: "name",
				meta: { mobile: "title" },
				header: intl.formatMessage({ id: "dns-credentials.name" }),
				cell: (info) => (
					<>
						<ValueWithDateFormatter
							value={info.row.original.name}
							createdOn={info.row.original.createdOn}
						/>
						{info.row.original.decryptError ? (
							<Badge variant="outline" className="ms-1 border-warning text-warning">
								<T id="dns-credentials.decrypt-error-short" />
							</Badge>
						) : null}
						<SameKeyHint sameKeyAs={info.row.original.sameKeyAs} />
					</>
				),
			}),
			columnHelper.accessor((row) => row.provider, {
				id: "provider",
				meta: {
					mobile: "summary",
					summaryText: (row) => providers?.find((p) => p.id === row.provider)?.name ?? row.provider,
				},
				header: intl.formatMessage({ id: "certificates.dns.provider" }),
				cell: (info) => providers?.find((p) => p.id === info.getValue())?.name ?? info.getValue(),
			}),
			columnHelper.accessor((row) => row.domains?.length ?? 0, {
				id: "domains",
				meta: {
					mobile: "summary",
					summaryText: (row) =>
						intl.formatMessage({ id: "dns-domains.count" }, { count: row.domains?.length ?? 0 }),
				},
				header: intl.formatMessage({ id: "dns-domains" }),
				cell: (info) => <Domains domains={info.row.original.domains ?? []} />,
			}),
			columnHelper.accessor((row) => row.certificates?.length ?? 0, {
				id: "usedBy",
				meta: {
					mobile: "summary",
					summaryText: (row) =>
						intl.formatMessage(
							{ id: "dns-credentials.used-by-count" },
							{ count: row.certificates?.length ?? 0 },
						),
				},
				header: intl.formatMessage({ id: "dns-credentials.used-by" }),
				cell: (info) => <UsedBy certificates={info.row.original.certificates ?? []} />,
			}),
			columnHelper.display({
				id: "actions",
				cell: (info) => (
					<DnsCredentialActions credential={info.row.original} {...info.table.options.meta?.actions} />
				),
				meta: {
					className: "text-right whitespace-nowrap",
					mobile: "title-end",
				},
			}),
		],
		[providers],
	);
}

export default function Table({ data, isFetching, isFiltered, onEdit, onDelete, onNew, sorting, onSortingChange }) {
	const columns = useColumns();

	const tableInstance = useAppTable({
		columns: columnHelper.columns(columns),
		data,
		// the row handlers live here, not in the columns (see useColumns)
		meta: { isFetching, actions: { onDelete, onEdit } },
		state: { sorting },
		onSortingChange,
	});

	return (
		<TableLayout
			tableInstance={tableInstance}
			emptyState={
				<EmptyData
					icon={KeyRound}
					object="dns-credential"
					objects="dns-credentials"
					tableInstance={tableInstance}
					onNew={onNew}
					isFiltered={isFiltered}
					section="dnsCredentials"
					permissionSection={CERTIFICATES}
				/>
			}
		/>
	);
}
