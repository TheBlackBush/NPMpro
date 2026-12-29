import { CircleXIcon, LoaderCircleIcon, PauseIcon, PlayIcon, RadioIcon, RefreshCwIcon } from "lucide-react";
import { StatusBadge } from "src/components";
import { AppSelect } from "src/components/AppSelect";
import { Button } from "src/components/ui/button";
import { Checkbox } from "src/components/ui/checkbox";
import { Input } from "src/components/ui/input";
import { Label } from "src/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "src/components/ui/toggle-group";
import { cn } from "src/lib/utils";
import { intl, T } from "src/locale";
import { closedMessageId, fixedHostOptions, STATUS_CLASSES, sourceUses } from "src/modules/LiveLog";
import { TOGGLE_ON } from "src/modules/ToggleOn";
import { extraText } from "./TrafficToolbar";

const SOURCE_IDS = ["access", "error", "stream", "tls", "backend"];
const SOURCE_LABELS = {
	access: "monitoring.live.source.access",
	error: "monitoring.live.source.error",
	stream: "monitoring.live.source.stream",
	tls: "monitoring.live.source.tls",
	backend: "monitoring.live.source.backend",
};

const CONNECTION = {
	connecting: { icon: LoaderCircleIcon, id: "monitoring.live.connection.connecting", spin: true },
	live: { icon: RadioIcon, id: "monitoring.live.connection.live", spin: false },
	reconnecting: { icon: RefreshCwIcon, id: "monitoring.live.connection.reconnecting", spin: true },
	closed: { icon: CircleXIcon, id: "monitoring.live.connection.closed", spin: false },
};

function Field({ label, htmlFor, className, children }) {
	return (
		<div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
			<Label htmlFor={htmlFor}>{label}</Label>
			{children}
		</div>
	);
}

function Connection({ connection, closedReason, onReconnect }) {
	const { icon: Icon, id, spin } = CONNECTION[connection];
	return (
		<span className="inline-flex flex-wrap items-center gap-2 text-sm">
			<Icon className={cn("size-4 shrink-0", spin && "motion-safe:animate-spin")} aria-hidden="true" />
			<span className="font-medium">
				<T id={id} />
			</span>
			{connection === "closed" ? (
				<>
					<span className="text-muted-foreground">
						<T id={closedMessageId(closedReason)} />
					</span>
					<Button type="button" variant="outline" size="sm" onClick={onReconnect}>
						<RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
						<T id="monitoring.live.reconnect" />
					</Button>
				</>
			) : null}
		</span>
	);
}

/**
 * The controls of the Live log: the filters (any change reopens the stream), then the connection state, Pause,
 * Clear view and the line count. `disabled` is a source that is off: only the Source select stays usable.
 * `hideLocalId` labels the checkbox that hides local lines (null: the settings hide none, so there is no checkbox).
 */
