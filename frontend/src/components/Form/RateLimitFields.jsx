import { ChevronDown, ChevronRight, Info } from "lucide-react";
import { useState } from "react";
import { useFormContext, useFormState, useWatch } from "react-hook-form";
import { AppSelect, FormSelect } from "src/components/AppSelect";
import { TapTooltip } from "src/components/TapTooltip";
import { Badge } from "src/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "src/components/ui/collapsible";
import { Input } from "src/components/ui/input";
import { useCrowdsecSettings, useRuntimeSettings } from "src/hooks";
import { intl, T } from "src/locale";
import {
	EXCESS_MODES,
	LOCATION_MODES,
	locationRateLimitSummary,
	moreOptionsChanged,
	moreOptionsSummary,
	PRESETS,
	presetFields,
	presetOf,
	presetOpensMoreOptions,
	RATE_LIMIT_FIELDS,
	rateLimitCardBadges,
	STATUSES,
	UNITS,
} from "src/modules/RateLimit";
import { hasErrorIn, openOnRefusedSave, settingsCardClass } from "src/modules/SettingLayout";
import { CollapsibleCard, MoreOptions } from "./CollapsibleCard";
import { SelectField, TextField } from "./FormField";
import { useFieldError, useReadOnly } from "./HookForm";
import { SettingLine, SettingLineNote } from "./SettingLine";
import { SwitchField, SwitchInput } from "./SwitchField";
import { useOpenOnRefusedSave } from "./useOpenOnRefusedSave";

const CROWDSEC_LINK = "https://github.com/TheBlackBush/NPMpro/wiki/CrowdSec#rate-limiting";
const MODE = "npmproRateLimitMode";
const RATE = "npmproRateLimitRate";
const UNIT = "npmproRateLimitUnit";
const BURST = "npmproRateLimitBurst";
const EXCESS = "npmproRateLimitExcess";
const DELAY = "npmproRateLimitDelay";
const EXCLUDE = "npmproRateLimitExclude";
const CONNECTIONS = "npmproRateLimitConnections";
const PRESET_NAMES = [RATE, UNIT, BURST, EXCESS, DELAY];
const SETTING_OPTIONS = { shouldDirty: true, shouldValidate: true };

// the form path and the control id of a rate field: the host card has neither prefix, a location row has its path
// (base) and its row key (idSuffix)
const fieldName = (base, name) => (base ? `${base}.${name}` : name);
const fieldId = (idSuffix, name) => (idSuffix ? `${name}-${idSuffix}` : name);

// the labels of a list of { value, labelId } as <option> children for SelectField
const options = (list) =>
	list.map(({ value, labelId }) => (
		<option key={value} value={value}>
			{intl.formatMessage({ id: labelId })}
		</option>
	));

// the preset line: the select shows the preset that matches the values, "Custom" (not chosen by hand) otherwise; a
// choice fills the five rate fields and stores nothing of its own
function PresetLine({ base = "", idSuffix = "", onChoose }) {
	const { setValue } = useFormContext();
	const readOnly = useReadOnly();
	const [rate, unit, burst, excess, delay] = useWatch({ name: PRESET_NAMES.map((name) => fieldName(base, name)) });
	const selectId = fieldId(idSuffix, "npmproRateLimitPreset");
	const current = presetOf({ rate, unit, burst, excess, delay });
	const choices = [
		...PRESETS.map(({ id, labelId }) => ({ value: id, label: intl.formatMessage({ id: labelId }) })),
		...(current === "custom"
			? [{ value: "custom", label: intl.formatMessage({ id: "rate-limit.preset.custom" }), disabled: true }]
			: []),
	];
	return (
		<SettingLine
			id={selectId}
			labelFor={selectId}
			title={<T id="rate-limit.preset" />}
			control={
				<AppSelect
					id={selectId}
					value={current}
					options={choices}
					disabled={readOnly}
					onValueChange={(preset) => {
						for (const [name, value] of Object.entries(presetFields(preset, base ? `${base}.` : "")))
							setValue(name, value, SETTING_OPTIONS);
						onChoose?.(preset);
					}}
				/>
			}
		/>
	);
}

