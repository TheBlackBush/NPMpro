import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { setCertificateDnsCredential } from "src/api/backend";
import {
	ApiErrorContent,
	AppModal,
	Button,
	DnsCredentialSelect,
	ErrorAlert,
	FormSubmit,
	HookForm,
	useAppForm,
} from "src/components";
import { DirtyTracker, useUnsavedChangesGuard } from "src/hooks";
import { cn } from "src/lib/utils";
import { T } from "src/locale";
import { changeDnsCredentialValidate } from "src/modules/CertificateForms";
import EasyModal from "src/modules/easyModal";
import { certificateInvalidations } from "src/modules/HostTypes";
import { sectionAccent } from "src/modules/SectionAccents";
import { validations } from "src/modules/Validations";
import { showObjectSuccess } from "src/notifications";
import { sectionIcon } from "src/shell/useNavItems";

// DNS credentials has no menu link of its own: the certificates icon in the DNS credentials accent
const accent = sectionAccent("dnsCredentials");
const Icon = sectionIcon("certificates");

const showChangeDnsCredentialModal = (certificate) => {
	EasyModal.show(ChangeDnsCredentialModal, { certificate });
};

const validate = changeDnsCredentialValidate(validations);

const ChangeDnsCredentialModal = EasyModal.create(({ certificate, visible, remove }) => {
	const queryClient = useQueryClient();
	const { dirtyRef, close } = useUnsavedChangesGuard(remove);
	const [errorMsg, setErrorMsg] = useState(null);
	const methods = useAppForm({
		defaultValues: { npmproDnsCredentialId: certificate.npmproDnsCredentialId ?? null },
		validate,
	});
	const { isSubmitting } = methods.formState;

	const onSubmit = async (values) => {
		setErrorMsg(null);
		try {
			await setCertificateDnsCredential(certificate.id, values.npmproDnsCredentialId);
			await Promise.all([
				...certificateInvalidations.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
				queryClient.invalidateQueries({ queryKey: ["dns-credentials"] }),
			]);
			showObjectSuccess("certificate", "updated");
			remove();
		} catch (err) {
			setErrorMsg(<ApiErrorContent error={err} />);
		}
	};

	return (
		<AppModal size="sm" show={visible} onHide={isSubmitting ? undefined : close} backdrop="static">
			<HookForm methods={methods} onSubmit={onSubmit}>
				<DirtyTracker dirtyRef={dirtyRef} />
				<AppModal.Header closeButton={!isSubmitting}>
					<AppModal.Title className="flex items-center gap-2">
						{Icon ? <Icon className={cn("size-5 shrink-0", accent.text)} aria-hidden="true" /> : null}
						<T id="dns-credentials.change" />
					</AppModal.Title>
				</AppModal.Header>
				<AppModal.Body>
					<ErrorAlert onClose={() => setErrorMsg(null)}>{errorMsg}</ErrorAlert>
					<DnsCredentialSelect name="npmproDnsCredentialId" provider={certificate.npmproDnsProvider} />
				</AppModal.Body>
				<AppModal.Footer>
					<Button variant="ghost" onClick={close} disabled={isSubmitting}>
						<T id="cancel" />
					</Button>
					<FormSubmit edit={true} isLoading={isSubmitting} disabled={isSubmitting}>
						<T id="save" />
					</FormSubmit>
				</AppModal.Footer>
			</HookForm>
		</AppModal>
	);
});

export { showChangeDnsCredentialModal };
