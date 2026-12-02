import { withoutUserinfo } from "../traffic/parse.js";
import { cutLine, cutParts, MARK, stripControls } from "./clean.js";

const HIDDEN = "[hidden]";
const TARGET_MAX = 2000;

// the classic access layouts start with "[time] host remote_addr request_time "request"" (host may be empty)
const CLASSIC_HEAD = /^\[[^\]]*\] \S* \S* \S* "/u;
const REQUEST_LINE = /^(?<method>\S{1,32}) (?<target>\S+)(?<rest>[\s\S]*)$/u;
const PROTOCOL = /^ HTTP\/[\d.]{1,8}$/u;
// error_log writes these values raw: a value ends at the quote that is followed by the next field or the end
const ERROR_NEXT = ["client", "server", "request", "subrequest", "upstream", "host", "referrer"].map(
	(label) => `, ${label}: `,
);
// URL userinfo ends at the first of these (only space and tab are left after cleaning)
const AUTHORITY_END = new Set(["/", "?", "#", '"', "\\", " ", "\t"]);

/** A request target or URL: userinfo is always removed, the query only with `redact`, at most TARGET_MAX characters. */
const redactTarget = (target, redact) => {
	const clean = withoutUserinfo(target);
	const q = redact ? clean.indexOf("?") : -1;
	return (q === -1 ? clean : `${clean.slice(0, q)}?${HIDDEN}`).slice(0, TARGET_MAX);
};

/**
 * A request field, whatever a client sent: the userinfo of a "METHOD target" is removed, and with `redact`
 * everything from the first "?" is hidden; only a trailing " HTTP/<version>" stays after it.
 */
const redactRequest = (request, redact) => {
	const m = REQUEST_LINE.exec(request);
	const text = m ? `${m.groups.method} ${redactTarget(m.groups.target, false)}${m.groups.rest}` : request;
	const q = redact ? text.indexOf("?") : -1;
	if (q === -1) {
		return text;
	}
	const proto = text.lastIndexOf(" HTTP/");
	const tail = proto > q ? text.slice(proto) : "";
	return `${text.slice(0, q)}?${HIDDEN}${PROTOCOL.test(tail) ? tail : ""}`;
};

const redactReferrer = (referrer, redact) => {
	if (referrer === "-") {
		return referrer;
	}
	return redact ? HIDDEN : withoutUserinfo(referrer);
};

/**
 * Removes `user:pass@` after every "://" of the line, in one pass. On a cut line an authority that runs into the cut
 * may hold userinfo whose "@" was cut off, so it is dropped.
 */
const stripUserinfo = (line, cut) => {
	let out = "";
	let from = 0;
	let at = line.indexOf("://");
	while (at !== -1) {
		const start = at + 3;
		let i = start;
		let last = -1;
		while (i < line.length && !AUTHORITY_END.has(line[i])) {
			if (line[i] === "@") {
				last = i;
			}
			i += 1;
		}
		if (last !== -1) {
			out += line.slice(from, start);
			from = last + 1;
		} else if (cut && i === line.length) {
			out += line.slice(from, start);
			from = i;
		}
		// the ":" of a following "://" may be the last character scanned
		at = line.indexOf("://", i - 1);
	}
	return out + line.slice(from);
};

/**
 * Linear scan over the quoted strings of a line (an unterminated one runs to the end); \x escapes the next character.
 * `fn` gets the inner text and the text since the previous string.
 */
const replaceQuoted = (line, fn) => {
	let out = "";
	let from = 0;
	let open = line.indexOf('"');
	while (open !== -1) {
		let i = open + 1;
		while (i < line.length && line[i] !== '"') {
			i += line[i] === "\\" ? 2 : 1;
		}
		const closed = i < line.length;
		const gap = line.slice(from, open);
		out += `${gap}"${fn(line.slice(open + 1, Math.min(i, line.length)), gap)}${closed ? '"' : ""}`;
		from = Math.min(i + 1, line.length);
		open = line.indexOf('"', from);
	}
	return out + line.slice(from);
};

