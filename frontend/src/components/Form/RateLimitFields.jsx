import { Info } from "lucide-react";
import { useFormContext, useFormState, useWatch } from "react-hook-form";
import { AppSelect, FormSelect } from "src/components/AppSelect";
import { TapTooltip } from "src/components/TapTooltip";
import { Input } from "src/components/ui/input";
import { useCrowdsecSettings, useRuntimeSettings } from "src/hooks";
import { intl, T } from "src/locale";
import { EXCESS_MODES, PRESETS, presetFields, presetOf, STATUSES, UNITS } from "src/modules/RateLimit";
import { hasErrorIn, settingsCardClass } from "src/modules/SettingLayout";
import { SelectField, TextField } from "./FormField";
import { useFieldError, useReadOnly } from "./HookForm";
import { SettingLine, SettingLineNote } from "./SettingLine";
import { SwitchField } from "./SwitchField";

const CROWDSEC_LINK = "https://github.com/TheBlackBush/NPMpro/wiki/CrowdSec#rate-limiting";
const RATE = "npmproRateLimitRate";
const UNIT = "npmproRateLimitUnit";
const BURST = "npmproRateLimitBurst";
const EXCESS = "npmproRateLimitExcess";
const DELAY = "npmproRateLimitDelay";
const EXCLUDE = "npmproRateLimitExclude";
const PRESET_NAMES = [RATE, UNIT, BURST, EXCESS, DELAY];
// a titled card is a group named by its title (as SettingsCard)
const GROUP = { role: "group", "aria-labelledby": "rate-limit-title" };
const SETTING_OPTIONS = { shouldDirty: true, shouldValidate: true };

// the labels of a list of { value, labelId } as <option> children for SelectField
const options = (list) =>
	list.map(({ value, labelId }) => (
		<option key={value} value={value}>
			{intl.formatMessage({ id: labelId })}
		</option>
	));

// the preset line: the select shows the preset that matches the values, "Custom" (not chosen by hand) otherwise; a
// choice fills the five rate fields and stores nothing of its own
function PresetLine() {
	const { setValue } = useFormContext();
	const readOnly = useReadOnly();
	const [rate, unit, burst, excess, delay] = useWatch({ name: PRESET_NAMES });
	const current = presetOf({ rate, unit, burst, excess, delay });
	const choices = [
		...PRESETS.map(({ id, labelId }) => ({ value: id, label: intl.formatMessage({ id: labelId }) })),
		...(current === "custom"
			? [{ value: "custom", label: intl.formatMessage({ id: "rate-limit.preset.custom" }), disabled: true }]
			: []),
	];
	return (
		<SettingLine
			id="npmproRateLimitPreset"
			labelFor="npmproRateLimitPreset"
			title={<T id="rate-limit.preset" />}
			control={
				<AppSelect
					id="npmproRateLimitPreset"
					value={current}
					options={choices}
					disabled={readOnly}
					onValueChange={(id) => {
						for (const [name, value] of Object.entries(presetFields(id)))
							setValue(name, value, SETTING_OPTIONS);
					}}
				/>
			}
		/>
	);
}

// rate and its unit on one row
function RateLine() {
	const { register } = useFormContext();
	const error = useFieldError(RATE);
	const label = intl.formatMessage({ id: "rate-limit.unit" });
	return (
		<SettingLine
			id={RATE}
			labelFor={RATE}
			title={<T id="rate-limit.rate" />}
			controlClassName="@lg:w-64"
			error={error}
			control={
				<div className="flex items-center gap-2">
					<Input
						id={RATE}
						type="text"
						inputMode="numeric"
						autoComplete="off"
						className="w-24 shrink-0"
						aria-invalid={error ? "true" : undefined}
						aria-describedby={error ? `${RATE}-error` : undefined}
						{...register(RATE)}
					/>
					<FormSelect id={UNIT} name={UNIT} aria-label={label} options={UNITS.map(labelled)} />
				</div>
			}
		/>
	);
}

const labelled = ({ value, labelId }) => ({ value, label: intl.formatMessage({ id: labelId }) });

// the excess select, and for "Delay after" the delay number beside it
function ExcessLine({ excess }) {
	const { register } = useFormContext();
	const error = useFieldError(DELAY);
	return (
		<SettingLine
			id={EXCESS}
			labelFor={EXCESS}
			title={<T id="rate-limit.excess" />}
			controlClassName="@lg:w-72"
			error={error}
			errorId={`${DELAY}-error`}
			control={
				<div className="flex items-center gap-2">
					<FormSelect id={EXCESS} name={EXCESS} options={EXCESS_MODES.map(labelled)} />
					{excess === "delay" ? (
						<Input
							id={DELAY}
							type="text"
							inputMode="numeric"
							autoComplete="off"
							className="w-20 shrink-0"
							aria-label={intl.formatMessage({ id: "rate-limit.delay" })}
							aria-invalid={error ? "true" : undefined}
							aria-describedby={error ? `${DELAY}-error` : undefined}
							{...register(DELAY)}
						/>
					) : null}
				</div>
			}
		/>
	);
}

