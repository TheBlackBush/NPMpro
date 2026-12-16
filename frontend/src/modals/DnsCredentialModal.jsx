import { Activity } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useController, useFormContext, useWatch } from "react-hook-form";
import {
	ApiErrorContent,
	AppModal,
	Button,
	Combobox,
	DnsCredentialValuesFields,
	DnsDomainPickList,
	ErrorAlert,
	FormField,
	FormSubmit,
	HasPermission,
	HookForm,
	Loading,
	NoticeAlert,
	StatusBadge,
	TextField,
	useAppForm,
	useReadOnly,
} from "src/components";
import {
	DirtyTracker,
	useCanManage,
	useDnsCredential,
	useDnsDomains,
	useDnsProviders,
	useSetDnsCredential,
	useTestDnsCredentialValues,
	useUnsavedChangesGuard,
	useUser,
} from "src/hooks";
import { cn } from "src/lib/utils";
import { formatDateTime, intl, T } from "src/locale";
import { credentialFieldValues, dnsCredentialValidate } from "src/modules/CertificateForms";
import { testAvailability, testStateOf } from "src/modules/DnsCheck";
import { defaultGroup, keepFetched, toPayload, valuesBody, valuesSignature } from "src/modules/DnsCredentialForms";
import { dnsDomainNamesRule, takenNames } from "src/modules/DnsDomainForms";
import { isOffered, providerOptions, withStoredProvider } from "src/modules/DnsProviders";
import EasyModal from "src/modules/easyModal";
import { windowTitleId } from "src/modules/HostForms";
import { CERTIFICATES, MANAGE } from "src/modules/Permissions";
import { sectionAccent } from "src/modules/SectionAccents";
import { validations } from "src/modules/Validations";
import { showObjectSuccess } from "src/notifications";
import { sectionIcon } from "src/shell/useNavItems";

// DNS credentials has no menu link of its own: the certificates icon in the DNS credentials accent
const accent = sectionAccent("dnsCredentials");
const Icon = sectionIcon("certificates");

const showDnsCredentialModal = (id, options = {}) => {
	EasyModal.show(DnsCredentialModal, { id, ...options });
};

const DOMAIN_EXPAND = ["credential"];

const emptyCredential = {
	name: "",
	provider: "",
	useIni: false,
	fieldValues: {},
	ini: "",
	oneOfGroup: "",
	domains: [],
};

// the provider select: another provider starts with its own empty fields, and the old fields' messages go
function ProviderSelect({ providers, options, locked }) {
	const { setValue, clearErrors } = useFormContext();
	const { field, fieldState } = useController({ name: "provider" });
	const readOnly = useReadOnly();
	const usableForDdns = Boolean(providers.find((p) => p.id === field.value)?.ddns);
	return (
		<FormField
			id="dnsCredentialProvider"
			label={<T id="certificates.dns.provider" />}
			required
			hint={
				locked || usableForDdns ? (
					<>
						{locked ? <T id="dns-credentials.provider-locked" /> : null}
						{locked && usableForDdns ? " " : null}
						{usableForDdns ? <T id="dns-credentials.ddns-note" /> : null}
					</>
				) : undefined
			}
			error={fieldState.error?.message ?? null}
		>
			{(control) => (
				<Combobox
					{...control}
					ref={field.ref}
					name="provider"
					onBlur={field.onBlur}
					disabled={locked || readOnly}
					placeholder={intl.formatMessage({
						id: "certificates.dns.provider.placeholder",
					})}
					value={options?.some((o) => o.value === field.value) ? field.value : null}
					options={options ?? []}
					onChange={(value) => {
						const next = providers.find((p) => p.id === value);
						// not clearable: value is always a provider of the list
						field.onChange(value);
						setValue("fieldValues", credentialFieldValues(next, null), { shouldDirty: true });
						setValue("ini", "", { shouldDirty: true });
						setValue("useIni", !next?.fields, { shouldDirty: true });
						setValue("oneOfGroup", defaultGroup(next, null), { shouldDirty: true });
						clearErrors(["fieldValues", "ini"]);
					}}
				/>
			)}
		</FormField>
	);
}

// the values fields of the chosen provider, with the saved credential while it is its own provider
function CredentialValues({ providers, data }) {
	const providerId = useWatch({ name: "provider" });
	return (
		<DnsCredentialValuesFields
			provider={providers.find((p) => p.id === providerId)}
			credential={data.provider === providerId ? data : null}
		/>
	);
}

