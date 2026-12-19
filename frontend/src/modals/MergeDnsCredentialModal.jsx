import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useController } from "react-hook-form";
import { mergeDnsCredential } from "src/api/backend";
import {
	ApiErrorContent,
	AppModal,
	Button,
	Combobox,
	ErrorAlert,
	FormField,
	FormSubmit,
	HookForm,
	NoticeAlert,
	useAppForm,
} from "src/components";
import { DDNS_KEYS, DirtyTracker, DOMAIN_KEYS, useUnsavedChangesGuard } from "src/hooks";
import { cn } from "src/lib/utils";
import { intl, T } from "src/locale";
import { mergeSummary, sameKeyGroup } from "src/modules/DnsCredentialMerge";
import EasyModal from "src/modules/easyModal";
import { fieldsValidate } from "src/modules/HookForm";
import { certificateInvalidations } from "src/modules/HostTypes";
import { sectionAccent } from "src/modules/SectionAccents";
import { validations } from "src/modules/Validations";
import { showSuccess } from "src/notifications";
import { sectionIcon } from "src/shell/useNavItems";

// DNS credentials has no menu link of its own: the certificates icon in the DNS credentials accent
const accent = sectionAccent("dnsCredentials");
const Icon = sectionIcon("certificates");

// the window needs the credential and the credentials it may be merged into (mergeTargets of the list)
const showMergeDnsCredentialModal = (credential, targets) => {
	EasyModal.show(MergeDnsCredentialModal, { credential, targets });
};

const validate = fieldsValidate({ into: validations.validateRequired() });

const name = (c) => c.name || `#${c.id}`;

function TargetField({ targets }) {
	const { field, fieldState } = useController({ name: "into" });
	return (
		<FormField
			id="mergeInto"
			label={<T id="dns-credentials.merge.into" />}
			required
			error={fieldState.error?.message ?? null}
		>
			{(control) => (
				<Combobox
					{...control}
					ref={field.ref}
					name="into"
					onBlur={field.onBlur}
					placeholder={intl.formatMessage({ id: "dns-credentials.merge.into" })}
					options={targets.map((c) => ({ value: c.id, label: name(c) }))}
					value={field.value ?? null}
					onChange={(value) => field.onChange(value ?? null)}
				/>
			)}
		</FormField>
	);
}

const MergeDnsCredentialModal = EasyModal.create(({ credential, targets, visible, remove }) => {
	const queryClient = useQueryClient();
	const { dirtyRef, close } = useUnsavedChangesGuard(remove);
	const [errorMsg, setErrorMsg] = useState(null);
	const methods = useAppForm({ defaultValues: { into: null }, validate });
	const { isSubmitting } = methods.formState;
	const into = methods.watch("into");
	const target = targets.find((c) => c.id === into);

	const onSubmit = async (values) => {
		setErrorMsg(null);
		try {
			const answer = await mergeDnsCredential(credential.id, values.into);
			await Promise.all(
				[...certificateInvalidations, ["certificate"], ...DOMAIN_KEYS, ...DDNS_KEYS].map((queryKey) =>
					queryClient.invalidateQueries({ queryKey }),
				),
			);
			const dropped = answer?.merged?.domainsDropped ?? 0;
			showSuccess(
				dropped > 0
					? intl.formatMessage(
							{ id: "dns-credentials.merged-dropped" },
							{ target: name(target ?? answer), count: dropped },
						)
					: intl.formatMessage({ id: "dns-credentials.merged" }),
			);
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
						<T id="dns-credentials.merge.title" />
					</AppModal.Title>
				</AppModal.Header>
				<AppModal.Body>
					<ErrorAlert onClose={() => setErrorMsg(null)}>{errorMsg}</ErrorAlert>
					<TargetField targets={targets} />
					{target ? (
						<div className="flex flex-col gap-3 text-sm">
							<p className="m-0 wrap-anywhere">
								<T
									id="dns-credentials.merge.summary"
									data={{
										...mergeSummary(credential, target),
										target: name(target),
										source: name(credential),
									}}
								/>
							</p>
							{sameKeyGroup(credential, target) ? null : (
								<NoticeAlert>
									<T
										id="dns-credentials.merge.values-differ"
										data={{ target: name(target), source: name(credential) }}
									/>
								</NoticeAlert>
							)}
						</div>
					) : null}
				</AppModal.Body>
				<AppModal.Footer>
					<Button variant="ghost" onClick={close} disabled={isSubmitting}>
						<T id="cancel" />
					</Button>
					<FormSubmit edit={true} isLoading={isSubmitting} disabled={isSubmitting}>
						<T id="action.merge" />
					</FormSubmit>
				</AppModal.Footer>
			</HookForm>
		</AppModal>
	);
});

export { showMergeDnsCredentialModal };
