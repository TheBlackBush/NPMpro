import { Check, CircleCheck, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useController, useWatch } from "react-hook-form";
import {
	Button,
	ErrorAlert,
	FormField,
	PasswordField,
	SettingLineNote,
	SwitchField,
	TextField,
	useRecheckDependent,
} from "src/components";
import { TapTooltip } from "src/components/TapTooltip";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "src/components/ui/input-group";
import { useTestOidcSettings } from "src/hooks";
import { intl, T } from "src/locale";
import { AUTHENTICATION_RECHECKS } from "src/modules/AuthenticationForms";
import { oidcCallbackUrl } from "src/modules/OidcStatus";
import { SettingsCard } from "../SettingsCard";
import { ShadowedNote } from "../ShadowedNote";
import { StatusAlert } from "../StatusAlert";
import { LockedBadge } from "./LockedBadge";

const CONNECTION_KEYS = ["issuerUrl", "clientId", "clientSecret", "redirectDomain"];
const WATCHED = ["issuerUrl", "clientId", "clientSecret"];
// the saved values this card holds (the sign-in rules card holds the others)
const PROVIDER_KEYS = ["enabled", "issuerUrl", "clientId", "clientSecret", "redirectDomain", "scopes"];

/**
 * A text setting of the provider on the form layer's TextField: the lock badge in its label, disabled while locked
 */
function ProviderText({ name, label, hint, locked, env, line = "inline", type = "text", placeholder, onChange }) {
	return (
		<TextField
			name={name}
			id={`oidc-${name}`}
			label={label}
			badges={locked ? <LockedBadge env={env} /> : null}
			hint={hint}
			line={line}
			registerOptions={onChange ? { onChange } : undefined}
			type={type}
			autoComplete="off"
			placeholder={placeholder}
			disabled={locked}
		/>
	);
}

/**
 * The checks of the messages that follow a changed field (AUTHENTICATION_RECHECKS): the secret again after the issuer
 * or the client moved, "Disable password login" after the connection changed
 *
 * @returns {Function} (name) => () => void, for a field's onChange
 */
function useRecheckAfter() {
	const rechecks = {
		clientSecret: useRecheckDependent("clientSecret"),
		disablePassword: useRecheckDependent("disablePassword"),
	};
	return (name) => () => {
		for (const field of AUTHENTICATION_RECHECKS[name]) rechecks[field]();
	};
}