// rate and its unit on one row
function RateLine({ base = "", idSuffix = "" }) {
	const { register } = useFormContext();
	const rate = fieldName(base, RATE);
	const unit = fieldName(base, UNIT);
	const rateId = fieldId(idSuffix, RATE);
	const unitId = fieldId(idSuffix, UNIT);
	const error = useFieldError(rate);
	const label = intl.formatMessage({ id: "rate-limit.unit" });
	return (
		<SettingLine
			id={rateId}
			labelFor={rateId}
			title={<T id="rate-limit.rate" />}
			controlClassName="@lg:w-64"
			error={error}
			control={
				<div className="flex items-center gap-2">
					<Input
						id={rateId}
						type="text"
						inputMode="numeric"
						autoComplete="off"
						className="w-24 shrink-0"
						aria-invalid={error ? "true" : undefined}
						aria-describedby={error ? `${rateId}-error` : undefined}
						{...register(rate)}
					/>
					<FormSelect id={unitId} name={unit} aria-label={label} options={UNITS.map(labelled)} />
				</div>
			}
		/>
	);
}

const labelled = ({ value, labelId }) => ({ value, label: intl.formatMessage({ id: labelId }) });

// the excess select, and for "Delay after" the delay number beside it
function ExcessLine({ excess, base = "", idSuffix = "" }) {
	const { register } = useFormContext();
	const excessName = fieldName(base, EXCESS);
	const delay = fieldName(base, DELAY);
	const excessId = fieldId(idSuffix, EXCESS);
	const delayId = fieldId(idSuffix, DELAY);
	const error = useFieldError(delay);
	return (
		<SettingLine
			id={excessId}
			labelFor={excessId}
			title={<T id="rate-limit.excess" />}
			controlClassName="@lg:w-72"
			error={error}
			errorId={`${delayId}-error`}
			control={
				<div className="flex items-center gap-2">
					<FormSelect id={excessId} name={excessName} options={EXCESS_MODES.map(labelled)} />
					{excess === "delay" ? (
						<Input
							id={delayId}
							type="text"
							inputMode="numeric"
							autoComplete="off"
							className="w-20 shrink-0"
							aria-label={intl.formatMessage({ id: "rate-limit.delay" })}
							aria-invalid={error ? "true" : undefined}
							aria-describedby={error ? `${delayId}-error` : undefined}
							{...register(delay)}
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

// a titled card is a group named by its title (as SettingsCard)
const groupOf = (headingId) => ({ role: "group", "aria-labelledby": headingId });

// a titled card of lines with the title's info tooltip, shared by the rate limit and the stream connection limit
function RateLimitCard({ headingId, titleId, infoId, children }) {
	const card = settingsCardClass({ lines: true });
	return (
		<div {...groupOf(headingId)} className={`${card.card} mt-3 mb-3`}>
			<div className={card.header}>
				<div className="flex min-w-0 flex-1 items-center gap-1.5">
					<h3 id={headingId} className="min-w-0 text-base font-medium">
						<T id={titleId} />
					</h3>
					<TapTooltip content={<T id={infoId} />}>
						<button
							type="button"
							aria-labelledby={headingId}
							className="inline-flex shrink-0 cursor-help items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
						>
							<Info aria-hidden="true" className="size-3.5" />
						</button>
					</TapTooltip>
				</div>
			</div>
			<div className={card.body}>{children}</div>
		</div>
	);
}

const MORE_NAMES = [EXCESS, DELAY, "npmproRateLimitStatus", "npmproRateLimitDryRun", EXCLUDE, "npmproRateLimitPrivate"];

// a summary's parts as one text: a fixed text, or a message with its values
const summaryText = (parts) =>
	parts.map((part) => part.text ?? intl.formatMessage({ id: part.id }, part.values)).join(" \u00b7 ");

// the watched values of names as one object, for the pure summaries
const valuesOf = (names, watched) => Object.fromEntries(names.map((name, index) => [name, watched[index]]));

function CardBadges({ badges }) {
	return badges.map((badge) => (
		<Badge key={badge.key} variant={badge.variant}>
			{summaryText(badge.parts)}
		</Badge>
	));
}

// the summaries watch the fields themselves, so typing renders only them
function HostCardSummary() {
	const watched = useWatch({ name: RATE_LIMIT_FIELDS });
	return <CardBadges badges={rateLimitCardBadges(valuesOf(RATE_LIMIT_FIELDS, watched))} />;
}

function HostMoreSummary() {
	const watched = useWatch({ name: RATE_LIMIT_FIELDS });
	return summaryText(moreOptionsSummary(valuesOf(RATE_LIMIT_FIELDS, watched)));
}

// the On/Off switch in a card's title line, in a fieldset of its own that a View window disables (the trigger beside
// it stays usable); turning the limit on opens the card, turning it off leaves the card as it is
function HeaderSwitch({ labelId, onTurnOn }) {
	const { register } = useFormContext();
	const readOnly = useReadOnly();
	return (
		<fieldset disabled={readOnly} className="flex">
			<SwitchInput
				id="npmproRateLimitEnabled"
				aria-label={intl.formatMessage({ id: labelId })}
				{...register("npmproRateLimitEnabled", {
					onChange: (event) => {
						if (event.target.checked) onTurnOn();
					},
				})}
			/>
		</fieldset>
	);
}

// the lines under More options; each shows by the card's rule (shows)
function HostMoreLines({ upstreamHint, shows }) {
	const { register } = useFormContext();
	const readOnly = useReadOnly();
	const [enabled, excess, status, dryRun] = useWatch({
		name: ["npmproRateLimitEnabled", EXCESS, "npmproRateLimitStatus", "npmproRateLimitDryRun"],
	});
	return (
		<fieldset disabled={readOnly} className="min-w-0 divide-y">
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
		</fieldset>
	);
}

/**
 * The rate limit card of the Advanced tab of the proxy, redirection and 404 host windows, in the Settings line design.
 * It is closed by default, with a summary and the On/Off switch in its title line; the basics (preset, rate, burst)
 * come first and the rest sits under More options. The lines of the limit show while it is on; a field with an error
 * shows while it is off too (the schema and the exclusions are checked whatever the state), and a refused save opens
 * the card and More options as needed, so it always shows the entry to fix.
 *
 * @param {Object}  props
 * @param {boolean} props.isAdmin
 * @param {boolean} [props.upstreamHint]  the proxy host window: 503 shows the host's upstream error page
 */
export function RateLimitFields({ isAdmin, upstreamHint = false }) {
	const { getValues } = useFormContext();
	const readOnly = useReadOnly();
	const { errors } = useFormState({ name: [RATE, UNIT, BURST, EXCESS, DELAY, EXCLUDE] });
	const [enabled] = useWatch({ name: ["npmproRateLimitEnabled"] });
	const [open, setOpen] = useOpenOnRefusedSave(RATE_LIMIT_FIELDS);
	// More options opens when the window opens with a value other than the default
	const [moreOpen, setMoreOpen] = useOpenOnRefusedSave(MORE_NAMES, () => moreOptionsChanged(getValues()));
	// a line shows while the limit is on or one of its fields is refused
	const shows = (...names) => enabled || hasErrorIn(errors, names);
	return (
		<CollapsibleCard
			id="rate-limit-card"
			title={<T id="rate-limit.title" />}
			info={<T id="rate-limit.info" />}
			summary={<HostCardSummary />}
			actions={<HeaderSwitch labelId="rate-limit.enabled" onTurnOn={() => setOpen(true)} />}
			open={open}
			onOpenChange={setOpen}
			className="mt-3 mb-3"
		>
			{shows(RATE, UNIT, BURST) ? (
				<fieldset disabled={readOnly} className="min-w-0 divide-y">
					{enabled ? (
						<PresetLine
							onChoose={(preset) => {
								if (presetOpensMoreOptions(preset)) setMoreOpen(true);
							}}
						/>
					) : null}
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
				</fieldset>
			) : null}
			{shows(...MORE_NAMES) ? (
				<MoreOptions
					id="rate-limit-more"
					label={<T id="rate-limit.more-options" />}
					summary={<HostMoreSummary />}
					open={moreOpen}
					onOpenChange={setMoreOpen}
				>
					<HostMoreLines upstreamHint={upstreamHint} shows={shows} />
				</MoreOptions>
			) : null}
			<RateLimitNotes isAdmin={isAdmin} />
		</CollapsibleCard>
	);
}

/**
 * The connection limit card of the Advanced tab of the stream window, in the same design. A stream sees the address
 * of the connecting peer, has no exclusions, no status and no CrowdSec scenario.
 */
export function StreamRateLimitFields() {
	const { register } = useFormContext();
	const { errors } = useFormState({ name: [CONNECTIONS] });
	const [enabled] = useWatch({ name: ["npmproRateLimitEnabled"] });
	return (
		<RateLimitCard
			headingId="rate-limit-stream-title"
			titleId="rate-limit.stream.title"
			infoId="rate-limit.stream.info"
		>
			<SwitchField
				line
				id="npmproRateLimitEnabled"
				label={<T id="rate-limit.stream.enabled" />}
				{...register("npmproRateLimitEnabled")}
			/>
			{enabled || hasErrorIn(errors, [CONNECTIONS]) ? (
				<TextField
					line="inline"
					name={CONNECTIONS}
					label={<T id="rate-limit.stream.connections" />}
					hint={<T id="rate-limit.stream.connections.hint" />}
					type="text"
					inputMode="numeric"
					autoComplete="off"
				/>
			) : null}
			{enabled ? (
				<SwitchField
					line
					id="npmproRateLimitDryRun"
					label={<T id="rate-limit.dry-run" />}
					{...register("npmproRateLimitDryRun")}
				/>
			) : null}
			<SettingLineNote icon={Info}>
				<T id="rate-limit.stream.peer-address" />
			</SettingLineNote>
			{enabled ? (
				<SettingLineNote icon={Info}>
					<T id="rate-limit.stream.no-crowdsec" />
				</SettingLineNote>
			) : null}
		</RateLimitCard>
	);
}

// the form paths of a location row's rate fields that a refused save opens the part for
const locationNames = (base) => [MODE, ...PRESET_NAMES].map((name) => fieldName(base, name));

/**
 * The rate limit part of one custom location row of the proxy host window: a collapsible part (closed; a refused save
 * with an error in it opens it) whose trigger shows the summary. Inside: the mode select and, for an own limit, the
 * preset, rate with unit, burst, excess and delay lines of the host card. While the host limit is off the select is
 * disabled and a note says why; the own values stay shown and editable (their ranges are still checked). The trigger
 * is the caller's to place outside the row's disabled fieldset, so a View window can open it; the fields inside are
 * disabled there.
 *
 * @param {Object} props
 * @param {string} props.base      the row's form path, "locations.0"
 * @param {string} props.idSuffix  the row key the ids of the row's fields end with
 */
export function LocationRateLimitPart({ base, idSuffix }) {
	const readOnly = useReadOnly();
	const [mode, rate, unit, excess, hostEnabled] = useWatch({
		name: [MODE, RATE, UNIT, EXCESS].map((name) => fieldName(base, name)).concat("npmproRateLimitEnabled"),
	});
	const { errors, submitCount } = useFormState({ name: locationNames(base) });
	const [state, setState] = useState(() => ({ open: false, seenSubmits: submitCount }));
	const next = openOnRefusedSave(state, { submitCount, errors, names: locationNames(base) });
	if (next !== state) setState(next);
	const summary = locationRateLimitSummary({
		npmproRateLimitMode: mode,
		npmproRateLimitRate: rate,
		npmproRateLimitUnit: unit,
	});
	const panelId = `rate-limit-panel-${idSuffix}`;
	return (
		<Collapsible
			open={next.open}
			onOpenChange={(open) => setState({ ...next, open })}
			className="rounded-lg border bg-card"
		>
			<CollapsibleTrigger
				type="button"
				aria-controls={panelId}
				className="flex w-full items-center gap-2 rounded-lg p-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
			>
				{next.open ? (
					<ChevronDown className="size-4 shrink-0" aria-hidden="true" />
				) : (
					<ChevronRight className="size-4 shrink-0" aria-hidden="true" />
				)}
				<span className="font-medium">
					<T id="rate-limit.location.title" />
				</span>
				<span className="truncate text-muted-foreground">
					{intl.formatMessage({ id: summary.id }, summary.values)}
				</span>
			</CollapsibleTrigger>
			<CollapsibleContent id={panelId} className="border-t">
				<fieldset disabled={readOnly} className="min-w-0">
					<div className="divide-y">
						<SelectField
							line="inline"
							id={fieldId(idSuffix, MODE)}
							name={fieldName(base, MODE)}
							label={<T id="rate-limit.location.mode" />}
							hint={<T id="rate-limit.location.mode.hint" />}
							disabled={!hostEnabled}
						>
							{options(LOCATION_MODES)}
						</SelectField>
						{hostEnabled ? null : (
							<SettingLineNote icon={Info}>
								<T id="rate-limit.location.host-off" />
							</SettingLineNote>
						)}
						{mode === "own" ? (
							<>
								<PresetLine base={base} idSuffix={idSuffix} />
								<RateLine base={base} idSuffix={idSuffix} />
								<TextField
									line="inline"
									id={fieldId(idSuffix, BURST)}
									name={fieldName(base, BURST)}
									label={<T id="rate-limit.burst" />}
									hint={<T id="rate-limit.burst.hint" />}
									type="text"
									inputMode="numeric"
									autoComplete="off"
								/>
								<ExcessLine excess={excess} base={base} idSuffix={idSuffix} />
							</>
						) : null}
					</div>
				</fieldset>
			</CollapsibleContent>
		</Collapsible>
	);
}
