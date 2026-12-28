import { Fragment, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { useCrowdsecBotDetection, useIsAdmin } from "src/hooks";
import { intl, T } from "src/locale";
import { applyChanges } from "src/modules/HookForm";
import { hostRecheckOnScheme } from "src/modules/ProxyHostForms";
import {
	asksBotDetectionRule,
	authRequestOptions,
	FORWARD_SCHEME_OPTIONS,
	getOptionsResetByScheme,
	hasOwnUpstream,
	optionField,
	optionId,
	proxyOptionChanges,
	proxyOptionRows,
	RESPONSE_BUFFERING_MODES,
	responseBufferingField,
	X_FRAME_OPTIONS,
} from "src/modules/ProxyOptions";
import {
	BLOCKED_MESSAGE,
	firstServerReset,
	lbResetByScheme,
	serverBadges,
	serversBlocked,
} from "src/modules/UpstreamServers";
import { BotDetectionRuleNote } from "./BotDetectionRuleNote";
import { SelectField, TextField } from "./FormField";
import { FormSection } from "./FormSection";
import { useListRecheck, useRecheckDependent } from "./HookForm";
import { ServerOptionsMenu, useServerOptionError } from "./ServerOptionsMenu";
import { SwitchField } from "./SwitchField";
import { SwitchList } from "./SwitchList";
import {
	FirstServerNotes,
	firstServerNames,
	HOST_EXAMPLE,
	optionErrorId,
	SERVER_GRID,
	useFirstServer,
	useRecheckActive,
} from "./UpstreamServersFields";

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
	const { getValues, setValue, setFocus, trigger } = useFormContext();
	const field = (name) => optionField(base, name);
	const id = (name) => optionId(name, idSuffix);
	const [scheme, forwardHost, forwardPort] = useWatch({
		name: [field("forwardScheme"), field("forwardHost"), field("forwardPort")],
	});
	const blocked = serversBlocked({ scheme, host: forwardHost, port: forwardPort });
	const firstNames = firstServerNames(base);
	const firstServer = useFirstServer(base);
	const optionError = useServerOptionError(firstNames);
	const errorId = optionErrorId(idSuffix || "host");
	const recheckHost = useRecheckDependent(field("forwardHost"));
	const recheckActive = useRecheckActive(base);
	// the extra servers are compared with the first server (a duplicate)
	const { recheckRows } = useListRecheck(field("npmproServers"));
	const applyOption = useApplyOption(base);
	// the notice under the scheme after a change turned something off: null, options only, or servers too
	const [resetNotice, setResetNotice] = useState(null);
	const hostRequired = scheme !== "empty";
	const ownerValues = () => (base ? getValues(base) : getValues());

	const onScheme = (event) => {
		const next = event.target.value;
		const owner = ownerValues();
		const lbReset = lbResetByScheme(owner, next);
		if (Object.keys(lbReset).length > 0) setResetNotice("host.forward-scheme.servers-reset");
		else if (getOptionsResetByScheme(owner, next).length > 0) setResetNotice("host.forward-scheme.options-reset");
		else setResetNotice(null);
		applyOption("forwardScheme", next);
		applyChanges(setValue, lbReset, base);
		// scheme is still the scheme before this change
		if (hostRecheckOnScheme(scheme, next)) recheckHost();
	};

	// a cu_ or $ host keeps the first server's options (a typo is not a reason to lose them); while one differs from
	// its default the menu stays, to set them back
	const onResetOptions = () => {
		applyChanges(setValue, firstServerReset(ownerValues()), base);
		void trigger(Object.values(firstNames));
		// the menu goes with the last option that differed
		setFocus(field("forwardHost"));
	};
	const showMenu = !blocked || serverBadges(firstServer).length > 0;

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
								<T id={resetNotice} />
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
					registerOptions={{ onChange: () => recheckRows("host") }}
				/>
				<TextField
					name={field("forwardPort")}
					id={id("forwardPort")}
					label={<T id="host.forward-port" />}
					className="mb-0"
					type="text"
					inputMode="numeric"
					placeholder={intl.formatMessage({ id: "form.example" }, { example: "8081" })}
					registerOptions={{ onChange: () => recheckRows("host") }}
				/>
				<div className="flex flex-col gap-2">
					{/* as high as a field label and its gap, so the button sits level with the inputs */}
					<span aria-hidden="true" className="invisible hidden font-medium text-sm leading-snug sm:block">
						.
					</span>
					{showMenu ? (
						<ServerOptionsMenu
							names={firstNames}
							label={intl.formatMessage({ id: "upstream.server-options.row" }, { number: 1 })}
							idSuffix={idSuffix || "host"}
							errorId={optionError ? errorId : undefined}
							onActiveChange={recheckActive}
							blockedMessage={blocked ? intl.formatMessage({ id: BLOCKED_MESSAGE[blocked] }) : undefined}
							onReset={onResetOptions}
						/>
					) : null}
				</div>
			</div>
			<FirstServerNotes server={firstServer} error={optionError} errorId={errorId} />
		</div>
	);
}

