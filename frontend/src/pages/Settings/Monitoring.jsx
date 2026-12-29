import { ExternalLink, Lock } from "lucide-react";
import { useSyncExternalStore } from "react";
import { useFormContext, useFormState, useWatch } from "react-hook-form";
import { FormField, HookForm, SettingLineNote, SwitchField, useAppForm, useFieldError } from "src/components";
import { Checkbox } from "src/components/ui/checkbox";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "src/components/ui/input-group";
import { Label } from "src/components/ui/label";
import { useMonitoringSettings, useRuntimeSettings, useSaveLogsAndMonitoring, useUser } from "src/hooks";
import { intl, T } from "src/locale";
import { showDeleteConfirmModal } from "src/modals";
import { LIVE_LOG_HISTORY } from "src/modules/Monitoring";
import { GROUP_KEYS } from "src/modules/RuntimeSettings";
import {
	KEEP_DAYS,
	lockedIn,
	monitoringConfirmKey,
	monitoringRequest,
	monitoringValidate,
	monitoringValues,
	RETENTION,
	ROTATIONS,
	VISITORS_CAP,
} from "src/modules/SettingsForms";
import { validations } from "src/modules/Validations";
import { showObjectSuccess } from "src/notifications";
import { LockedBadge } from "./Authentication/LockedBadge";
import { RuntimeNumber, RuntimeSelect, RuntimeSwitch } from "./Runtime/fields";
import {
	Part,
	RestartPendingAlert,
	RuntimeContext,
	reportSaveError,
	runtimeContextOf,
	useRuntimeSection,
	useSaveError,
} from "./Runtime/RuntimeSection";
import { SaveBar } from "./SaveBar";
import { SettingsForm } from "./SettingsForm";
import { SettingsHeading } from "./SettingsHeading";
import { SettingsLead } from "./SettingsLead";
import { StatusAlert } from "./StatusAlert";

const EDITABLE = [
	"traffic_enabled",
	"retention_days",
	"show_ips",
	"unique_visitors",
	"visitors_cap",
	"live_log_history",
	"hide_local",
	"hide_tailscale",
];
const LOG_FORMATS = ["classic", "json"];
const ANONYMIZE_LEVELS = ["off", "1", "2", "3"];

function Heading() {
	return <SettingsHeading titleId="settings.monitoring" />;
}

function SaveButton({ allLocked }) {
	const { isDirty } = useFormState();
	return <SaveBar disabled={allLocked || !isDirty} reasonId={allLocked ? "settings.save.all-locked" : undefined} />;
}

// the log files card (write, format, TLS handshake log, rotations): the logs runtime group, saved with its own request
function LogFields() {
	// GoAccess reads the format it started with, so a change needs a restart while it runs (a GOA env lock holds
	// the env value, so GOA=false shows no note)
	const goaccessOn = useWatch({ name: "goaccess" });
	// the PROXY protocol lock is its own reason: no "needs Write log files" note under it
	const { reasonOf } = useRuntimeSection();
	// written next to the other log files: off and not switchable while Write log files is off
	const writeLogFiles = useWatch({ name: "writeLogFiles" });
	const logFormat = useWatch({ name: "logFormat" });
	return (
		<Part
			titleId="settings.logs.files"
			infoId="settings.logs.files.description"
			keys={["writeLogFiles", "logFormat", "tlsHandshakeLog", "logRotations"]}
		>
			<RuntimeSwitch
				name="writeLogFiles"
				label={<T id="settings.logs.write" />}
				hint={<T id="settings.logs.write.hint" />}
			/>
			<RuntimeSelect
				name="logFormat"
				label={<T id="settings.logs.format" />}
				hint={<T id="settings.logs.format.hint" />}
				info={<T id="settings.logs.format.info" />}
				options={LOG_FORMATS.map((value) => ({
					value,
					label: intl.formatMessage({ id: `settings.logs.format.${value}` }),
				}))}
			/>
			{logFormat === "classic" ? (
				<SettingLineNote className="text-sm text-muted-foreground">
					<T id="settings.logs.format.crowdsec-json" />
				</SettingLineNote>
			) : null}
			{goaccessOn ? (
				<SettingLineNote className="text-sm text-muted-foreground">
					<T id="settings.logs.format.goaccess-restart" />
				</SettingLineNote>
			) : null}
			<RuntimeSwitch
				name="tlsHandshakeLog"
				label={<T id="settings.logs.tls-handshake" />}
				hint={<T id="settings.logs.tls-handshake.hint" />}
				info={<T id="settings.logs.tls-handshake.info" />}
				forcedOff={!writeLogFiles}
			/>
			{writeLogFiles || reasonOf("tlsHandshakeLog") === "proxy-protocol" ? null : (
				<SettingLineNote className="text-sm text-muted-foreground">
					<T id="settings.logs.tls-handshake.needs-files" />
				</SettingLineNote>
			)}
			<RuntimeNumber
				name="logRotations"
				label={<T id="settings.logs.rotations" />}
				hint={<T id="settings.logs.rotations.hint" data={ROTATIONS} />}
				{...ROTATIONS}
			/>
		</Part>
	);
}

