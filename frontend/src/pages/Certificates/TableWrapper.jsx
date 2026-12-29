import { useState } from "react";
import { deleteCertificate, downloadCertificate } from "src/api/backend";
import {
	certificateProviderTranslation,
	ErrorAlert,
	ImportExportButtons,
	ListPage,
	ListToolbar,
	LoadingPage,
} from "src/components";
import { useCertificates, useListFilters, usePaging, useWarningDays } from "src/hooks";
import { formatDateTime, T } from "src/locale";
import {
	showChangeDnsCredentialModal,
	showCustomCertificateModal,
	showDeleteConfirmModal,
	showEditCertificateDomainsModal,
	showReachabilityModal,
	showReissueCertificateModal,
	showRenewCertificateModal,
} from "src/modals";
import { CERTIFICATE_LIST_EXPAND } from "src/modules/CertificateTabs";
import { certificateInvalidations } from "src/modules/HostTypes";
import { activeFilterCount, filterCertificates } from "src/modules/ListFilters";
import { SEARCH_TEXT } from "src/modules/ObjectSearch";
import { CERTIFICATES } from "src/modules/Permissions";
import { showApiError, showObjectSuccess } from "src/notifications";
import { AddCertificateMenu } from "./AddCertificateMenu";
import Table, { caName, useColumns } from "./Table";
import { CertificateTabs } from "./Tabs";

export default function TableWrapper() {
	const [sorting, setSorting] = useState([{ id: "expiresOn", desc: false }]);
	// only the ids, headers and sortability are read here; the cells render in Table
	const columns = useColumns();
	const { isFetching, isPending, isError, error, data } = useCertificates(CERTIFICATE_LIST_EXPAND);
	const { filters, setFilter, clear } = useListFilters();
	const warningDays = useWarningDays();

	const handleDownload = async (id) => {
		try {
			await downloadCertificate(id);
		} catch (err) {
			showApiError(err);
		}
	};

	const displayed = filterCertificates(data ?? [], filters, {
		searchText: SEARCH_TEXT.certificate,
		days: warningDays,
	});
	const isFiltered = activeFilterCount(filters, ["expiry"]) > 0 && Boolean(data?.length);

	const loaded = !(isPending || isError);
	// a search, a filter or a new sort starts on the first page
	const paging = usePaging({
		list: "certificates",
		total: displayed.length,
		signature: JSON.stringify([filters, sorting]),
	});

	return (
		<ListPage
			title={<T id="certificates-dns" />}
			section="certificates"
			help="Certificates"
			tabs={<CertificateTabs />}
			actions={
				<>
					<ImportExportButtons
						kind="certificates"
						permissionSection={CERTIFICATES}
						hasItems={Boolean(data?.length)}
					/>
					{data?.length ? <AddCertificateMenu size="sm" /> : null}
				</>
			}
			toolbar={
				loaded ? (
					<ListToolbar
						filters={filters}
						setFilter={setFilter}
						clear={clear}
						total={data?.length ?? 0}
						shown={displayed.length}
						kinds={["expiry"]}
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
					isFiltered={isFiltered}
					onClearFilters={clear}
					sorting={sorting}
					onSortingChange={setSorting}
					isFetching={isFetching}
					onRenew={showRenewCertificateModal}
					onReissue={showReissueCertificateModal}
					onChangeDnsCredential={showChangeDnsCredentialModal}
					onDownload={handleDownload}
					onEdit={(cert) =>
						cert.provider === "letsencrypt"
							? showEditCertificateDomainsModal(cert)
							: showCustomCertificateModal(cert)
					}
					onTest={(domains) => showReachabilityModal(domains)}
					onDelete={(id) => {
						const certificate = data?.find((item) => item.id === id);
						const domainNames = certificate?.domainNames.join(", ");
						showDeleteConfirmModal({
							title: <T id="object.delete" tData={{ object: "certificate" }} />,
							onConfirm: async () => {
								await deleteCertificate(id);
								showObjectSuccess("certificate", "deleted");
							},
							invalidations: [...certificateInvalidations, ["certificate", id]],
							children: <T id="object.delete.content" tData={{ object: "certificate" }} />,
							subject: domainNames || certificate?.niceName,
							details: certificate ? (
								<>
									{domainNames && certificate.niceName !== domainNames ? (
										<div>{certificate.niceName}</div>
									) : null}
									<div>
										<T id={certificateProviderTranslation(certificate.provider)} />
										{certificate.npmproDnsProvider ? ` – ${certificate.npmproDnsProvider}` : null}
									</div>
									{caName(certificate) ? (
										<div>
											<T id="settings.certificates.acme.ca" />: {caName(certificate)}
										</div>
									) : null}
									<div>
										<T
											id="expires.on"
											data={{
												date: formatDateTime(certificate.expiresOn),
											}}
										/>
									</div>
								</>
							) : null,
						});
					}}
				/>
			)}
		</ListPage>
	);
}