// the Test button: one read through the values in the window (nothing stored), the result as a line beside it;
// savedSignature: the signature of the saved credential's values, null for a new one
function TestCredential({ id, providers, savedSignature }) {
	const { getValues, trigger } = useFormContext();
	const values = useWatch();
	const { mutateAsync, isPending } = useTestDnsCredentialValues();
	// each outcome keeps the signature of the values it belongs to: another value, no longer shown
	const [result, setResult] = useState(null);
	const [failure, setFailure] = useState(null);
	const available = testAvailability({
		supported: providers.find((p) => p.id === values.provider)?.listsDomains === true,
	});
	const signature = valuesSignature(values);
	const shown = result?.signature === signature ? result : null;
	const failed = failure?.signature === signature ? failure.node : null;
	const state = testStateOf(shown?.answer);
	const running = useRef(false);

	// no provider chosen yet: nothing to test
	if (!values.provider) return null;

	const run = async () => {
		// the button keeps focus while a test runs, so a second click is refused here
		if (running.current) return;
		running.current = true;
		setFailure(null);
		try {
			// an empty required field shows on the form and nothing is sent
			if (!(await trigger(["provider", "fieldValues", "ini"]))) return;
			const sent = getValues();
			const sentSignature = valuesSignature(sent);
			try {
				const answer = await mutateAsync(
					valuesBody(
						sent,
						id,
						providers.find((p) => p.id === sent.provider),
						{ domains: true },
					),
				);
				setResult({ answer, signature: sentSignature, at: new Date().toISOString() });
			} catch (err) {
				// shown once, beside the button (as a failed Load domains is)
				setResult(null);
				setFailure({ signature: sentSignature, node: <ApiErrorContent error={err} /> });
			}
		} finally {
			running.current = false;
		}
	};

	return (
		<div className="mb-3">
			<div className="flex flex-wrap items-center gap-2">
				<Button
					variant="outline"
					size="sm"
					onClick={run}
					disabled={available.disabled}
					aria-busy={isPending}
					aria-describedby={available.reasonId ? "dnsCredentialTestNote" : undefined}
				>
					<Activity aria-hidden="true" />
					<T id="dns-credentials.test" />
				</Button>
				{available.reasonId ? (
					<span id="dnsCredentialTestNote" className="text-sm text-muted-foreground">
						<T id={available.reasonId} />
					</span>
				) : null}
			</div>
			{/* the result and its detail are announced together, where they appear */}
			<div
				role="status"
				aria-live="polite"
				className="mt-2 empty:mt-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm"
			>
				{state ? (
					<>
						<StatusBadge tone={state.tone} className="whitespace-normal text-start">
							<T id={state.messageId} data={state.values} />
						</StatusBadge>
						<span className="text-muted-foreground">
							<T
								id={
									shown.signature === savedSignature
										? "dns-credentials.test.tested"
										: "dns-credentials.test.tested-unsaved"
								}
								data={{ time: formatDateTime(shown.at) }}
							/>
						</span>
						{state.detail ? (
							<span className="wrap-anywhere basis-full text-muted-foreground">{state.detail}</span>
						) : null}
					</>
				) : null}
				{failed ? <span className="text-destructive">{failed}</span> : null}
			</div>
		</div>
	);
}