// the GoAccess options (GOACLA flags), shown while the report is switched on or GOA is set by env
function GoAccessOptions() {
	const anonymize = ANONYMIZE_LEVELS.map((value) => ({
		value,
		label: intl.formatMessage({ id: `settings.logs.goaccess.anonymize.${value}` }),
	}));
	return (
		<>
			<RuntimeNumber
				name="goaccessKeepDays"
				label={<T id="settings.logs.goaccess.keep-days" />}
				hint={<T id="settings.logs.goaccess.keep-days.hint" data={KEEP_DAYS} />}
				unit={<T id="settings.monitoring.retention.days" />}
				{...KEEP_DAYS}
			/>
			<RuntimeSelect
				name="goaccessAnonymize"
				label={<T id="settings.logs.goaccess.anonymize" />}
				hint={<T id="settings.logs.goaccess.anonymize.hint" />}
				options={anonymize}
			/>
			<RuntimeSwitch
				name="goaccessDropQueryStrings"
				label={<T id="settings.logs.goaccess.drop-query-strings" />}
				hint={<T id="settings.logs.goaccess.drop-query-strings.hint" />}
			/>
			<RuntimeSwitch
				name="goaccessRealOs"
				label={<T id="settings.logs.goaccess.real-os" />}
				hint={<T id="settings.logs.goaccess.real-os.hint" />}
			/>
			<RuntimeSwitch
				name="goaccessResolveHosts"
				label={<T id="settings.logs.goaccess.resolve-hosts" />}
				hint={<T id="settings.logs.goaccess.resolve-hosts.hint" />}
			/>
		</>
	);
}

const GOACCESS_KEYS = [
	"goaccess",
	"goaccessKeepDays",
	"goaccessAnonymize",
	"goaccessDropQueryStrings",
	"goaccessRealOs",
	"goaccessResolveHosts",
];

// GoAccess is its own tool with its own report, applied after a restart; the report link shows while it runs
function GoAccessFields() {
	const { data: user } = useUser("me");
	const goaccess = useWatch({ name: "goaccess" });
	const { isLocked } = useRuntimeSection();
	return (
		<Part
			titleId="settings.logs.goaccess.title"
			infoId="settings.logs.goaccess.title.description"
			keys={GOACCESS_KEYS}
		>
			<RuntimeSwitch
				name="goaccess"
				label={<T id="settings.logs.goaccess" />}
				hint={<T id="settings.logs.goaccess.hint" />}
			/>
			{goaccess || isLocked("goaccess") ? <GoAccessOptions /> : null}
			{user?.goaccess ? (
				<SettingLineNote>
					<a
						href="/goaccess"
						target="_blank"
						rel="noopener noreferrer"
						className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
					>
						<ExternalLink className="size-4" aria-hidden="true" />
						<T id="settings.logs.goaccess.open" />
					</a>
				</SettingLineNote>
			) : null}
		</Part>
	);
}

