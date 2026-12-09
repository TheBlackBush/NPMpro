import { useQueryClient } from "@tanstack/react-query";
import { Globe, Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import {
	Button,
	ErrorAlert,
	HasPermission,
	HostRetryButton,
	ImportExportButtons,
	ListPage,
	ListToolbar,
	LoadingPage,
} from "src/components";
import {
	getDirectory,
	useCanManage,
	useCheckHostDns,
	useDirectorySuggestions,
	useHostDnsChecks,
	useListFilters,
	usePaging,
	useRetryFailed,
	useRetryHost,
} from "src/hooks";
import { intl, T } from "src/locale";
import { showDeleteConfirmModal } from "src/modals";
import { checkBatches, checkCounts, checksOfType } from "src/modules/DnsCheck";
import { canRetry } from "src/modules/HostRetry";
import { addTag, tagNames } from "src/modules/HostTags";
import { deleteInvalidations, toggleInvalidations } from "src/modules/HostTypes";
import { activeFilterCount, filterHosts } from "src/modules/ListFilters";
import { MANAGE } from "src/modules/Permissions";
import {
	getNginxConfigError,
	showApiError,
	showNginxConfigError,
	showObjectSuccess,
	showRetryResult,
	showRetrySummary,
	showSuccess,
	showWarning,
} from "src/notifications";

const FILTERS = ["status", "tls", "group", "tags"];

/**
 * The list page of a host type: query, filters, toolbar, import and export, and the row actions. list is the type's
 * config (pages/Nginx/<Type>/listType.jsx).
 */
export function HostListPage({ list }) {
	const queryClient = useQueryClient();
	const [sorting, setSorting] = useState([{ id: "enabled", desc: false }]);
	// only the ids, headers and sortability are read here; the cells render in the table
	const columns = list.useColumns();
	const { isFetching, isPending, isError, error, data } = list.useList(list.expand);
	// the DNS check: streams have no names, so no badge and no button
	const hasDnsCheck = list.type !== "stream";
	const { data: dnsChecks } = useHostDnsChecks({ enabled: hasDnsCheck });
	const dnsChecksById = useMemo(
		() => (hasDnsCheck ? checksOfType(dnsChecks, list.type) : undefined),
		[hasDnsCheck, dnsChecks, list.type],
	);
	const { mutateAsync: checkDns, isPending: isChecking } = useCheckHostDns();
	const canManage = useCanManage(list.section);
	const { mutateAsync: retryHost, isPending: isRetryingHost } = useRetryHost(list.type);
	const { mutateAsync: retryFailed, isPending: isRetryingAll } = useRetryFailed();
	const retryBusy = isRetryingHost || isRetryingAll;
	// the hosts of the page the table shows now (set while it renders)
	const pageRowsRef = useRef([]);
	const groups = useDirectorySuggestions(data);
	// only the tags of this list: a tag of another host type would filter this one to nothing
	const tags = useMemo(() => tagNames(data ?? []), [data]);
	const { filters, setFilter, clear } = useListFilters(groups, tags);
	const displayedHosts = filterHosts(data ?? [], filters, {
		searchText: list.searchText,
		getGroup: (item) => getDirectory(item) ?? "",
		getTags: (item) => item.npmproTags ?? [],
	});
	// a search, a filter or a new sort starts on the first page
	const paging = usePaging({
		list: list.pagingKey,
		total: displayedHosts.length,
		signature: JSON.stringify([filters, sorting]),
	});

	if (isPending) {
		return <LoadingPage noLogo delay={300} />;
	}

	if (isError) {
		return <ErrorAlert error={error} />;
	}

	const hostOf = (id) => data?.find((item) => item.id === id);
	const { Table, showModal } = list;
	const isFiltered = activeFilterCount(filters, FILTERS) > 0 && Boolean(data?.length);
	const groupingActive = displayedHosts.some(getDirectory);

	// turns the host on or off and says how it went; throws when the request fails. The list is refreshed also then:
	// a change whose reload failed is stored
	const toggle = async (id, enabled) => {
		let row;
		try {
			row = await list.toggle(id, enabled);
		} finally {
			await Promise.all(
				toggleInvalidations(list.type, id).map((queryKey) => queryClient.invalidateQueries({ queryKey })),
			);
		}
		const nginxErr = getNginxConfigError(row);
		if (nginxErr === null) {
			showObjectSuccess(list.object, enabled ? "enabled" : "disabled");
		} else {
			showNginxConfigError(list.object, nginxErr);
		}
	};

	const handleDisableToggle = async (id, enabled) => {
		// a type may ask first (the proxy host that serves this page); the dialog shows a failure itself
		const question = enabled ? null : list.disableQuestion?.(hostOf(id));
		if (question) {
			showDeleteConfirmModal({ ...question, onConfirm: () => toggle(id, false), invalidations: [] });
			return;
		}
		try {
			await toggle(id, enabled);
		} catch (err) {
			showApiError(err);
		}
	};

	// writes one host's config again and says how it went
	const handleRetry = async (id) => {
		try {
			showRetryResult(await retryHost(id), list.object);
		} catch (err) {
			showApiError(err);
		}
	};

	// Retry all: the hosts of this type whose config failed (the list is filtered to them)
	const handleRetryAll = async () => {
		try {
			const { fixed, failed } = await retryFailed([list.kind]);
			showRetrySummary({ fixed: fixed.length, failed: failed.length });
		} catch (err) {
			showApiError(err);
		}
	};

	const showRetryAll = canManage && filters.status === "error" && displayedHosts.some(canRetry);

	const handleCheckDns = async () => {
		const batches = checkBatches(list.type, pageRowsRef.current);
		if (batches.length === 0) {
			showWarning(intl.formatMessage({ id: "dns-check.nothing" }));
			return;
		}
		try {
			// one request after the other: each runs its lookups four at a time
			const hosts = await batches.reduce(
				async (done, batch) => [...(await done), ...(await checkDns(batch))],
				Promise.resolve([]),
			);
			showSuccess(intl.formatMessage({ id: "dns-check.toast" }, checkCounts(hosts)));
		} catch (err) {
			showApiError(err);
		}
	};

	const handleDelete = (id) => {
		const host = hostOf(id);
		showDeleteConfirmModal({
			title: <T id="object.delete" tData={{ object: list.object }} />,
			onConfirm: async () => {
				await list.remove(id);
				showObjectSuccess(list.object, "deleted");
			},
			invalidations: deleteInvalidations(list.type, id),
			children: <T id="object.delete.content" tData={{ object: list.object }} />,
			subject: list.deleteSubject(host),
			details: list.deleteDetails?.(host),
			warning: list.deleteWarning?.(host),
		});
	};

	return (
		<ListPage
			title={<T id={list.objects} />}
			section={list.section}
			count={data.length}
			help={list.help}
			actions={
				<>
					<ImportExportButtons
						kind={list.kind}
						permissionSection={list.section}
						hasItems={Boolean(data?.length)}
					/>
					{showRetryAll ? (
						<HostRetryButton onRetry={handleRetryAll} disabled={retryBusy} data-retry-all>
							<T id="action.retry-all" />
						</HostRetryButton>
					) : null}
					{hasDnsCheck && data?.length ? (
						<Button size="sm" onClick={handleCheckDns} isLoading={isChecking} data-dns-check-page>
							<Globe data-icon="inline-start" aria-hidden="true" />
							<T id="dns-check.check-dns" />
						</Button>
					) : null}
					<HasPermission section={list.section} permission={MANAGE} hideError>
						{data?.length ? (
							<Button color="primary" size="sm" onClick={() => showModal("new")}>
								<Plus data-icon="inline-start" aria-hidden="true" />
								<T id="object.add" tData={{ object: list.object }} />
							</Button>
						) : null}
					</HasPermission>
				</>
			}
			toolbar={
				<ListToolbar
					filters={filters}
					setFilter={setFilter}
					clear={clear}
					total={data?.length ?? 0}
					shown={displayedHosts.length}
					kinds={FILTERS}
					groups={groups}
					tags={tags}
					sorting={{ columns, state: sorting, onChange: setSorting }}
				/>
			}
		>
			<Table
				data={displayedHosts}
				paging={paging}
				dnsChecks={dnsChecksById}
				pageRowsRef={pageRowsRef}
				groupBy={groupingActive ? getDirectory : undefined}
				renderGroupLabel={(key) => (key === "" ? <T id={list.noDirectory} /> : key)}
				isFiltered={isFiltered}
				onClearFilters={clear}
				isFetching={isFetching}
				sorting={sorting}
				onSortingChange={setSorting}
				onEdit={(id) => showModal(id)}
				onClone={(id) => showModal(id, true)}
				onDelete={handleDelete}
				onDisableToggle={handleDisableToggle}
				onRetry={canManage ? handleRetry : undefined}
				retryBusy={retryBusy}
				onTagClick={(tag) => setFilter("tag", addTag(filters.tags, tag))}
				onNew={() => showModal("new")}
			/>
		</ListPage>
	);
}
