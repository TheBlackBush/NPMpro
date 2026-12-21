import { ChevronDownIcon, ChevronRightIcon, PlusIcon, SearchIcon, SettingsIcon, Trash2Icon, XIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useFieldArray, useFormContext, useFormState, useWatch } from "react-hook-form";
import { AccessFields, Button, SwitchField } from "src/components";
import { FormSelect } from "src/components/AppSelect";
import { DESTRUCTIVE_TEXT } from "src/components/Button";
import { TapTooltip } from "src/components/TapTooltip";
import { Input } from "src/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "src/components/ui/input-group";
import { useKeptObjects } from "src/context/KeptObjectsContext";
import { useCertificates, useIsAdmin } from "src/hooks";
import { cn } from "src/lib/utils";
import { intl, T } from "src/locale";
import { forwardSummary } from "src/modules/Forward";
import { withKeptCertificates } from "src/modules/KeptObjects";
import { acmeRenewalNotice, locationAuthNotice, newLocation } from "src/modules/ProxyHostForms";
import { effectiveAuthRequest } from "src/modules/ProxyOptions";
import { NoticeAlert } from "../NoticeAlert";
import { FormField, TextField } from "./FormField";
import { FormSection } from "./FormSection";
import { useListRecheck, useReadOnly, useRecheckDependent } from "./HookForm";
import { ForwardFields, ProxyOptionsFields } from "./ProxyOptionsFields";
import { LocationRateLimitPart } from "./RateLimitFields";
import { UpstreamServersFields } from "./UpstreamServersFields";

// the nginx location modifiers; the empty one is a plain prefix match
const LOCATION_TYPES = ["", "@", "= ", "~ ", "~* ", "^~ "].map((value) => ({ value, label: value.trim() || "\u00a0" }));

const locationLabel = (row) => `${row.locationType}${row.path}`;

