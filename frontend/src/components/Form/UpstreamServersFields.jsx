import { PlusIcon, XIcon } from "lucide-react";
import { useFieldArray, useFormContext, useWatch } from "react-hook-form";
import { DESTRUCTIVE_TEXT } from "src/components/Button";
import { Badge } from "src/components/ui/badge";
import { Button } from "src/components/ui/button";
import { intl, T } from "src/locale";
import { applyChanges } from "src/modules/HookForm";
import { optionField } from "src/modules/ProxyOptions";
import {
	HASH_KEYS,
	HTTP_METHODS,
	lbResetWithoutServers,
	MAX_EXTRA_SERVERS,
	newServer,
	STREAM_METHODS,
	serverBadges,
	serversBlocked,
} from "src/modules/UpstreamServers";
import { FieldMessage } from "./FieldMessage";
import { SelectField, TextField } from "./FormField";
import { useFieldError, useListRecheck, useReadOnly, useRecheckDependent } from "./HookForm";
import { ServerOptionsMenu, useServerOptionError } from "./ServerOptionsMenu";

// the columns of the forward row and of every server row (scheme, host, port, buttons): the fixed last column holds
// the menu and the remove button, so host and port line up in both
export const SERVER_GRID = "grid items-start gap-3 sm:grid-cols-[8rem_1fr_7rem_4.5rem]";
// a stream's forward row has no scheme: host, port, buttons (its server rows start at the left edge)
export const STREAM_SERVER_GRID = "grid items-start gap-3 sm:grid-cols-[1fr_7rem_4.5rem]";
// a server row's field: its label only for screen readers from sm up (the forward row's labels name the columns), so
// the input sits level with the row's buttons
const ROW_FIELD = "mb-0 sm:[&>[data-slot=field-label]]:sr-only";
// the example in the host field of the forward row and of every server row: a name and an IP address
export const HOST_EXAMPLE = "example.com, 192.168.1.10";
// the badges and option errors of a server start under its host field (past the scheme column and the gap)
const NOTES_INDENT = "flex flex-col gap-1 sm:ps-[calc(8rem+0.75rem)]";
const STREAM_NOTES = "flex flex-col gap-1";

// the form paths of one server's options: the first server's on the owner, a row's inside the list
export const firstServerNames = (base) => ({
	weight: optionField(base, "npmproLbWeight"),
	maxFails: optionField(base, "npmproLbMaxFails"),
	failTimeout: optionField(base, "npmproLbFailTimeout"),
	backup: optionField(base, "npmproLbBackup"),
	down: optionField(base, "npmproLbDown"),
});

/**
 * Re-checks the messages that depend on which servers are active: the method's (backup with IP hash, no active
 * server with extra servers) and the first server's Backup and Down (no active server with it alone), and the forward
 * port's (a stream group needs a first port). For a change of a Backup or Down switch and of the list.
 *
 * @param   {string}   [base]                the owner's path, "" for the host
 * @param   {"http"|"stream"} [kind]
 * @returns {Function} () => void
 */
export function useRecheckActive(base = "", kind = "http") {
	const method = useRecheckDependent(optionField(base, "npmproLbMethod"));
	const backup = useRecheckDependent(optionField(base, "npmproLbBackup"));
	const down = useRecheckDependent(optionField(base, "npmproLbDown"));
	const port = useRecheckDependent(optionField(base, kind === "stream" ? "forwardingPort" : "forwardPort"));
	return () => {
		method();
		backup();
		down();
		port();
	};
}

/** the id of a server's option message: "host" or a location's key for the first server, then the row's number */
export const optionErrorId = (suffix) => `serverOptionsError-${suffix}`;

const rowNames = (path) => ({
	weight: `${path}.weight`,
	maxFails: `${path}.maxFails`,
	failTimeout: `${path}.failTimeout`,
	backup: `${path}.backup`,
	down: `${path}.down`,
});

/**
 * The small labels of a server whose options differ from the defaults
 *
 * @param {Object} props
 * @param {Object} props.server  the server's current values (weight, maxFails, failTimeout, backup, down)
 */
function ServerBadges({ server }) {
	const badges = serverBadges(server);
	if (badges.length === 0) return null;
	return (
		<div className="flex flex-wrap gap-1.5">
			{badges.map((badge) => (
				<Badge key={badge.id} variant="secondary">
					<T id={badge.id} data={badge.values} />
				</Badge>
			))}
		</div>
	);
}