function ProviderFields({ data, isLocked }) {
	const { field: enabledField } = useController({ name: "enabled" });
	const watched = useWatch({ name: WATCHED });
	const values = Object.fromEntries(WATCHED.map((name, index) => [name, watched[index]]));
	const redirectDomain = useWatch({ name: "redirectDomain" });
	const recheckAfter = useRecheckAfter();
	const { mutate: testConnection, isPending: isTesting, reset } = useTestOidcSettings();
	const [result, setResult] = useState(null);

	const [copied, setCopied] = useState(false);
	const copyTimer = useRef(null);
	useEffect(() => () => clearTimeout(copyTimer.current), []);

	// A stale result must not outlive the values it was produced for
	// biome-ignore lint/correctness/useExhaustiveDependencies: the values are the trigger, not read in the effect
	useEffect(() => {
		setResult(null);
	}, [values.issuerUrl, values.clientId, values.clientSecret]);

	// follows the Redirect domain while typing, before it is saved
	const callbackUrl = oidcCallbackUrl(redirectDomain, data.callbackUrl ?? "");
	const callbackEmpty = intl.formatMessage({ id: "settings.authentication.callback-url.empty" });
	const onCopy = async () => {
		try {
			await navigator.clipboard.writeText(callbackUrl);
		} catch {
			return;
		}
		setCopied(true);
		clearTimeout(copyTimer.current);
		copyTimer.current = setTimeout(() => setCopied(false), 2000);
	};

	const onTest = () => {
		setResult(null);
		reset();
		const payload = { issuerUrl: values.issuerUrl, clientId: values.clientId };
		if (values.clientSecret) payload.clientSecret = values.clientSecret;
		testConnection(payload, {
			onSuccess: (res) => setResult(res),
			onError: (err) => setResult({ ok: false, error: err }),
		});
	};

	// the variable that sets a locked field (locked_by, camelized by base.js), shown in its badge
	const envOf = (key) => data.lockedBy?.[key];
	const secretLocked = isLocked("clientSecret");
	// With every connection value from env vars OIDC is active whatever the stored switch says
	const envOnly = CONNECTION_KEYS.every((key) => isLocked(key));
	const enabledLocked = envOnly || isLocked("enabled");
	// the saved secret is only sent to the issuer and client it was entered for (the API refuses the save otherwise)
	const connectionChanged =
		(!isLocked("issuerUrl") && (values.issuerUrl ?? "") !== (data.issuerUrl ?? "")) ||
		(!isLocked("clientId") && (values.clientId ?? "") !== (data.clientId ?? ""));
	const secretKey = () => {
		if (secretLocked) return "settings.authentication.locked";
		if (data.clientSecretSet && !data.secretError && connectionChanged)
			return "settings.authentication.client-secret.reenter";
		if (data.clientSecretSet && !data.secretError) return "settings.authentication.client-secret.saved";
		return "settings.authentication.client-secret.empty";
	};
	const secretPlaceholder = data.secretError && !secretLocked ? "" : intl.formatMessage({ id: secretKey() });

	return (
		<SettingsCard
			title={<T id="settings.authentication.provider" />}
			info={<T id="settings.authentication.provider.description" />}
			lines
			actions={
				<Button
					outline
					color="secondary"
					isLoading={isTesting}
					disabled={isTesting || !(values.issuerUrl && values.clientId)}
					onClick={onTest}
				>
					<T id="settings.authentication.test" />
				</Button>
			}
		>
			<ShadowedNote settings={data} keys={PROVIDER_KEYS} />
			{/* the result of Test connection, first under the title bar (always mounted, so it is announced) */}
			<SettingLineNote role="status" className="space-y-2 empty:hidden">
				{result?.ok ? (
					<StatusAlert
						variant="success"
						icon={CircleCheck}
						id="settings.authentication.test.ok"
						data={{ issuer: result.issuer }}
						live={false}
					/>
				) : null}
				{result && !result.ok ? <ErrorAlert error={result.error}>{result.message}</ErrorAlert> : null}
			</SettingLineNote>
			<SwitchField
				line
				id="oidc-enabled"
				label={<T id="settings.authentication.enabled" />}
				hint={<T id="settings.authentication.enabled.hint" />}
				badges={enabledLocked ? <LockedBadge env={envOf("enabled")} /> : null}
				name={enabledField.name}
				ref={enabledField.ref}
				onBlur={enabledField.onBlur}
				disabled={enabledLocked}
				checked={envOnly || Boolean(enabledField.value)}
				onChange={(e) => {
					enabledField.onChange(e.target.checked);
					recheckAfter("enabled")();
				}}
			/>
			<ProviderText
				name="issuerUrl"
				line="block"
				type="url"
				label={<T id="settings.authentication.issuer-url" />}
				hint={<T id="settings.authentication.issuer-url.hint" />}
				locked={isLocked("issuerUrl")}
				env={envOf("issuerUrl")}
				placeholder="https://"
				onChange={recheckAfter("issuerUrl")}
			/>
			<ProviderText
				name="clientId"
				line="block"
				label={<T id="settings.authentication.client-id" />}
				hint={<T id="settings.authentication.client-id.hint" />}
				locked={isLocked("clientId")}
				env={envOf("clientId")}
				onChange={recheckAfter("clientId")}
			/>
			{/* a locked secret stays empty: the environment's secret is never shown */}
			<PasswordField
				name="clientSecret"
				id="oidc-clientSecret"
				label={<T id="settings.authentication.client-secret" />}
				hint={<T id="settings.authentication.client-secret.hint" />}
				badges={secretLocked ? <LockedBadge env={envOf("clientSecret")} /> : null}
				autoComplete="new-password"
				line="block"
				disabled={secretLocked}
				placeholder={secretPlaceholder}
				registerOptions={{ onChange: recheckAfter("clientSecret") }}
			/>
			<ProviderText
				name="redirectDomain"
				label={<T id="settings.authentication.redirect-domain" />}
				hint={<T id="settings.authentication.redirect-domain.hint" />}
				locked={isLocked("redirectDomain")}
				env={envOf("redirectDomain")}
				placeholder="npm.example.com"
				onChange={recheckAfter("redirectDomain")}
			/>
			<FormField
				id="oidc-callbackUrl"
				line="block"
				label={<T id="settings.authentication.callback-url" />}
				hint={<T id="settings.authentication.callback-url.hint" />}
			>
				{(control) => (
					<InputGroup>
						<InputGroupInput
							{...control}
							type="text"
							readOnly
							value={callbackUrl}
							placeholder={callbackEmpty}
						/>
						<InputGroupAddon align="inline-end">
							<TapTooltip
								content={
									callbackUrl
										? intl.formatMessage({ id: "settings.authentication.callback-url.copy" })
										: callbackEmpty
								}
								tap={false}
							>
								<InputGroupButton
									size="icon-xs"
									aria-label={intl.formatMessage({ id: "settings.authentication.callback-url.copy" })}
									disabled={!callbackUrl}
									onClick={onCopy}
								>
									{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
								</InputGroupButton>
							</TapTooltip>
						</InputGroupAddon>
					</InputGroup>
				)}
			</FormField>
			<div className="sr-only" aria-live="polite">
				{copied ? <T id="settings.authentication.callback-url.copied" /> : null}
			</div>
			<ProviderText
				name="scopes"
				label={<T id="settings.authentication.scopes" />}
				hint={<T id="settings.authentication.scopes.hint" />}
				locked={isLocked("scopes")}
				env={envOf("scopes")}
			/>
		</SettingsCard>
	);
}

export { ProviderFields };