const DnsCredentialModal = EasyModal.create(
	({ id, provider: presetProvider, onSaved, openDomains = false, visible, remove }) => {
		const { dirtyRef, close } = useUnsavedChangesGuard(remove);
		// a user who may only view the section gets a View window
		const readOnly = !useCanManage(CERTIFICATES);
		const { data, isPending, error } = useDnsCredential(id);
		const { data: listed, isPending: providersPending } = useDnsProviders();
		const providers = useMemo(() => withStoredProvider(listed, data?.provider), [listed, data?.provider]);
		const { mutateAsync: setDnsCredential } = useSetDnsCredential();
		const { data: me } = useUser("me");
		// fresh on every open: the duplicate marks must not name a domain that went with a deleted credential
		const { data: allDomains } = useDnsDomains(DOMAIN_EXPAND, { refetchOnMount: "always" });
		const [errorMsg, setErrorMsg] = useState(null);
		// the names picked from the provider's list: the save sends them as fetched
		const fetchedRef = useRef(new Set());

		const isNew = id === "new";
		// deprecated and removed providers are not offered for new credentials, only kept for the one that uses them
		const options = providerOptions(providers, data?.provider);

		const initialValuesFor = (credential) => {
			const preset = presetProvider && isOffered(providers, presetProvider) ? presetProvider : "";
			const providerId = credential.provider || preset;
			const provider = providers?.find((p) => p.id === providerId);
			return {
				name: credential.name ?? "",
				provider: providerId,
				useIni: !provider?.fields || Boolean(credential.iniSet),
				fieldValues: credentialFieldValues(provider, credential),
				ini: "",
				oneOfGroup: defaultGroup(provider, credential),
				domains: credential.domains ?? [],
			};
		};

		const ready = data && providers;
		const methods = useAppForm({
			defaultValues: emptyCredential,
			values: ready ? initialValuesFor(data) : undefined,
			validate: (values) => {
				const errors = dnsCredentialValidate(validations, { providers: providers ?? [], credential: data })(
					values,
				);
				const taken = takenNames(values.domains, {
					credentialId: isNew ? null : id,
					ownerUserId: isNew ? me?.id : data?.ownerUserId,
					domains: allDomains,
				});
				const domains = dnsDomainNamesRule(validations, taken, data?.domains)(values.domains);
				return domains ? { ...errors, domains } : errors;
			},
		});
		const { isSubmitting } = methods.formState;

		const onSubmit = async (values) => {
			setErrorMsg(null);
			const provider = providers?.find((p) => p.id === values.provider);
			try {
				const row = await setDnsCredential(
					toPayload(values, id, provider, keepFetched(fetchedRef.current, values.domains)),
				);
				onSaved?.(row);
				showObjectSuccess("dns-credential", "saved");
				remove();
			} catch (err) {
				setErrorMsg(<ApiErrorContent error={err} />);
			}
		};

		const locked = !isNew && (data?.certificates?.length ?? 0) > 0;

		return (
			<AppModal show={visible} onHide={isSubmitting ? undefined : close} backdrop="static">
				{error && <ErrorAlert error={error} className="m-3" />}
				{(isPending || providersPending) && <Loading noLogo />}
				{ready && (
					<HookForm readOnly={readOnly} methods={methods} onSubmit={onSubmit}>
						<DirtyTracker dirtyRef={dirtyRef} />
						<AppModal.Header closeButton={!isSubmitting}>
							<AppModal.Title className="flex items-center gap-2">
								{Icon ? (
									<Icon className={cn("size-5 shrink-0", accent.text)} aria-hidden="true" />
								) : null}
								<T
									id={windowTitleId({ editing: !isNew, readOnly })}
									tData={{ object: "dns-credential" }}
								/>
							</AppModal.Title>
						</AppModal.Header>
						<AppModal.Body>
							<ErrorAlert onClose={() => setErrorMsg(null)}>{errorMsg}</ErrorAlert>
							{data.decryptError ? (
								<NoticeAlert>
									<T id="dns-credentials.decrypt-error" />
								</NoticeAlert>
							) : null}
							{/* a View window: the fields sit in a disabled fieldset */}
							<fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
								<TextField
									name="name"
									id="dnsCredentialName"
									label={<T id="dns-credentials.name" />}
									autoComplete="off"
									required
								/>
								<ProviderSelect providers={providers} options={options} locked={locked} />
								<CredentialValues providers={providers} data={data} />
								{readOnly ? null : (
									<TestCredential
										id={id}
										providers={providers}
										savedSignature={isNew ? null : valuesSignature(initialValuesFor(data))}
									/>
								)}
								<DnsDomainPickList
									providers={providers}
									id={id}
									isNew={isNew}
									ownerUserId={isNew ? me?.id : data.ownerUserId}
									fetchedRef={fetchedRef}
									autoLoad={openDomains && !isNew && !data.decryptError}
									focusOnOpen={openDomains && !isNew}
								/>
							</fieldset>
						</AppModal.Body>
						<AppModal.Footer>
							<Button variant="ghost" onClick={close} disabled={isSubmitting}>
								<T id={readOnly ? "action.close" : "cancel"} />
							</Button>
							<HasPermission section={CERTIFICATES} permission={MANAGE} hideError>
								<FormSubmit edit={!isNew} isLoading={isSubmitting} disabled={isSubmitting}>
									<T id="save" />
								</FormSubmit>
							</HasPermission>
						</AppModal.Footer>
					</HookForm>
				)}
			</AppModal>
		);
	},
);

export { showDnsCredentialModal };