// the notes under the lines: the trusted proxy caveat for everyone, the CrowdSec and log file notes for administrators
function RateLimitNotes({ isAdmin }) {
	const crowdsec = useCrowdsecSettings({ enabled: isAdmin });
	const logs = useRuntimeSettings("logs", { enabled: isAdmin });
	const crowdsecOn = isAdmin && crowdsec.isSuccess && crowdsec.data.enabled;
	const logFilesOff = isAdmin && logs.isSuccess && logs.data.writeLogFiles === false;
	return (
		<>
			<SettingLineNote icon={Info}>
				<T id="rate-limit.trusted-proxy" />
			</SettingLineNote>
			{crowdsecOn ? (
				<SettingLineNote icon={Info}>
					<T id="rate-limit.crowdsec" />{" "}
					<a
						href={CROWDSEC_LINK}
						target="_blank"
						rel="noopener noreferrer"
						className="underline underline-offset-4"
					>
						<T id="rate-limit.crowdsec.link" />
					</a>
				</SettingLineNote>
			) : null}
			{logFilesOff ? (
				<SettingLineNote icon={Info}>
					<T id="rate-limit.log-files-off" />
				</SettingLineNote>
			) : null}
		</>
	);
}

/**
 * The rate limit card of the Advanced tab of the proxy, redirection and 404 host windows, in the Settings line design.
 * The lines of the limit show while it is on; a field with an error shows while it is off too (the schema and the
 * exclusions are checked whatever the state), so a refused save always shows the entry to fix.
 *
 * @param {Object}  props
 * @param {boolean} props.isAdmin
 * @param {boolean} [props.upstreamHint]  the proxy host window: 503 shows the host's upstream error page
 */
export function RateLimitFields({ isAdmin, upstreamHint = false }) {
	const { register } = useFormContext();
	const { errors } = useFormState({ name: [RATE, UNIT, BURST, EXCESS, DELAY, EXCLUDE] });
	const [enabled, excess, status, dryRun] = useWatch({
		name: ["npmproRateLimitEnabled", EXCESS, "npmproRateLimitStatus", "npmproRateLimitDryRun"],
	});
	const card = settingsCardClass({ lines: true });
	// a line shows while the limit is on or one of its fields is refused
	const shows = (...names) => enabled || hasErrorIn(errors, names);
	return (
		<div {...GROUP} className={`${card.card} mt-3 mb-3`}>
			<div className={card.header}>
				<div className="flex min-w-0 flex-1 items-center gap-1.5">
					<h3 id="rate-limit-title" className="min-w-0 text-base font-medium">
						<T id="rate-limit.title" />
					</h3>
					<TapTooltip content={<T id="rate-limit.info" />}>
						<button
							type="button"
							aria-labelledby="rate-limit-title"
							className="inline-flex shrink-0 cursor-help items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
						>
							<Info aria-hidden="true" className="size-3.5" />
						</button>
					</TapTooltip>
				</div>
			</div>
			<div className={card.body}>
				<SwitchField
					line
					id="npmproRateLimitEnabled"
					label={<T id="rate-limit.enabled" />}
					hint={<T id="rate-limit.enabled.hint" />}
					{...register("npmproRateLimitEnabled")}
				/>
				{enabled ? <PresetLine /> : null}
				{shows(RATE, UNIT) ? <RateLine /> : null}
				{shows(BURST) ? (
					<TextField
						line="inline"
						name={BURST}
						label={<T id="rate-limit.burst" />}
						hint={<T id="rate-limit.burst.hint" />}
						type="text"
						inputMode="numeric"
						autoComplete="off"
					/>
				) : null}
				{shows(EXCESS, DELAY) ? <ExcessLine excess={excess} /> : null}
				{enabled ? (
					<SelectField
						line="inline"
						name="npmproRateLimitStatus"
						label={<T id="rate-limit.status" />}
						hint={Number(status) === 503 && upstreamHint ? <T id="rate-limit.status.503-hint" /> : null}
					>
						{options(STATUSES)}
					</SelectField>
				) : null}
				{enabled ? (
					<SwitchField
						line
						id="npmproRateLimitDryRun"
						label={<T id="rate-limit.dry-run" />}
						hint={dryRun ? <T id="rate-limit.dry-run.crowdsec" /> : null}
						{...register("npmproRateLimitDryRun")}
					/>
				) : null}
				{shows(EXCLUDE) ? (
					<TextField
						line="block"
						as="textarea"
						name={EXCLUDE}
						label={<T id="rate-limit.exclude" />}
						hint={<T id="rate-limit.exclude.hint" />}
						rows={4}
						spellCheck={false}
						autoComplete="off"
						controlClassName="min-h-24 resize-y font-mono"
					/>
				) : null}
				{enabled ? (
					<SwitchField
						line
						id="npmproRateLimitPrivate"
						label={<T id="rate-limit.private" />}
						hint={<T id="rate-limit.private.hint" />}
						{...register("npmproRateLimitPrivate")}
					/>
				) : null}
				<RateLimitNotes isAdmin={isAdmin} />
			</div>
		</div>
	);
}

/**
 * The rate limit part of one custom location row (task 2.3 fills it)
 */
export function LocationRateLimitPart() {
	return null;
}