/**
 * The proxy options of a proxy host or of a custom location, one block for both: the option switches (a change
 * sets what it turns off or on, ProxyOptions.js), the response buffering select, X-Frame-Options, the auth request
 * and its upstream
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
	const isAdmin = useIsAdmin();
	const [
		forwardScheme,
		npmproProxyRequestBuffering,
		npmproProxyResponseBuffering,
		npmproAuthRequest,
		npmproCrowdsecAppsec,
		npmproCrowdsecBotDetectionOff,
	] = useWatch({
		name: [
			field("forwardScheme"),
			field("npmproProxyRequestBuffering"),
			field("npmproProxyResponseBuffering"),
			field("npmproAuthRequest"),
			field("npmproCrowdsecAppsec"),
			field("npmproCrowdsecBotDetectionOff"),
		],
	});
	const asksRule = asksBotDetectionRule({ npmproCrowdsecAppsec }, isAdmin);
	const { data: botDetection, isError } = useCrowdsecBotDetection({ enabled: asksRule });
	// after a failed question the last answer is no longer known to be true
	const ruleMissing = asksRule && !isError && botDetection?.exemption === "missing";
	// a switch that was on in this window stays usable, so a wrong click can be undone
	const [wasOn, setWasOn] = useState(false);
	if (npmproCrowdsecBotDetectionOff && !wasOn) setWasOn(true);
	const ruleNoteId = `${id("npmproCrowdsecBotDetectionOff")}-rule`;
	const rows = proxyOptionRows({
		forwardScheme,
		npmproProxyRequestBuffering,
		npmproCrowdsecAppsec,
		npmproCrowdsecBotDetectionOff,
		ruleMissing: ruleMissing && !wasOn,
	});
	const buffering = responseBufferingField({ forwardScheme, npmproProxyResponseBuffering });

	return (
		<FormSection heading legend={<T id="options" />}>
			<SwitchList>
				{rows.map((row) => (
					<Fragment key={row.name}>
						<SwitchField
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
							aria-describedby={
								row.name === "npmproCrowdsecBotDetectionOff" && ruleMissing ? ruleNoteId : undefined
							}
						/>
						{row.name === "npmproCrowdsecBotDetectionOff" && ruleMissing ? (
							<BotDetectionRuleNote id={ruleNoteId} on={Boolean(npmproCrowdsecBotDetectionOff)} />
						) : null}
					</Fragment>
				))}
			</SwitchList>
			<SelectField
				name={field(buffering.name)}
				id={id(buffering.name)}
				label={<T id={buffering.labelId} />}
				hint={
					buffering.hintIds.length > 0
						? buffering.hintIds.map((hintId) => (
								<span key={hintId} className="block">
									<T id={hintId} />
								</span>
							))
						: null
				}
				disabled={buffering.disabled}
				className="mb-0"
			>
				{RESPONSE_BUFFERING_MODES.map((mode) => (
					<option key={mode.value} value={mode.value}>
						{intl.formatMessage({ id: mode.labelId })}
					</option>
				))}
			</SelectField>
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