/**
 * The "Also delete the stored statistics" choice of one confirm dialog, shared by its checkbox and its button label
 * (both rendered inside the modal) and read by onConfirm
 */
const createDeleteChoice = () => {
	let value = false;
	const listeners = new Set();
	return {
		get: () => value,
		set: (next) => {
			value = next;
			for (const listener of listeners) listener();
		},
		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
};

const useDeleteChoice = (choice) => useSyncExternalStore(choice.subscribe, choice.get);

/**
 * Confirm dialog body for switching traffic statistics off: what stays stored, what the other switches delete, and
 * the unticked "Also delete the stored statistics" checkbox
 */
function TrafficOffConfirm({ days, ipsOff, visitorsOff, choice }) {
	const checked = useDeleteChoice(choice);
	return (
		<>
			<T id="settings.monitoring.traffic.confirm.body" data={{ days }} />
			{ipsOff || visitorsOff ? (
				<>
					<div className="mt-2">
						<T id="settings.monitoring.traffic.confirm.also" />
					</div>
					<ul className="mt-2 list-disc ps-5 text-left">
						{ipsOff ? (
							<li>
								<T id="settings.monitoring.show-ips.confirm.item" />
							</li>
						) : null}
						{visitorsOff ? (
							<li>
								<T id="settings.monitoring.unique-visitors.confirm.item" />
							</li>
						) : null}
					</ul>
				</>
			) : null}
			<Label className="mt-3 flex items-center gap-2">
				<Checkbox checked={checked} onCheckedChange={(value) => choice.set(value === true)} />
				<T id="settings.monitoring.traffic.confirm.delete" />
			</Label>
		</>
	);
}

// "Turn off and delete" when anything is deleted, "Turn off" when traffic statistics only go off and are kept
function TrafficOffLabel({ choice, deletesOther }) {
	const deleting = useDeleteChoice(choice) || deletesOther;
	return (
		<T
			id={deleting ? "settings.monitoring.show-ips.confirm.button" : "settings.monitoring.traffic.confirm.button"}
		/>
	);
}

// the dialog body when only visitor IPs and/or unique visitors are switched off
function DataOffConfirm({ ipsOff, visitorsOff, confirmKey }) {
	if (!(ipsOff && visitorsOff)) return <T id={`${confirmKey}.confirm.body`} />;
	return (
		<>
			<T id="settings.monitoring.both-off.confirm.body" />
			<ul className="mt-2 list-disc ps-5 text-left">
				<li>
					<T id="settings.monitoring.show-ips.confirm.item" />
				</li>
				<li>
					<T id="settings.monitoring.unique-visitors.confirm.item" />
				</li>
			</ul>
		</>
	);
}

/**
 * A number of the traffic statistics as an inline line of the form layer's FormField: the name with its lock badge,
 * the hint, the input (with an optional unit) on the right and its error
 */
function StatisticsNumber({ name, id, labelId, hint, range, unit, isLocked, envOf }) {
	const { register } = useFormContext();
	const error = useFieldError(name);
	return (
		<FormField
			id={id}
			line="inline"
			label={<T id={labelId} />}
			badges={isLocked(name) ? <LockedBadge env={envOf(name)} /> : null}
			hint={hint}
			error={error}
		>
			{(control) => (
				<InputGroup>
					<InputGroupInput
						{...register(name)}
						{...control}
						aria-invalid={error ? true : undefined}
						type="number"
						inputMode="numeric"
						min={range.min}
						max={range.max}
						step={1}
						disabled={isLocked(name)}
					/>
					{unit ? (
						<InputGroupAddon align="inline-end">
							<InputGroupText>{unit}</InputGroupText>
						</InputGroupAddon>
					) : null}
				</InputGroup>
			)}
		</FormField>
	);
}

function Fields({ data, isLocked, envOf }) {
	const { register, clearErrors } = useFormContext();
	const uniqueVisitors = useWatch({ name: "uniqueVisitors" });
	const hideLocal = useWatch({ name: "hideLocal" });
	const lock = (key) => (isLocked(key) ? <LockedBadge env={envOf(key)} /> : null);
	return (
		<>
			<Part
				titleId="settings.monitoring.statistics"
				infoId="settings.monitoring.statistics.description"
				keys={["trafficEnabled", "retentionDays", "showIps", "uniqueVisitors", "visitorsCap"]}
				settings={data}
			>
				<SwitchField
					line
					{...register("trafficEnabled")}
					id="monitoring-traffic-enabled"
					label={<T id="settings.monitoring.traffic" />}
					badges={lock("trafficEnabled")}
					hint={<T id="settings.monitoring.traffic.hint" />}
					disabled={isLocked("trafficEnabled")}
				/>
				<StatisticsNumber
					name="retentionDays"
					id="monitoring-retention-days"
					labelId="settings.monitoring.retention"
					hint={<T id="settings.monitoring.retention.hint" data={RETENTION} />}
					range={RETENTION}
					unit={<T id="settings.monitoring.retention.days" />}
					isLocked={isLocked}
					envOf={envOf}
				/>
				<SwitchField
					line
					{...register("showIps")}
					id="monitoring-show-ips"
					label={<T id="settings.monitoring.show-ips" />}
					badges={lock("showIps")}
					hint={<T id="settings.monitoring.show-ips.hint" />}
					disabled={isLocked("showIps")}
				/>
				<SwitchField
					line
					{...register("uniqueVisitors", {
						// the cap is hidden while unique visitors are off: its message goes with it
						onChange: (event) => {
							if (!event.target.checked) clearErrors("visitorsCap");
						},
					})}
					id="monitoring-unique-visitors"
					label={<T id="settings.monitoring.unique-visitors" />}
					badges={lock("uniqueVisitors")}
					hint={<T id="settings.monitoring.unique-visitors.hint" />}
					disabled={isLocked("uniqueVisitors")}
				/>
				{uniqueVisitors ? (
					<StatisticsNumber
						name="visitorsCap"
						id="monitoring-visitors-cap"
						labelId="settings.monitoring.visitors-cap"
						hint={<T id="settings.monitoring.visitors-cap.hint" data={VISITORS_CAP} />}
						range={VISITORS_CAP}
						isLocked={isLocked}
						envOf={envOf}
					/>
				) : null}
			</Part>
			<Part
				titleId="settings.monitoring.local"
				infoId="settings.monitoring.local.description"
				keys={["hideLocal", "hideTailscale"]}
				settings={data}
			>
				<SwitchField
					line
					{...register("hideLocal")}
					id="monitoring-hide-local"
					label={<T id="settings.monitoring.hide-local" />}
					badges={lock("hideLocal")}
					hint={<T id="settings.monitoring.hide-local.hint" />}
					disabled={isLocked("hideLocal")}
				/>
				<SwitchField
					line
					{...register("hideTailscale")}
					id="monitoring-hide-tailscale"
					label={<T id="settings.monitoring.hide-tailscale" />}
					badges={lock("hideTailscale")}
					hint={<T id="settings.monitoring.hide-tailscale.hint" />}
					// without effect while the first switch is off: greyed out, the saved value stays
					disabled={isLocked("hideTailscale") || !hideLocal}
				/>
			</Part>
			<Part
				titleId="settings.monitoring.live-log"
				infoId="settings.monitoring.live-log.description"
				keys={["liveLogHistory"]}
				settings={data}
			>
				<StatisticsNumber
					name="liveLogHistory"
					id="monitoring-live-log-history"
					labelId="settings.monitoring.live-log.history"
					hint={<T id="settings.monitoring.live-log.history.hint" data={LIVE_LOG_HISTORY} />}
					range={LIVE_LOG_HISTORY}
					unit={<T id="settings.monitoring.live-log.history.lines" />}
					isLocked={isLocked}
					envOf={envOf}
				/>
			</Part>
		</>
	);
}

/**
 * The form of the loaded settings: the saved settings are its values, also after a save or a refetch (new settings
 * replace every field)
 */
function MonitoringForm({ data, logs }) {
	const { mutateAsync: save } = useSaveLogsAndMonitoring();
	const { alert, setErrorMsg } = useSaveError();
	const lockedKeys = data.locked ?? [];
	const isLocked = lockedIn(lockedKeys);
	const logsCtx = runtimeContextOf("logs", logs);
	const allLocked =
		EDITABLE.every((key) => lockedKeys.includes(key)) && GROUP_KEYS.logs.every((key) => logsCtx.isLocked(key));
	const saved = monitoringValues(data, logs);
	const methods = useAppForm({
		defaultValues: saved,
		values: saved,
		keepEdits: false,
		validate: monitoringValidate(validations, logs.locked ?? []),
	});

	const onSubmit = async (values) => {
		setErrorMsg(null);
		const request = monitoringRequest(values, data, logs);
		// nothing to send: no request and no success message
		if (!(request.logs || request.monitoring)) return;
		const report = (err) =>
			reportSaveError("logs", err, {
				setErrorMsg,
				setError: methods.setError,
				lead: err?.logsSaved ? <T id="settings.logs.saved-monitoring-failed" /> : null,
			});
		// the caches (and with them the form) are refreshed only after both parts are saved
		const run = async (deleteStats = false) => {
			await save({
				logs: request.logs,
				monitoring: deleteStats ? { ...request.monitoring, deleteStats } : request.monitoring,
			});
			showObjectSuccess("setting", "saved");
		};
		// switching traffic statistics, visitor IPs or unique visitors off: ask first, once for all of them
		// (visitor IPs and unique visitors delete their stored data, traffic statistics offer to delete theirs); the
		// save ends here, the dialog saves
		const { trafficOff, ipsOff, visitorsOff } = request;
		if (trafficOff || ipsOff || visitorsOff) {
			const key = monitoringConfirmKey(ipsOff, visitorsOff);
			const choice = createDeleteChoice();
			showDeleteConfirmModal({
				title: <T id={trafficOff ? "settings.monitoring.traffic.confirm" : `${key}.confirm`} />,
				children: trafficOff ? (
					<TrafficOffConfirm
						days={data.retentionDays}
						ipsOff={ipsOff}
						visitorsOff={visitorsOff}
						choice={choice}
					/>
				) : (
					<DataOffConfirm ipsOff={ipsOff} visitorsOff={visitorsOff} confirmKey={key} />
				),
				confirmLabel: trafficOff ? (
					<TrafficOffLabel choice={choice} deletesOther={ipsOff || visitorsOff} />
				) : (
					<T id="settings.monitoring.show-ips.confirm.button" />
				),
				// a failure shows in the modal and, like a direct save, inline and on the field
				onConfirm: async () => {
					try {
						await run(choice.get());
					} catch (err) {
						report(err);
						throw err;
					}
				},
				invalidations: [],
			});
			return;
		}
		try {
			await run();
		} catch (err) {
			report(err);
		}
	};

	return (
		<HookForm methods={methods} onSubmit={onSubmit} className="space-y-4">
			<Heading />
			{alert}
			<SettingsLead id="settings.monitoring.intro" />
			{lockedKeys.length > 0 || logsCtx.anyLocked ? (
				<StatusAlert variant="info" icon={Lock} id="settings.authentication.status.locked" />
			) : null}
			<RestartPendingAlert data={logs} />
			<RuntimeContext.Provider value={logsCtx}>
				<LogFields />
				<GoAccessFields />
			</RuntimeContext.Provider>
			<Fields data={data} isLocked={isLocked} envOf={(key) => data.lockedBy?.[key]} />
			<SaveButton allLocked={allLocked} />
		</HookForm>
	);
}

export default function Monitoring() {
	const { data, isPending, error } = useMonitoringSettings();
	const logsQuery = useRuntimeSettings("logs");

	return (
		<SettingsForm
			titleId="settings.monitoring"
			error={error ?? logsQuery.error}
			isPending={isPending || logsQuery.isPending}
		>
			{() => <MonitoringForm data={data} logs={logsQuery.data} />}
		</SettingsForm>
	);
}