// one custom location: a bordered card with its header (path, target, config marker, remove) and, while open, its
// fields; row is the row's current values (the controlled field of LocationsFields)
function LocationRow({
	name,
	index,
	rowKey,
	row,
	hostAuthRequest,
	acmeNotice,
	isAdmin,
	readOnly,
	open,
	hidden,
	advOpen,
	onToggle,
	onToggleAdv,
	onRemove,
	recheckPaths,
	cardRef,
}) {
	const { register, getFieldState } = useFormContext();
	const base = `${name}.${index}`;
	const formState = useFormState({ name: base });
	const recheckPath = useRecheckDependent(`${base}.path`);
	const pathError = getFieldState(`${base}.path`, formState).error?.message ?? null;
	const pathId = `locationPath-${rowKey}`;
	const hasConfig = Boolean(row.advancedConfig?.trim());
	return (
		<div ref={cardRef} className={cn("rounded-lg border bg-card", hidden && "hidden")}>
			<div className="flex items-center gap-2 p-2">
				<button
					type="button"
					className="flex min-w-0 flex-1 items-center gap-2 self-stretch rounded-md p-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
					aria-expanded={open}
					aria-controls={`location-body-${rowKey}`}
					onClick={onToggle}
				>
					{open ? (
						<ChevronDownIcon className="size-4 shrink-0" aria-hidden="true" />
					) : (
						<ChevronRightIcon className="size-4 shrink-0" aria-hidden="true" />
					)}
					<span className="truncate font-medium">{locationLabel(row)}</span>
					<span className="truncate text-muted-foreground">{forwardSummary(row)}</span>
					{hasConfig ? (
						// inside the row's toggle button: hover only, a click must reach the button
						<TapTooltip content={intl.formatMessage({ id: "tooltip.location-has-config" })} tap={false}>
							<span
								className="flex shrink-0 items-center text-muted-foreground"
								role="img"
								aria-label={intl.formatMessage({ id: "nginx-config.label" })}
							>
								<SettingsIcon className="size-4" aria-hidden="true" />
							</span>
						</TapTooltip>
					) : null}
				</button>
				{readOnly ? null : (
					<Button
						variant="ghost"
						className={DESTRUCTIVE_TEXT}
						size="icon-sm"
						title={intl.formatMessage({ id: "tooltip.location-delete" })}
						aria-label={intl.formatMessage({ id: "action.delete" })}
						onClick={onRemove}
					>
						<Trash2Icon aria-hidden="true" />
					</Button>
				)}
			</div>
			<div className={cn("flex flex-col gap-4 border-t p-4", !open && "hidden")} id={`location-body-${rowKey}`}>
				<fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-4">
					<SwitchField
						id={`npmproEnabled-${rowKey}`}
						label={<T id="enabled" />}
						{...register(`${base}.npmproEnabled`)}
					/>
					<FormField id={pathId} label={<T id="location" />} required error={pathError} className="mb-0">
						{(control) => (
							<div className="flex gap-2">
								<FormSelect
									id={`locationType-${rowKey}`}
									name={`${base}.locationType`}
									options={LOCATION_TYPES}
									className="w-auto shrink-0"
									aria-label={intl.formatMessage({ id: "location.type" })}
									registerOptions={{
										// the type and the path together must be unique
										onChange: () => {
											recheckPath();
											recheckPaths();
										},
									}}
								/>
								<Input
									type="text"
									{...register(`${base}.path`, { onChange: recheckPaths })}
									{...control}
									placeholder="/path"
									autoComplete="off"
									required
								/>
								{isAdmin || hasConfig ? (
									<Button
										variant="ghost"
										className="w-auto shrink-0 px-2"
										size="icon"
										title={intl.formatMessage({ id: "location.config.toggle" })}
										aria-label={intl.formatMessage({ id: "location.config.toggle" })}
										aria-expanded={advOpen}
										onClick={onToggleAdv}
									>
										<SettingsIcon aria-hidden="true" />
										{hasConfig ? "*" : ""}
									</Button>
								) : null}
							</div>
						)}
					</FormField>
					{!pathError &&
						!row.path?.endsWith("/") &&
						(row.locationType === "" || row.locationType === "^~ ") && (
							<NoticeAlert role="status">
								<T id="proxy-host.location-no-trailing-slash-warning" />
							</NoticeAlert>
						)}
					{acmeNotice ? (
						<NoticeAlert role="status">
							<T id="proxy-host.location-acme-override-warning" />
						</NoticeAlert>
					) : null}
					<ForwardFields base={base} idSuffix={rowKey} />
					<UpstreamServersFields base={base} idSuffix={rowKey} />
					<ProxyOptionsFields base={base} idSuffix={rowKey} />
					{locationAuthNotice(hostAuthRequest, row) ? (
						<NoticeAlert role="status">
							<T id="proxy-host.location-auth-request-none-warning" />
						</NoticeAlert>
					) : null}
				</fieldset>
				{/* outside the disabled fieldsets of a View window: its trigger opens there, its own fields are disabled */}
				<LocationRateLimitPart base={base} idSuffix={rowKey} />
				<fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-4">
					<FormSection heading legend={<T id="proxy-host.access-lists" />} className="mb-0">
						<AccessFields
							name={`${base}.npmproAccessListIds`}
							typeName={`${base}.npmproAccessListType`}
							location={row.path}
							authRequest={effectiveAuthRequest(hostAuthRequest, row.npmproAuthRequest)}
						/>
					</FormSection>
				</fieldset>
				{/* outside the disabled fieldset of a View window: read-only, so it can still be focused and scrolled */}
				{advOpen ? (
					<TextField
						name={`${base}.advancedConfig`}
						id={`advancedConfig-${rowKey}`}
						as="textarea"
						label={<T id="location.config.label" />}
						hint={isAdmin ? undefined : <T id="nginx-config.admin-only" />}
						className="mb-0"
						controlClassName="font-mono"
						spellCheck={false}
						placeholder={intl.formatMessage({ id: "nginx-config.placeholder" })}
						rows={8}
						readOnly={!isAdmin || readOnly}
					/>
				) : null}
			</div>
		</div>
	);
}

/**
 * The custom locations of a proxy host (useFieldArray over the form's locations): a filter, Add, and one card per
 * location. A new card opens and scrolls into view; after a refused save a card with a message is open and shown
 * whatever the filter. In a View window (useReadOnly) the cards still open and close, their fields are disabled and
 * a custom nginx config shows without its button; nothing can be added or removed.
 *
 * @param {Object} props
 * @param {string} [props.name]
 */
