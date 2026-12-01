const ADMIN_UI = "npmpro";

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

export { createLineFilter, statusClass };
