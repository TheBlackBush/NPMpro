import { ACCESS_FIELDS, STREAM_FIELDS, tokenizeClassic } from "../log-format.js";
import { TIME, toTime } from "../traffic/parse.js";
import { redactTarget } from "./redact.js";

const TIME_ONLY = new RegExp(`^${TIME}$`, "u");
const REQUEST = /^(?<method>[A-Za-z]{1,32}) (?<target>\S+)/u;
// Older classic lines end earlier: with $server_port (16 fields, before the host id was added) or with
// $upstream_cache_status (15 fields). The longest layout that matches wins.
const ACCESS_LENGTHS = [ACCESS_FIELDS.length, 16, 15];
const ACCESS_LAYOUTS = ACCESS_LENGTHS.map((length) => ACCESS_FIELDS.slice(0, length));

// classic lines write an empty value as "-"
const text = (value) => (value === undefined || value === "-" ? "" : String(value));
const NUMBER = /^\d+(?:\.\d+)?$/u;
const STATUS = /^\d{3}$/u;
const number = (value) => (NUMBER.test(value ?? "") ? Number(value) : null);
const statusOf = (value) => (STATUS.test(value ?? "") ? Number(value) : null);

const toMs = (value) => {
	const m = TIME_ONLY.exec(value ?? "");
	return m ? toTime(m.groups) : null;
};

const readJson = (line) => {
	try {
		const data = JSON.parse(line);
		return data !== null && typeof data === "object" && !Array.isArray(data) ? data : null;
	} catch {
		return null;
	}
};

const tokens = (line, layouts) => {
	if (line.startsWith("{")) {
		return readJson(line);
	}
	for (const layout of layouts) {
		const found = tokenizeClassic(line, layout);
		if (found) {
			return found;
		}
	}
	return null;
};

const accessFields = (line) => {
	const t = tokens(line, ACCESS_LAYOUTS);
	const time = t && toMs(t.time_local);
	const status = t && statusOf(t.status);
	const bytes = t && number(t.bytes_sent);
	if (!t || time === null || status === null || bytes === null || typeof t.host !== "string" || t.host === "") {
		return;
	}
	const request = REQUEST.exec(t.request ?? "");
	return {
		time,
		host: t.host,
		hostId: t.host_id === undefined ? undefined : text(t.host_id),
		ip: text(t.remote_addr),
		method: request ? request.groups.method : "",
		target: request ? redactTarget(request.groups.target, false) : "",
		status,
		bytes,
		requestTime: number(t.request_time),
		userAgent: text(t.http_user_agent),
		remoteUser: text(t.remote_user),
	};
};

const streamFields = (line) => {
	const t = tokens(line, [STREAM_FIELDS]);
	const time = t && toMs(t.time_local);
	const status = t && statusOf(t.status);
	if (!t || time === null || status === null || typeof t.stream_id !== "string") {
		return;
	}
	return {
		time,
		streamId: text(t.stream_id),
		port: number(t.server_port),
		ip: text(t.remote_addr),
		protocol: text(t.ssl_preread_protocol),
		status,
		sent: number(t.bytes_sent),
		received: number(t.bytes_received),
		duration: number(t.session_time),
	};
};

/**
 * The columns of an access or stream log line (classic or JSON, already cleaned and redacted), or undefined for
 * another source or a line that does not parse. `hostId` is undefined for access lines written before it existed.
 * @param {string} source
 * @param {string} line
 * @returns {object | undefined}
 */
const fieldsOf = (source, line) => {
	if (source === "access") {
		return accessFields(line);
	}
	return source === "stream" ? streamFields(line) : undefined;
};

export { fieldsOf };