/**
 * The first server's options as the form holds them now
 *
 * @param   {string} [base]  the owner's path, "" for the host
 * @returns {Object} { weight, maxFails, failTimeout, backup, down }
 */
export function useFirstServer(base = "") {
	const names = firstServerNames(base);
	const [weight, maxFails, failTimeout, backup, down] = useWatch({
		name: [names.weight, names.maxFails, names.failTimeout, names.backup, names.down],
	});
	return { weight, maxFails, failTimeout, backup, down };
}

/**
 * The badges of the first server and its option error (also no active server, with the first server alone), under
 * the forward row. A blocked owner shows them too while an option differs: the message asks to set it back.
 *
 * @param {Object}      props
 * @param {Object}      props.server   useFirstServer
 * @param {string|null} props.error    useServerOptionError of the first server
 * @param {string}      props.errorId  the message's id (the options button is described by it)
 * @param {"http"|"stream"} [props.kind]
 */
export function FirstServerNotes({ server, error, errorId, kind = "http" }) {
	if (serverBadges(server).length === 0 && !error) return null;
	return (
		<div className={`mt-1 ${kind === "stream" ? STREAM_NOTES : NOTES_INDENT}`}>
			<ServerBadges server={server} />
			{error ? <FieldMessage id={errorId}>{error}</FieldMessage> : null}
		</div>
	);
}

function ServerRow({ path, index, idSuffix, kind, onRemove, onActiveChange, recheckHosts }) {
	const readOnly = useReadOnly();
	const names = rowNames(path);
	const server = useWatch({ name: path });
	const optionError = useServerOptionError(names);
	// the port is part of the duplicate check, whose message sits on the host
	const recheckHost = useRecheckDependent(`${path}.host`);
	// a stream row's port message ("needs a port") can show before the port is typed: typing clears it at once, so the
	// row does not shrink under a click when the port is left
	const recheckPort = useRecheckDependent(`${path}.port`);
	const suffix = `${idSuffix ? `${idSuffix}-` : ""}${index}`;
	const errorId = optionErrorId(suffix);
	// the first server is the forward row: the extra rows count from 2
	const number = { number: index + 2 };
	const stream = kind === "stream";
	return (
		<div className="flex flex-col gap-1 max-sm:rounded-lg max-sm:border max-sm:p-3">
			<div className={stream ? STREAM_SERVER_GRID : SERVER_GRID}>
				{stream ? null : <div className="hidden sm:block" aria-hidden="true" />}
				<TextField
					name={`${path}.host`}
					id={`serverHost-${suffix}`}
					label={<T id="upstream.server-host.row" data={number} />}
					className={ROW_FIELD}
					type="text"
					placeholder={intl.formatMessage({ id: "form.example" }, { example: HOST_EXAMPLE })}
					registerOptions={{ onChange: recheckHosts }}
				/>
				<TextField
					name={`${path}.port`}
					id={`serverPort-${suffix}`}
					label={<T id="upstream.server-port.row" data={number} />}
					className={ROW_FIELD}
					type="text"
					inputMode="numeric"
					placeholder={intl.formatMessage({ id: "form.example" }, { example: "8081" })}
					registerOptions={{
						onChange: () => {
							recheckPort();
							recheckHost();
							recheckHosts();
						},
					}}
				/>
				<div className="flex gap-1">
					<ServerOptionsMenu
						names={names}
						label={intl.formatMessage({ id: "upstream.server-options.row" }, number)}
						idSuffix={suffix}
						errorId={optionError ? errorId : undefined}
						onActiveChange={onActiveChange}
					/>
					{readOnly ? null : (
						<Button
							type="button"
							variant="ghost"
							size="icon"
							className={DESTRUCTIVE_TEXT}
							aria-label={intl.formatMessage({ id: "upstream.remove-server.row" }, number)}
							title={intl.formatMessage({ id: "upstream.remove-server.row" }, number)}
							onClick={onRemove}
						>
							<XIcon aria-hidden="true" />
						</Button>
					)}
				</div>
			</div>
			<div className={stream ? STREAM_NOTES : NOTES_INDENT}>
				{server ? <ServerBadges server={server} /> : null}
				{optionError ? <FieldMessage id={errorId}>{optionError}</FieldMessage> : null}
			</div>
		</div>
	);
}

