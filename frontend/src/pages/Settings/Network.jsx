import { Info } from "lucide-react";
import { SettingLineNote } from "src/components";
import { T } from "src/locale";
import { trustedIpLines } from "src/modules/RuntimeSettings";
import { networkValidate } from "src/modules/SettingsForms";
import { validations } from "src/modules/Validations";
import { RuntimeSwitch, RuntimeText } from "./Runtime/fields";
import { Part, RuntimeSection, useRuntimeSection } from "./Runtime/RuntimeSection";

const toForm = (data) => ({
	trustedIps: (data.trustedIps ?? []).join("\n"),
	trustCloudflare: Boolean(data.trustCloudflare),
	redirectHttp: Boolean(data.redirectHttp),
});

const toApi = (values) => ({ ...values, trustedIps: trustedIpLines(values.trustedIps) });

const validate = networkValidate(validations);

// DISABLE_HTTP: the switch is kept and can be changed, the note says why it does nothing
function HttpDisabledNote() {
	if (!useRuntimeSection().data.httpDisabled) return null;
	return (
		<SettingLineNote icon={Info} data-http-disabled-note="">
			<T id="settings.network.redirect-http.disabled" />
		</SettingLineNote>
	);
}

export default function Network() {
	return (
		<RuntimeSection
			group="network"
			titleId="settings.network"
			leadId="settings.network.intro"
			toForm={toForm}
			toApi={toApi}
			validate={validate}
		>
			<Part
				titleId="settings.network.client-ip"
				infoId="settings.network.client-ip.description"
				keys={["trustedIps", "trustCloudflare"]}
			>
				<RuntimeText
					name="trustedIps"
					rows={5}
					label={<T id="settings.network.trusted-ips" />}
					hint={<T id="settings.network.trusted-ips.hint" />}
					placeholder={"10.0.0.0/8\n192.168.1.5\nfd00::/8"}
				/>
				<RuntimeSwitch
					name="trustCloudflare"
					label={<T id="settings.network.trust-cloudflare" />}
					hint={<T id="settings.network.trust-cloudflare.hint" />}
				/>
			</Part>
			<Part titleId="settings.network.redirect" keys={["redirectHttp"]}>
				<RuntimeSwitch
					name="redirectHttp"
					label={<T id="settings.network.redirect-http" />}
					hint={<T id="settings.network.redirect-http.hint" />}
					info={<T id="settings.network.redirect-http.info" />}
				/>
				<HttpDisabledNote />
			</Part>
		</RuntimeSection>
	);
}
