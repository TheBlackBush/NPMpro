import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { deleteDdnsRecord, removeHostDnsRecordAtProvider } from "src/api/backend";
import { Button, ErrorAlert, HasPermission, ListPage, ListToolbar, LoadingPage } from "src/components";
import {
	DDNS_KEYS,
	useDdnsRecords,
	useListFilters,
	usePaging,
	useSetDdnsRecord,
	useUpdateDdnsRecordNow,
} from "src/hooks";
import { intl, T } from "src/locale";
import {
	showDdnsDeleteModal,
	showDdnsHistoryModal,
	showDdnsRecordModal,
	showDeleteConfirmModal,
	showHostOfRecord,
} from "src/modals";
import { DDNS_RECORD_LIST_EXPAND } from "src/modules/CertificateTabs";
import { deleteDoneToast, deleteFailure, failureText } from "src/modules/DdnsDelete";
import { recordStateOf } from "src/modules/DdnsForms";
import { hostRecordInvalidations } from "src/modules/DdnsManaged";
import { activeFilterCount } from "src/modules/ListFilters";
import { CERTIFICATES, MANAGE } from "src/modules/Permissions";
import { showApiError, showError, showObjectSuccess, showSuccess } from "src/notifications";
import { CertificateTabs } from "../Tabs";
import { ddnsApiErrorText, ddnsErrorText } from "./errorText";
import { StatusCard } from "./StatusCard";
import { ADD_RECORD_FOCUS, SuggestionsBar } from "./SuggestionsBar";
import Table, { useColumns } from "./Table";