/**
 * The extra servers of a proxy host, location or stream (the first server stays in the forward row), the balancing
 * method (shown without servers only to take back a non-default one or to show its error), the hash key (HTTP, method
 * hash) and the passive health note. Add server is hidden when the owner cannot take servers (serversBlocked), in a
 * view-only window and at the limit.
 *
 * @param {Object} props
 * @param {string} [props.base]      the owner's path ("locations.2"), "" for the host
 * @param {string} [props.idSuffix]  the owner's key, "" for the host
 * @param {"http"|"stream"} [props.kind]
 */
export function UpstreamServersFields({ base = "", idSuffix = "", kind = "http" }) {
	const { getValues, setValue } = useFormContext();
	const readOnly = useReadOnly();
	const name = optionField(base, "npmproServers");
	const { fields, append, remove } = useFieldArray({ name });
	const { afterRemove, recheckRows } = useListRecheck(name);
	// the messages of the method and of the first server's switches depend on the servers' switches and on the list
	const recheckActive = useRecheckActive(base, kind);
	const methodError = useFieldError(optionField(base, "npmproLbMethod"));
	const hostName = kind === "stream" ? "forwardingHost" : "forwardHost";
	const portName = kind === "stream" ? "forwardingPort" : "forwardPort";
	const [scheme, host, port, method] = useWatch({
		name: [
			optionField(base, "forwardScheme"),
			optionField(base, hostName),
			optionField(base, portName),
			optionField(base, "npmproLbMethod"),
		],
	});
	const blocked = serversBlocked({ scheme, host, port }, kind) !== null;
	const methods = kind === "stream" ? STREAM_METHODS : HTTP_METHODS;
	const canAdd = !(blocked || readOnly || fields.length >= MAX_EXTRA_SERVERS);
	const id = (field) => (idSuffix ? `${field}-${idSuffix}` : field);

	// without extra servers the method shows only to take back one that is not round robin (an owner that cannot take
	// servers, a host made through the API) or to show its message
	const showMethod = fields.length > 0 || method !== "round_robin" || Boolean(methodError);
	if (fields.length === 0 && !canAdd && !showMethod) return null;
	return (
		<div className="mb-3 flex flex-col gap-3">
			{fields.map((field, index) => (
				<ServerRow
					key={field.id}
					path={`${name}.${index}`}
					index={index}
					idSuffix={idSuffix}
					kind={kind}
					onActiveChange={recheckActive}
					recheckHosts={() => recheckRows("host")}
					onRemove={() => {
						remove(index);
						// a method balances nothing on the first server alone: the last row takes it back to round robin
						if (fields.length === 1) {
							applyChanges(setValue, lbResetWithoutServers(base ? getValues(base) : getValues()), base);
						}
						afterRemove();
						recheckActive();
					}}
				/>
			))}
			{canAdd ? (
				<Button
					type="button"
					variant="outline"
					size="sm"
					className="self-start"
					onClick={() => {
						append(newServer());
						recheckActive();
					}}
				>
					<PlusIcon data-icon="inline-start" aria-hidden="true" />
					<T id="upstream.add-server" />
				</Button>
			) : null}
			{showMethod ? (
				<div className="grid items-start gap-3 sm:grid-cols-2">
					<SelectField
						name={optionField(base, "npmproLbMethod")}
						id={id("npmproLbMethod")}
						label={<T id="upstream.method" />}
						className="mb-0"
						registerOptions={{
							onChange: (event) => {
								// the hash key has a value as soon as the method needs one
								const keyName = optionField(base, "npmproLbHashKey");
								if (event.target.value === "hash" && kind === "http" && !getValues(keyName)) {
									setValue(keyName, "$remote_addr", { shouldDirty: true });
								}
							},
						}}
					>
						{methods.map((entry) => (
							<option key={entry.value} value={entry.value}>
								{intl.formatMessage({ id: entry.labelId })}
							</option>
						))}
					</SelectField>
					{kind === "http" && method === "hash" ? (
						<SelectField
							name={optionField(base, "npmproLbHashKey")}
							id={id("npmproLbHashKey")}
							label={<T id="upstream.hash-key" />}
							className="mb-0"
						>
							{HASH_KEYS.map((entry) => (
								<option key={entry.value} value={entry.value}>
									{intl.formatMessage({ id: entry.labelId })}
								</option>
							))}
						</SelectField>
					) : null}
				</div>
			) : null}
			{fields.length > 0 && !blocked ? (
				<p className="text-muted-foreground text-xs">
					<T id="upstream.passive-health" />
				</p>
			) : null}
		</div>
	);
}
