import { useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { intl, T } from "src/locale";
import { applyChanges } from "src/modules/HookForm";
import { hostRecheckOnScheme } from "src/modules/ProxyHostForms";
import {
	authRequestOptions,
	FORWARD_SCHEME_OPTIONS,
	getOptionsResetByScheme,
	hasOwnUpstream,
	optionField,
	optionId,
	proxyOptionChanges,
	proxyOptionRows,
	X_FRAME_OPTIONS,
} from "src/modules/ProxyOptions";
import { lbResetByScheme, serversBlocked } from "src/modules/UpstreamServers";
import { SelectField, TextField } from "./FormField";
import { FormSection } from "./FormSection";
import { useRecheckDependent } from "./HookForm";
import { ServerOptionsMenu, useServerOptionError } from "./ServerOptionsMenu";
import { SwitchField } from "./SwitchField";
import { SwitchList } from "./SwitchList";
import { FirstServerNotes, firstServerNames, HOST_EXAMPLE, SERVER_GRID } from "./UpstreamServersFields";

// what a proxy option turns off or on, under the row's path (the option itself is set by register)
function useApplyOption(base) {
	const { setValue } = useFormContext();
	return (name, value) => {
		const { [name]: _changed, ...others } = proxyOptionChanges(name, value);
		applyChanges(setValue, others, base);
	};
}

/**
 * The scheme, forward host and port of a proxy host or of a custom location: three fields in one row from the sm
 * breakpoint (the scheme and the port narrow, the host takes the rest), stacked on phones.
 *
 * @param {Object} props
 * @param {string} [props.base]       the row's path ("locations.2"), "" for the host
 * @param {string} [props.idSuffix]   the row's key, "" for the host
 * @param {string} [props.className]  of the row (the host window passes its bottom margin)
 */
export function ForwardFields({ base = "", idSuffix = "", className }) {
	const { getValues, setValue } = useFormContext();
	const field = (name) => optionField(base, name);
	const id = (name) => optionId(name, idSuffix);
	const [scheme, forwardHost, forwardPort] = useWatch({
		name: [field("forwardScheme"), field("forwardHost"), field("forwardPort")],
	});
	const blocked = serversBlocked({ scheme, host: forwardHost, port: forwardPort }) !== null;
	const optionError = useServerOptionError(firstServerNames(base));
	const recheckHost = useRecheckDependent(field("forwardHost"));
	const recheckMethod = useRecheckDependent(field("npmproLbMethod"));
	const applyOption = useApplyOption(base);
	const [resetNotice, setResetNotice] = useState(false);
	const hostRequired = scheme !== "empty";

	const onScheme = (event) => {
		const next = event.target.value;
		const owner = base ? getValues(base) : getValues();
		setResetNotice(getOptionsResetByScheme(owner, next).length > 0);
		applyOption("forwardScheme", next);
		applyChanges(setValue, lbResetByScheme(owner, next), base);
		// scheme is still the scheme before this change
		if (hostRecheckOnScheme(scheme, next)) recheckHost();
	};

	return (
		<div className={className}>
			<div className={SERVER_GRID}>
				<SelectField
					name={field("forwardScheme")}
					id={id("forwardScheme")}
					label={<T id="host.forward-scheme" />}
					required
					hint={
						resetNotice ? (
							<span className="text-warning">
								<T id="host.forward-scheme.options-reset" />
							</span>
						) : undefined
					}
					className="mb-0"
					registerOptions={{ onChange: onScheme }}
				>
					{FORWARD_SCHEME_OPTIONS.map((option) => (
						<option key={option.value} value={option.value}>
							{option.label ?? intl.formatMessage({ id: option.labelId })}
						</option>
					))}
				</SelectField>
				<TextField
					name={field("forwardHost")}
					id={id("forwardHost")}
					label={<T id="proxy-host.forward-host-path" />}
					required={hostRequired}
					hint={scheme === "path" ? <T id="host.forward-host.path-hint" /> : undefined}
					className="mb-0"
					type="text"
					placeholder={intl.formatMessage({ id: "form.example" }, { example: HOST_EXAMPLE })}
				/>
				<TextField
					name={field("forwardPort")}
					id={id("forwardPort")}
					label={<T id="host.forward-port" />}
					className="mb-0"
					type="text"
					inputMode="numeric"
					placeholder={intl.formatMessage({ id: "form.example" }, { example: "8081" })}
				/>
				<div className="flex flex-col gap-2">
					{/* as high as a field label and its gap, so the button sits level with the inputs */}
					<span aria-hidden="true" className="invisible hidden font-medium text-sm leading-snug sm:block">
						.
					</span>
					{blocked ? null : (
						<ServerOptionsMenu
							names={firstServerNames(base)}
							idSuffix={idSuffix || "host"}
							invalid={Boolean(optionError)}
							onActiveChange={recheckMethod}
						/>
					)}
				</div>
			</div>
			<FirstServerNotes base={base} blocked={blocked} error={optionError} />
		</div>
	);
}

/**
 * The proxy options of a proxy host or of a custom location, one block for both: the option switches (a change
 * sets what it turns off or on, ProxyOptions.js), X-Frame-Options, the auth request and its upstream
 *
 * @param {Object} props
 * @param {string} [props.base]      the row's path ("locations.2"), "" for the host
 * @param {string} [props.idSuffix]  the row's key, "" for the host
 */
export function ProxyOptionsFields({ base = "", idSuffix = "" }) {
	const { register, clearErrors } = useFormContext();
	const field = (name) => optionField(base, name);
	const id = (name) => optionId(name, idSuffix);
	const applyOption = useApplyOption(base);
	const [forwardScheme, npmproProxyRequestBuffering, npmproAuthRequest] = useWatch({
		name: [field("forwardScheme"), field("npmproProxyRequestBuffering"), field("npmproAuthRequest")],
	});

	return (
		<FormSection heading legend={<T id="options" />}>
			<SwitchList>
				{proxyOptionRows({ forwardScheme, npmproProxyRequestBuffering }).map((row) => (
					<SwitchField
						key={row.name}
						id={id(row.name)}
						label={<T id={row.labelId} />}
						hint={
							row.hintIds.length > 0
								? row.hintIds.map((hintId) => (
										<span key={hintId} className="block">
											<T id={hintId} />
										</span>
									))
								: null
						}
						{...register(field(row.name), { onChange: (e) => applyOption(row.name, e.target.checked) })}
						disabled={row.disabled}
					/>
				))}
			</SwitchList>
			{/* two narrow selects side by side from sm up */}
			<div className="grid items-start gap-3 sm:grid-cols-2">
				<SelectField
					name={field("npmproXFrameOptions")}
					id={id("npmproXFrameOptions")}
					label="X-Frame-Options"
					className="mb-0"
				>
					{X_FRAME_OPTIONS.map((value) => (
						<option key={value} value={value}>
							{value}
						</option>
					))}
				</SelectField>
				<SelectField
					name={field("npmproAuthRequest")}
					id={id("npmproAuthRequest")}
					label={<T id="host.auth-request" />}
					className="mb-0"
					registerOptions={{
						onChange: (e) => {
							applyOption("npmproAuthRequest", e.target.value);
							// the upstream is hidden without an auth request
							if (!hasOwnUpstream(e.target.value)) clearErrors(field("npmproAuthRequestUpstream"));
						},
					}}
				>
					{authRequestOptions({ location: Boolean(base) }).map((option) => (
						<option key={option.value} value={option.value}>
							{option.label ?? intl.formatMessage({ id: option.labelId })}
						</option>
					))}
				</SelectField>
			</div>
			{hasOwnUpstream(npmproAuthRequest) ? (
				<TextField
					name={field("npmproAuthRequestUpstream")}
					id={id("npmproAuthRequestUpstream")}
					label={<T id="host.auth-request-upstream" />}
					className="mb-0"
					type="text"
					maxLength={255}
					placeholder={intl.formatMessage({ id: "host.auth-request-upstream.placeholder" })}
				/>
			) : null}
		</FormSection>
	);
}