function LiveLogToolbar({
	source,
	onSource,
	sources,
	host,
	onHost,
	hostGroups,
	status,
	onStatus,
	text,
	onSearchChange,
	redact,
	onRedact,
	disabled,
	hideLocal,
	onHideLocal,
	hideLocalId,
	connection,
	closedReason,
	onReconnect,
	paused,
	pending,
	onPause,
	onResume,
	onClear,
	lineCount,
}) {
	const uses = sourceUses(source);
	const sourceOptions = SOURCE_IDS.map((id) => {
		const name = intl.formatMessage({ id: SOURCE_LABELS[id] });
		const off = sources?.find((entry) => entry.id === id)?.available === false;
		return { value: id, label: off ? intl.formatMessage({ id: "monitoring.live.source.off" }, { name }) : name };
	});
	const hostOptions = [
		{ value: "", label: intl.formatMessage({ id: "monitoring.host.all" }) },
		...fixedHostOptions(source).map(({ value, labelKey }) => ({
			value,
			label: intl.formatMessage({ id: labelKey }),
		})),
		...hostGroups.map((group) => ({
			key: group.key,
			label: intl.formatMessage({ id: group.labelKey }),
			options: group.options.map((option) => ({
				value: option.value,
				label: [option.label, extraText(option.extra)].filter(Boolean).join(" "),
			})),
		})),
	];
	return (
		<div className="flex flex-col gap-3 p-4">
			<div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
				<Field label={<T id="monitoring.live.source" />} htmlFor="live-source" className="md:w-48">
					<AppSelect id="live-source" value={source} onValueChange={onSource} options={sourceOptions} />
				</Field>
				{uses.host ? (
					<Field label={<T id="monitoring.host" />} htmlFor="live-host" className="md:w-64">
						<AppSelect
							id="live-host"
							value={host}
							onValueChange={onHost}
							options={hostOptions}
							disabled={disabled}
						/>
					</Field>
				) : null}
				{uses.status ? (
					<Field label={<T id="monitoring.live.status" />} className="md:w-auto">
						<ToggleGroup
							type="multiple"
							variant="outline"
							spacing={0}
							className="max-w-full flex-wrap"
							value={status}
							onValueChange={onStatus}
							disabled={disabled}
							aria-label={intl.formatMessage({ id: "monitoring.live.status" })}
						>
							{STATUS_CLASSES.map((name) => (
								<ToggleGroupItem key={name} value={name} className={TOGGLE_ON}>
									{name === "other" ? <T id="monitoring.live.status.other" /> : name}
								</ToggleGroupItem>
							))}
						</ToggleGroup>
					</Field>
				) : null}
				<Field label={<T id="monitoring.live.search" />} htmlFor="live-search" className="md:w-64">
					<Input
						id="live-search"
						type="search"
						value={text}
						onChange={(event) => onSearchChange(event.target.value)}
						placeholder={intl.formatMessage({ id: "monitoring.live.search" })}
						maxLength={200}
						disabled={disabled}
					/>
				</Field>
				{uses.host ? (
					<div className="flex items-center gap-2 md:pb-1.5">
						<Checkbox
							id="live-redact"
							checked={redact}
							onCheckedChange={(next) => onRedact(next === true)}
							disabled={disabled}
						/>
						<Label htmlFor="live-redact">
							<T id="monitoring.live.redact" />
						</Label>
					</div>
				) : null}
				{hideLocalId ? (
					<div className="flex items-center gap-2 md:pb-1.5">
						<Checkbox
							id="live-hide-local"
							checked={hideLocal}
							onCheckedChange={(next) => onHideLocal(next === true)}
						/>
						<Label htmlFor="live-hide-local">
							<T id={hideLocalId} />
						</Label>
					</div>
				) : null}
			</div>
			<div className="flex flex-wrap items-center gap-2">
				{disabled ? null : (
					<Connection connection={connection} closedReason={closedReason} onReconnect={onReconnect} />
				)}
				{paused ? (
					<StatusBadge tone="warning" dot={false}>
						<T id="monitoring.live.paused" />
					</StatusBadge>
				) : null}
				{paused ? (
					<Button type="button" size="sm" onClick={onResume} disabled={disabled}>
						<PlayIcon data-icon="inline-start" aria-hidden="true" />
						<T id="monitoring.live.resume" data={{ count: pending }} />
					</Button>
				) : (
					<Button type="button" variant="outline" size="sm" onClick={onPause} disabled={disabled}>
						<PauseIcon data-icon="inline-start" aria-hidden="true" />
						<T id="monitoring.live.pause" />
					</Button>
				)}
				<Button type="button" variant="outline" size="sm" onClick={onClear} disabled={disabled}>
					<T id="monitoring.live.clear" />
				</Button>
				<span className="text-sm text-muted-foreground md:ms-auto">
					<T id="monitoring.live.count" data={{ count: lineCount }} />
				</span>
			</div>
		</div>
	);
}

export { LiveLogToolbar };