export default function TableWrapper() {
	const [sorting, setSorting] = useState([{ id: "name", desc: false }]);
	// only the ids, headers and sortability are read here; the cells render in Table
	const columns = useColumns();
	const { filters, setFilter, clear } = useListFilters();
	const { isFetching, isPending, isError, error, data } = useDdnsRecords(DDNS_RECORD_LIST_EXPAND);
	const [updatingId, setUpdatingId] = useState(null);
	const updateNow = useUpdateDdnsRecordNow();
	const setRecord = useSetDdnsRecord();

	// ids seen updating on the server: when the poll shows one failed, the failure is announced once
	const seenUpdating = useRef(new Set());
	useEffect(() => {
		for (const record of data ?? []) {
			if (record.updating === true) {
				seenUpdating.current.add(record.id);
			} else if (seenUpdating.current.delete(record.id) && recordStateOf(record, Date.now()).kind === "failed") {
				showError(
					ddnsErrorText(record) ?? intl.formatMessage({ id: "ddns.toast.failed" }, { name: record.name }),
				);
			}
		}
	}, [data]);

	const needle = filters.q.trim().toLowerCase();
	const displayed = (data ?? []).filter(
		(item) =>
			needle === "" ||
			item.name.toLowerCase().includes(needle) ||
			(item.target ?? "").toLowerCase().includes(needle),
	);
	const isFiltered = activeFilterCount(filters, []) > 0 && Boolean(data?.length);
	// a search or a new sort starts on the first page
	const paging = usePaging({
		list: "ddns-records",
		total: displayed.length,
		signature: JSON.stringify([filters, sorting]),
	});

	const loaded = !(isPending || isError);

	const onUpdateNow = (id) => {
		if (updatingId !== null) return;
		setUpdatingId(id);
		updateNow.mutate(id, {
			onSuccess: (record) => {
				const state = recordStateOf(record, Date.now());
				if (state.kind === "failed") {
					showError(
						ddnsErrorText(record) ?? intl.formatMessage({ id: "ddns.toast.failed" }, { name: record.name }),
					);
					return;
				}
				showSuccess(intl.formatMessage({ id: `ddns.toast.${state.kind}` }, { name: record.name }));
			},
			// inside the cooldown the answer names the next write time (shown local); a paused updater answers 409
			onError: (err) => {
				const text = ddnsApiErrorText(err);
				if (text === null) showApiError(err);
				else showError(text);
			},
			onSettled: () => setUpdatingId(null),
		});
	};

	return (
		<ListPage
			title={<T id="certificates-dns" />}
			section="certificates"
			help="Certificates"
			tabs={
				<>
					<CertificateTabs />
					<StatusCard />
					<SuggestionsBar />
				</>
			}
			actions={
				<HasPermission section={CERTIFICATES} permission={MANAGE} hideError>
					{data?.length ? (
						<Button
							color="primary"
							size="sm"
							data-focus-target={ADD_RECORD_FOCUS}
							onClick={() => showDdnsRecordModal()}
						>
							<Plus data-icon="inline-start" aria-hidden="true" />
							<T id="ddns.add" />
						</Button>
					) : null}
				</HasPermission>
			}
			toolbar={
				loaded ? (
					<ListToolbar
						filters={filters}
						setFilter={setFilter}
						clear={clear}
						total={data?.length ?? 0}
						shown={displayed.length}
						kinds={[]}
						sorting={{ columns, state: sorting, onChange: setSorting }}
					/>
				) : null
			}
		>
			{/* while the list loads or fails, the title and the tabs stay and the card holds the state */}
			{isPending ? (
				<LoadingPage noLogo delay={300} />
			) : isError ? (
				<div className="p-4">
					<ErrorAlert error={error} />
				</div>
			) : (
				<Table
					data={displayed}
					paging={paging}
					isFetching={isFetching}
					isFiltered={isFiltered}
					onClearFilters={clear}
					sorting={sorting}
					onSortingChange={setSorting}
					updatingId={updatingId}
					onEdit={(id) => showDdnsRecordModal(id)}
					onHistory={(id) => showDdnsHistoryModal(id)}
					onUpdateNow={onUpdateNow}
					onToggle={(id) => {
						const record = data?.find((item) => item.id === id);
						if (!record) return;
						setRecord.mutate(
							{ id, enabled: !record.enabled },
							{
								onSuccess: () =>
									showObjectSuccess("ddns-record", record.enabled ? "disabled" : "enabled"),
								onError: showApiError,
							},
						);
					}}
					onOpenHost={showHostOfRecord}
					onRemoveAtProvider={(record) =>
						showDeleteConfirmModal({
							title: <T id="host-dns.remove" />,
							children: <T id="host-dns.remove.confirm" />,
							subject: record.name,
							confirmLabel: <T id="host-dns.remove" />,
							invalidations: [...DDNS_KEYS, ...hostRecordInvalidations(record)],
							onConfirm: async () => {
								const answer = await removeHostDnsRecordAtProvider(record.id);
								// a provider that still refuses keeps the row: say so, the row shows the new error
								if (answer?.state === "orphan") {
									showError(
										answer.message ??
											intl.formatMessage({ id: "ddns.orphan.still" }, { name: record.name }),
									);
									return;
								}
								showSuccess(intl.formatMessage({ id: "host-dns.remove.done" }, { name: record.name }));
							},
						})
					}
					onForget={(record) =>
						showDeleteConfirmModal({
							title: <T id="ddns.action.forget" />,
							children: <T id="ddns.forget.confirm" />,
							subject: record.name,
							confirmLabel: <T id="ddns.action.forget" />,
							invalidations: [
								...DDNS_KEYS,
								["dns-credentials"],
								["dns-credential"],
								...hostRecordInvalidations(record),
							],
							onConfirm: async () => {
								await deleteDdnsRecord(record.id);
								showSuccess(intl.formatMessage({ id: "ddns.forget.done" }, { name: record.name }));
							},
						})
					}
					onDeleteRetry={(record) =>
						showDeleteConfirmModal({
							title: <T id="host-dns.remove" />,
							children: <T id="host-dns.remove.confirm" />,
							subject: record.name,
							confirmLabel: <T id="host-dns.remove" />,
							invalidations: [...DDNS_KEYS, ["dns-credentials"], ["dns-credential"]],
							onConfirm: async () => {
								let answer;
								try {
									answer = await deleteDdnsRecord(record.id, { atProvider: true });
								} catch (err) {
									const failed = deleteFailure(err);
									if (failed === null) throw err;
									// the row stays with the new error (the window closes and the list shows it)
									const text = failureText({
										...failed,
										provider: failed.provider ?? record.provider,
									});
									showError(intl.formatMessage({ id: text.id }, text.values));
									return;
								}
								if (deleteDoneToast(true, answer) === "at-provider") {
									showSuccess(
										intl.formatMessage(
											{ id: "ddns.delete.done-at-provider" },
											{ name: record.name },
										),
									);
								} else {
									showObjectSuccess("ddns-record", "deleted");
								}
							},
						})
					}
					onDeleteRowOnly={(record) =>
						showDeleteConfirmModal({
							title: <T id="ddns.delete.forget" />,
							children: <T id="ddns.forget.confirm" />,
							subject: record.name,
							confirmLabel: <T id="ddns.delete.forget" />,
							invalidations: [...DDNS_KEYS, ["dns-credentials"], ["dns-credential"]],
							onConfirm: async () => {
								await deleteDdnsRecord(record.id);
								showObjectSuccess("ddns-record", "deleted");
							},
						})
					}
					onDelete={(id) => {
						const record = data?.find((item) => item.id === id);
						if (!record) return;
						showDdnsDeleteModal({ record });
					}}
				/>
			)}
		</ListPage>
	);
}