const redactClassic = (line, redact) => {
	if (!CLASSIC_HEAD.test(line)) {
		// not a known layout: no quoted string keeps a query
		return replaceQuoted(line, (inner) => redactRequest(inner, redact));
	}
	let index = 0;
	return replaceQuoted(line, (inner) => {
		index += 1;
		if (index === 1) {
			return redactRequest(inner, redact);
		}
		return index === 2 ? redactReferrer(inner, redact) : inner;
	});
};

const JSON_FIELDS = { request: redactRequest, http_referer: redactReferrer };

const parseObject = (line) => {
	try {
		const data = JSON.parse(line);
		return data !== null && typeof data === "object" && !Array.isArray(data) ? data : null;
	} catch {
		return null;
	}
};

// A JSON line is re-serialised with the key order kept. One that does not parse (cut, or broken) is redacted in its
// text: a string after `"request":` or `"http_referer":` is a value of that key, an unterminated one runs to the end.
const redactJson = (line, redact) => {
	const data = parseObject(line);
	if (data !== null) {
		for (const [key, fn] of Object.entries(JSON_FIELDS)) {
			if (typeof data[key] === "string") {
				data[key] = fn(data[key], redact);
			}
		}
		return JSON.stringify(data);
	}
	let previous = null;
	return replaceQuoted(line, (inner, gap) => {
		const key = gap.trim() === ":" ? previous : null;
		previous = inner;
		return key !== null && Object.hasOwn(JSON_FIELDS, key) ? JSON_FIELDS[key](inner, redact) : inner;
	});
};

const startsNextField = (line, at) => {
	for (const next of ERROR_NEXT) {
		if (line.startsWith(next, at)) {
			return true;
		}
	}
	return false;
};

// the index of the quote that ends a raw error_log value starting at `from`, or -1 (the value runs to the end)
const errorValueEnd = (line, from) => {
	let at = line.indexOf('"', from);
	while (at !== -1) {
		if (at === line.length - 1 || startsNextField(line, at + 1)) {
			return at;
		}
		at = line.indexOf('"', at + 1);
	}
	return -1;
};

const replaceErrorField = (line, label, fn) => {
	let out = "";
	let from = 0;
	let open = line.indexOf(label);
	while (open !== -1) {
		const start = open + label.length;
		const close = errorValueEnd(line, start);
		const end = close === -1 ? line.length : close;
		out += `${line.slice(from, start)}${fn(line.slice(start, end))}`;
		from = end;
		open = line.indexOf(label, end);
	}
	return out + line.slice(from);
};

const ERROR_FIELDS = [
	[', request: "', redactRequest],
	[', subrequest: "', redactTarget],
	[', upstream: "', redactTarget],
	[', referrer: "', redactReferrer],
];

const redactError = (line, redact) =>
	ERROR_FIELDS.reduce((out, [label, fn]) => replaceErrorField(out, label, (value) => fn(value, redact)), line);

/**
 * The one way a log line becomes what a stream shows, for history, live and resumed lines alike: control
 * characters stripped, cut at LINE_MAX (a line the ring already cut gives the same part), then redacted. The
 * redaction runs on the kept part without the marker and hides an unterminated value up to the cut, so a cut line
 * never shows what the whole line would hide. URL userinfo is always removed, the query strings and referrers
 * with `redact`. The filter runs on the result, so it never finds a hidden value.
 *
 * @param   {string}  source
 * @param   {string}  text  a raw line, or a line the tailer cleaned and cut
 * @param   {{redact: boolean}}  options
 * @returns {string}
 */
const redactLine = (source, text, { redact }) => {
	const { body, cut } = cutParts(stripControls(text));
	let out = body;
	if (source === "access") {
		out = stripUserinfo(body.startsWith("{") ? redactJson(body, redact) : redactClassic(body, redact), cut);
	} else if (source === "error" || source === "tls") {
		out = stripUserinfo(redactError(body, redact), cut);
	}
	return cutLine(cut ? `${out}${MARK}` : out);
};

export { HIDDEN, redactLine, redactTarget, TARGET_MAX };
