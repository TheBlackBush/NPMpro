import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { renewCertificate } from "src/api/backend";
import { ApiErrorContent, AppModal, Button, ErrorAlert, Loading, RequestProgress } from "src/components";
import { useCertificate } from "src/hooks";
import { cn } from "src/lib/utils";
import { T } from "src/locale";
import EasyModal from "src/modules/easyModal";
import { certificateInvalidations } from "src/modules/HostTypes";
import { sectionAccent } from "src/modules/SectionAccents";
import { showObjectSuccess } from "src/notifications";
import { sectionIcon } from "src/shell/useNavItems";

const showRenewCertificateModal = (id) => {
	EasyModal.show(RenewCertificateModal, { id });
};

const accent = sectionAccent("certificates");
const Icon = sectionIcon("certificates");

const RenewCertificateModal = EasyModal.create(({ id, visible, remove }) => {
	const queryClient = useQueryClient();
	const { data, isPending, error } = useCertificate(id);
	const [errorMsg, setErrorMsg] = useState(null);
	const [isFresh, setIsFresh] = useState(true);
	const [isSubmitting, setIsSubmitting] = useState(false);

	useEffect(() => {
		if (!data || !isFresh) return;
		setIsFresh(false);
		setIsSubmitting(true);

		void (async () => {
			try {
				await renewCertificate(id);
				showObjectSuccess("certificate", "renewed");
				await Promise.all(
					certificateInvalidations.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
				);
				remove();
			} catch (err) {
				setErrorMsg(<ApiErrorContent error={err} />);
			} finally {
				setIsSubmitting(false);
			}
		})();
	}, [id, data, isFresh, remove, queryClient]);

	return (
		<AppModal size="sm" show={visible} onHide={isSubmitting ? undefined : remove}>
			<AppModal.Header closeButton={!isSubmitting}>
				<AppModal.Title className="flex items-center gap-2">
					{Icon ? <Icon className={cn("size-5 shrink-0", accent.text)} aria-hidden="true" /> : null}
					<T id="certificate.renew" />
				</AppModal.Title>
			</AppModal.Header>
			<AppModal.Body>
				<ErrorAlert>{errorMsg}</ErrorAlert>
				{isPending && <Loading noLogo />}
				{error && <ErrorAlert error={error} className="m-3" />}
				<RequestProgress running={isSubmitting} />
			</AppModal.Body>
			<AppModal.Footer>
				<Button variant="ghost" onClick={remove} disabled={isSubmitting}>
					<T id="action.close" />
				</Button>
			</AppModal.Footer>
		</AppModal>
	);
});

export { showRenewCertificateModal };
