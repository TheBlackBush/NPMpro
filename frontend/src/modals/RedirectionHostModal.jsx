import { useFormContext, useWatch } from "react-hook-form";
import {
	DirectoryField,
	DomainNamesField,
	FormSection,
	HostDnsSummary,
	HostDnsTab,
	ModalTabs,
	NginxConfigField,
	RateLimitFields,
	ReadOnlyFields,
	SelectField,
	SSLCertificateField,
	SSLOptionsFields,
	SwitchField,
	SwitchList,
	TabPane,
	TagsField,
	TextField,
} from "src/components";
import { useRedirectionHost, useSetRedirectionHost } from "src/hooks";
import { intl, T } from "src/locale";
import {
	domainNamesOptions,
	REDIRECTION_HOST_TABS,
	redirectionHostDefaults,
	redirectionHostPayload,
	redirectionHostValidate,
} from "src/modules/HostForms";
import { REDIRECTION_HOSTS } from "src/modules/Permissions";
import { validations } from "src/modules/Validations";
import { createHostEditorModal } from "./HostEditorModal";

// the redirect status codes, in the select's order
const REDIRECTION_HTTP_CODES = [301, 302, 303, 307, 308];

function RedirectionHostFields({ isAdmin, hostId }) {
	const { register } = useFormContext();
	const [certificateId, npmproDnsChallenge, advancedConfig, rateLimitEnabled] = useWatch({
		name: ["certificateId", "npmproDnsChallenge", "advancedConfig", "npmproRateLimitEnabled"],
	});
	return (
		<ModalTabs
			tabs={REDIRECTION_HOST_TABS}
			markers={{ advanced: advancedConfig?.trim() || rateLimitEnabled ? "*" : null }}
		>
			<TabPane id="details" selfReadOnly>
				<ReadOnlyFields>
					<DomainNamesField {...domainNamesOptions({ certificateId, npmproDnsChallenge })} />
				</ReadOnlyFields>
				<div className="mb-3">
					<HostDnsSummary type="redirection" hostId={hostId} />
				</div>
				<ReadOnlyFields>
					<TextField
						name="npmproDescription"
						label={<T id="host.description" />}
						type="text"
						maxLength={255}
						placeholder={intl.formatMessage({ id: "host.description.placeholder" })}
					/>
					<div className="mb-3 grid items-start gap-3 sm:grid-cols-2">
						<SelectField className="mb-0" name="forwardScheme" label={<T id="host.forward-scheme" />}>
							<option value="$scheme">{intl.formatMessage({ id: "redirection.scheme.keep" })}</option>
							<option value="http">http</option>
							<option value="https">https</option>
						</SelectField>
						<TextField
							className="mb-0"
							name="forwardDomainName"
							label={<T id="redirection-host.forward-domain" />}
							required
							type="text"
							placeholder="example.com"
						/>
					</div>
					<SelectField
						name="forwardHttpCode"
						label={<T id="redirection-host.forward-http-code" />}
						registerOptions={{ valueAsNumber: true }}
					>
						{REDIRECTION_HTTP_CODES.map((code) => (
							<option key={code} value={code}>
								{intl.formatMessage({ id: `redirection-hosts.http-code.${code}` })}
							</option>
						))}
					</SelectField>
					<div className="mb-3 grid items-start gap-3 sm:grid-cols-2">
						<DirectoryField className="mb-0" labelId="redirection-host.directory" />
						<TagsField className="mb-0" />
					</div>
					<FormSection heading legend={<T id="options" />} className="mb-0">
						<SwitchList>
							<SwitchField
								id="preservePath"
								label={<T id="host.flags.preserve-path" />}
								{...register("preservePath")}
							/>
						</SwitchList>
					</FormSection>
				</ReadOnlyFields>
			</TabPane>
			<TabPane id="dns" selfReadOnly>
				<HostDnsTab type="redirection" hostId={hostId} />
			</TabPane>
			<TabPane id="tls">
				<SSLCertificateField label="ssl-certificate" allowNew />

				<SSLOptionsFields />
			</TabPane>
			{/* the config fields are read-only in a View window themselves, so they can still be focused and scrolled */}
			<TabPane id="advanced" selfReadOnly>
				<ReadOnlyFields>
					<RateLimitFields isAdmin={isAdmin} />
				</ReadOnlyFields>
				<NginxConfigField label="nginx-config.server.label" hint="nginx-config.server.hint" />
			</TabPane>
		</ModalTabs>
	);
}

const showRedirectionHostModal = createHostEditorModal({
	object: "redirection-host",
	dnsType: "redirection",
	section: REDIRECTION_HOSTS,
	useHost: useRedirectionHost,
	useSave: useSetRedirectionHost,
	defaults: redirectionHostDefaults,
	validate: redirectionHostValidate(validations),
	payload: redirectionHostPayload,
	Fields: RedirectionHostFields,
});

export { showRedirectionHostModal };