export function LocationsFields({ name = "locations" }) {
	const isAdmin = useIsAdmin();
	const readOnly = useReadOnly();
	const { fields, append, remove } = useFieldArray({ name });
	const rows = useWatch({ name });
	const hostAuthRequest = useWatch({ name: "npmproAuthRequest" });
	const [certificateId, npmproDnsChallenge] = useWatch({ name: ["certificateId", "npmproDnsChallenge"] });
	const { data: ownCertificates } = useCertificates();
	const { certificates: keptCertificates } = useKeptObjects();
	const certificates = withKeptCertificates(ownCertificates, keptCertificates);
	// the documented controlled field array: the keys of fields with the current values of the rows (useWatch may
	// still hold the list before an append or a removal)
	const controlledFields = fields.map((field, index) => ({ ...field, ...rows?.[index] }));
	const { getFieldState } = useFormContext();
	const formState = useFormState({ name });
	const { isSubmitted } = formState;
	const { afterRemove, recheckRows } = useListRecheck(name);
	const [advVisible, setAdvVisible] = useState([]);
	const [expanded, setExpanded] = useState([]);
	const [filter, setFilter] = useState("");
	const scrollToKey = useRef(null);
	const added = useRef(false);
	// the card element of each row, by row key
	const cards = useRef(new Map());

	// the row Add appended: open it (its key exists once useFieldArray rendered it)
	useLayoutEffect(() => {
		if (!added.current) return;
		added.current = false;
		const key = fields.at(-1)?.id;
		scrollToKey.current = key;
		setExpanded((list) => [...list, key]);
	}, [fields]);

	// then, once it renders open, scroll it into view
	useLayoutEffect(() => {
		const key = scrollToKey.current;
		if (!(key && expanded.includes(key))) return;
		scrollToKey.current = null;
		cards.current.get(key)?.scrollIntoView({ block: "nearest" });
	}, [expanded]);

	const toggle = (key, list, set) => set(list.includes(key) ? list.filter((i) => i !== key) : [...list, key]);
	// after a refused save a row with an error is open and not filtered away, so its error can be seen
	const forcedOpen = (index) => isSubmitted && Boolean(getFieldState(`${name}.${index}`, formState).error);

	const handleAdd = () => {
		added.current = true;
		append(newLocation(), { shouldFocus: false });
		setFilter("");
	};

	const handleRemove = (index) => {
		remove(index);
		afterRemove();
	};

	const matchesFilter = (row) =>
		`${locationLabel(row)} ${forwardSummary(row)}`.toLowerCase().includes(filter.trim().toLowerCase());

	if (fields.length === 0) {
		if (readOnly) {
			return (
				<div className="my-3 text-center text-muted-foreground">
					<T id="location.none" />
				</div>
			);
		}
		return (
			<div className="text-center">
				<Button className="my-3" onClick={handleAdd}>
					<T id="action.add-location" />
				</Button>
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center gap-2">
				<InputGroup className="flex-1">
					<InputGroupAddon>
						<SearchIcon aria-hidden="true" />
					</InputGroupAddon>
					<InputGroupInput
						type="text"
						autoComplete="off"
						placeholder={intl.formatMessage({ id: "location.filter" })}
						aria-label={intl.formatMessage({ id: "location.filter" })}
						value={filter}
						onChange={(e) => setFilter(e.target.value)}
						onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
					/>
					<InputGroupAddon align="inline-end">
						<TapTooltip content={intl.formatMessage({ id: "tooltip.filter-clear" })} tap={false}>
							<InputGroupButton
								size="icon-xs"
								aria-label={intl.formatMessage({ id: "action.clear" })}
								onClick={() => setFilter("")}
							>
								<XIcon aria-hidden="true" />
							</InputGroupButton>
						</TapTooltip>
					</InputGroupAddon>
				</InputGroup>
				{readOnly ? null : (
					<Button onClick={handleAdd}>
						<PlusIcon data-icon="inline-start" aria-hidden="true" />
						<T id="action.add-location" />
					</Button>
				)}
			</div>
			{!controlledFields.some(matchesFilter) && (
				<div className="my-3 text-center text-muted-foreground">
					<T id="empty-search" />
				</div>
			)}
			{controlledFields.map((field, index) => (
				<LocationRow
					key={field.id}
					name={name}
					index={index}
					rowKey={field.id}
					row={field}
					hostAuthRequest={hostAuthRequest}
					acmeNotice={acmeRenewalNotice(field, { certificateId, npmproDnsChallenge }, certificates)}
					isAdmin={isAdmin}
					readOnly={readOnly}
					open={expanded.includes(field.id) || forcedOpen(index)}
					hidden={!matchesFilter(field) && !forcedOpen(index)}
					advOpen={advVisible.includes(field.id) || (readOnly && Boolean(field.advancedConfig?.trim()))}
					onToggle={() => toggle(field.id, expanded, setExpanded)}
					onToggleAdv={() => toggle(field.id, advVisible, setAdvVisible)}
					onRemove={() => handleRemove(index)}
					recheckPaths={() => recheckRows("path")}
					cardRef={(node) => {
						if (node) cards.current.set(field.id, node);
						else cards.current.delete(field.id);
					}}
				/>
			))}
		</div>
	);
}
