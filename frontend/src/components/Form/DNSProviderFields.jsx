import { useEffect, useRef, useState } from "react";
import { useController, useFormContext, useWatch } from "react-hook-form";
import { Combobox } from "src/components/Combobox";
import { FieldDescription } from "src/components/ui/field";
import { Input } from "src/components/ui/input";
import { useDnsCredentials, useDnsProviders, useDomainSuggestions, useUser } from "src/hooks";
import { intl, T } from "src/locale";
import { MAX_PROPAGATION_SECONDS } from "src/modules/CertificateForms";
import { challengeSuggestion, suggestionStep } from "src/modules/DnsChallengeSuggestion";
import { providerOptions, withStoredProvider } from "src/modules/DnsProviders";
import { NoticeAlert } from "../NoticeAlert";
import { DnsChallengeNote } from "./DnsChallengeNote";
import { DnsCredentialSelect } from "./DnsCredentialSelect";
import { FormField } from "./FormField";
import { FormSection } from "./FormSection";
import { useRecheckDependent } from "./HookForm";

// the id of the credential hint, which sits below the challenge note (outside the credential field)
const SAVED_NOTE_ID = "dnsCredential-saved-note";

// the provider; another provider's credential does not fit, so a change empties it (its message shows again once
// it may). className: of the field, "mb-0" while it is the last one in the box
function ProviderSelect({ providerId, className, onUserChange }) {
	const { setValue } = useFormContext();
	const { field, fieldState } = useController({ name: "npmproDnsProvider" });
	const recheckCredential = useRecheckDependent("npmproDnsCredentialId");
	const error = fieldState.error?.message ?? null;
	const { data: dnsProviders, isPending } = useDnsProviders();
	// deprecated and removed providers are not offered for new certificates, only kept when already selected
	const options = providerOptions(withStoredProvider(dnsProviders, providerId), providerId);
	return (
		<FormField
			id="dnsProvider"
			label={<T id="certificates.dns.provider" />}
			required
			error={error}
			className={className}
		>
			{(control) => (
				<Combobox
					{...control}
					ref={field.ref}
					name="npmproDnsProvider"
					placeholder={intl.formatMessage({
						id: "certificates.dns.provider.placeholder",
					})}
					loading={isPending}
					value={field.value ?? null}
					onBlur={field.onBlur}
					onChange={(value) => {
						onUserChange();
						field.onChange(value);
						setValue("npmproDnsCredentialId", null, { shouldDirty: true });
						recheckCredential();
					}}
					options={options}
				/>
			)}
		</FormField>
	);
}

// the seconds to wait for the DNS records; 0 means the default of the DNS plugin, shown as an empty field
function PropagationInput() {
	const { field, fieldState } = useController({ name: "npmproPropagationSeconds" });
	const error = fieldState.error?.message ?? null;
	return (
		<FormField
			id="propagationSeconds"
			label={<T id="certificates.dns.propagation-seconds" />}
			hint={<T id="certificates.dns.propagation-seconds-note" />}
			error={error}
			className="mb-0"
		>
			{(control) => (
				<Input
					{...control}
					ref={field.ref}
					type="number"
					min={0}
					max={MAX_PROPAGATION_SECONDS}
					placeholder={intl.formatMessage({
						id: "certificates.dns.propagation-seconds-default",
					})}
					name="npmproPropagationSeconds"
					onBlur={field.onBlur}
					value={field.value || ""}
					onChange={(e) => field.onChange(e.target.value === "" ? 0 : Number(e.target.value))}
				/>
			)}
		</FormField>
	);
}

/**
 * The DNS challenge fields of the form around it, in a fieldset box named "DNS challenge": the notice, the
 * provider and, with a provider, the credential and the propagation time. The form's resolver checks them
 * (CertificateForms.js dnsChallengeRules). The same box in the host windows' TLS tab and the DNS certificate window.
 *
 * @param {Object}  [props]
 * @param {string}  [props.className]  of the box, instead of form-fieldset's own bottom margin (the TLS tab passes
 *                                     "mb-0" because its request section has the margin below)
 */
export function DNSProviderFields({ className }) {
	const { setValue, formState } = useFormContext();
	const providerId = useWatch({ name: "npmproDnsProvider" });
	const credentialId = useWatch({ name: "npmproDnsCredentialId" });
	const domainNames = useWatch({ name: "domainNames" });
	const { data: user } = useUser("me");
	const { data: credentials } = useDnsCredentials();
	const { data: suggested } = useDomainSuggestions();
	const { data: providers } = useDnsProviders();
	// the user chose the provider or the credential, or the form holds a saved credential: a suggestion never
	// replaces it
	const [handPicked, setHandPicked] = useState(() => Boolean(credentialId));
	const picked = () => setHandPicked(true);
	const credentialBox = useRef(null);
	const { preselect, note } = challengeSuggestion({
		names: domainNames,
		zones: suggested?.zones,
		providers,
		credentials,
		userId: user?.id,
		credentialId,
		handPicked,
	});
	// what the suggestion put into the fields, to clear it again when the names stop matching
	const applied = useRef(null);
	const submitted = formState.isSubmitted;
	useEffect(() => {
		const step = suggestionStep({ preselect, providerId, credentialId, applied: applied.current, handPicked });
		applied.current = step.applied;
		const options = { shouldDirty: true, shouldValidate: submitted };
		if (step.set) {
			setValue("npmproDnsProvider", step.set.provider, options);
			setValue("npmproDnsCredentialId", step.set.credentialId, options);
		} else if (step.clear) {
			setValue("npmproDnsProvider", null, options);
			setValue("npmproDnsCredentialId", null, options);
		}
	}, [handPicked, preselect, providerId, credentialId, submitted, setValue]);
	const chooseAnother = () => {
		setHandPicked(true);
		setValue("npmproDnsCredentialId", null, { shouldDirty: true, shouldValidate: submitted });
		credentialBox.current?.querySelector("#dnsCredential")?.focus();
	};
	return (
		<FormSection boxed className={className} legend={<T id="certificates.dns.section" />}>
			<NoticeAlert className="mb-3">
				<T id="certificates.dns.warning" />
			</NoticeAlert>
			<ProviderSelect providerId={providerId} className={providerId ? undefined : "mb-0"} onUserChange={picked} />
			{providerId ? (
				<div ref={credentialBox}>
					<DnsCredentialSelect
						name="npmproDnsCredentialId"
						provider={providerId}
						describedBy={SAVED_NOTE_ID}
						onUserChange={picked}
					/>
				</div>
			) : null}
			{/* one live region, always mounted in this place (under the credential, or the provider without one), so
			    a note that arrives or changes is announced; the note inside is not a region of its own. It comes
			    before the credential's hint, so "Use another" stays in view on a phone */}
			<div role="status" aria-live="polite">
				{note ? (
					<DnsChallengeNote
						note={note}
						onUseAnother={chooseAnother}
						className={providerId ? "mb-3" : "mt-3"}
					/>
				) : null}
			</div>
			{providerId ? (
				<FieldDescription id={SAVED_NOTE_ID} className="-mt-1 mb-3">
					<T id="certificates.dns.credentials-saved-note" />
				</FieldDescription>
			) : null}
			{providerId ? <PropagationInput /> : null}
		</FormSection>
	);
}
