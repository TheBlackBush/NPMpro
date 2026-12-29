import { networkClass } from "../network-class.js";

const ADMIN_UI = "npmpro";
// error and TLS lines name the client as `, client: <address>`; a UDP stream error as `, udp client: <address>`
const CLIENT = /, (?:udp )?client: (?<ip>[^\s,]+)/gu;
// the one message that names it without a colon, right after the connection number (so no text of a client matches)
const CLOSED_CLIENT = /^\S+ \S+ \[\w+\] \d+#\d+: \*\d+ client (?<ip>\S+) closed keepalive connection/u;
// nginx cuts an error line at 2048 bytes: from about here on, its own client field may be missing
const ERROR_LINE_CUT = 1990;

/**
 * @param   {number}  status
 * @returns {"2xx"|"3xx"|"4xx"|"5xx"|"other"}
 */
const statusClass = (status) => {
	const first = Math.floor(status / 100);
	return first >= 2 && first <= 5 ? `${first}xx` : "other";
};

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

// error and TLS lines name the virtual host as `server: <name>` and `host: "<name>[:port]"`
const namesMatcher = (hostNames) => {
	const names = (hostNames ?? []).filter((name) => typeof name === "string" && name !== "").map(escapeRegExp);
	if (names.length === 0) {
		return () => false;
	}
	const any = names.join("|");
	const pattern = new RegExp(`server: (?:${any})(?![^\\s,])|host: "(?:${any})(?::\\d+)?"`, "iu");
	return (raw) => pattern.test(raw);
};

const hostRule = ({ source, host, hostNames }) => {
	if (source === "error" || source === "tls") {
		if (host === undefined) {
			return () => true;
		}
		const matches = namesMatcher(hostNames);
		return (entry) => matches(entry.raw);
	}
	const key = source === "stream" ? "streamId" : "hostId";
	if (host === undefined) {
		return (entry) => !entry.fields || entry.fields[key] !== ADMIN_UI;
	}
	return (entry) => entry.fields?.[key] === host;
};

const statusRule = (status) => {
	if (!status || status.length === 0) {
		return () => true;
	}
	return (entry) => entry.fields !== undefined && status.includes(statusClass(entry.fields.status));
};

/**
 * The filter of one stream subscriber. It runs on the cleaned and redacted line, so the text filter never sees
 * a value that the redaction hid.
 *
 * @param   {Object}    options
 * @param   {string}    options.source
 * @param   {string}    [options.host]       a host key, `default` or `npmpro`
 * @param   {string[]}  [options.hostNames]  the domain names of the host (error and TLS sources)
 * @param   {string[]}  [options.status]     status classes (access and stream)
 * @param   {string}    [options.q]
 * @returns {(entry: {raw: string, fields?: Object}) => boolean}
 */
const createLineFilter = ({ source, host, hostNames, status, q }) => {
	const byHost = hostRule({ source, host, hostNames });
	const byStatus = statusRule(status);
	const needle = q ? q.toLowerCase() : "";
	return (entry) => byHost(entry) && byStatus(entry) && (needle === "" || entry.raw.toLowerCase().includes(needle));
};

/**
 * The classes (lib/network-class.js) of the clients a line names; empty when it names none.
 *
 * An error line can hold text of the client (a path with ", client: 10.0.0.1" in it), so every address counts: a line is
 * hidden only when all of them are. A line break inside the text (a path can hold one) splits the line in the file, so
 * each part is judged alone. A line that nginx may have cut before its own client field names none.
 *
 * @param   {string}  source
 * @param   {string}  raw       the line before redaction, as the ring or the file holds it
 * @param   {Object}  [fields]  the columns of an access or stream line
 * @param   {number}  [bytes]   the byte length of the line as nginx wrote it; the length of `raw` when not given
 * @returns {Array<"local"|"tailscale"|null>}
 */
const lineClasses = (source, raw, fields, bytes) => {
	if (source === "access" || source === "stream") return fields?.ip ? [networkClass(fields.ip)] : [];
	if ((bytes ?? Buffer.byteLength(raw)) >= ERROR_LINE_CUT) return [];
	const closed = CLOSED_CLIENT.exec(raw);
	return [...raw.matchAll(CLIENT), ...(closed ? [closed] : [])].map((match) => networkClass(match.groups.ip));
};

/** Whether a line is left out: it names clients and all of them belong to a hidden class. */
const isHiddenLine = (classes, hide) =>
	hide.length > 0 && classes.length > 0 && classes.every((name) => hide.includes(name));

export { createLineFilter, isHiddenLine, lineClasses, statusClass };
