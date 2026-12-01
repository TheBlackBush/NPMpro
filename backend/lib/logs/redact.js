import { withoutUserinfo } from "../traffic/parse.js";
import { cutLine } from "./clean.js";

const HIDDEN = "[hidden]";
const TARGET_MAX = 2000;

const CLASSIC_HEAD = /^\[[^\]]*\] \S+ \S+ \S+ "/u;
const REQUEST_LINE = /^(?<method>\S{1,32}) (?<target>\S+)(?<rest>[\s\S]*)$/u;
const ERROR_FIELDS = [
	// error_log writes the request URI raw: the part ends at the quote that is followed by the next field or the end
	{
		re: /(?<open>request: ")(?<value>.*?)(?<close>"(?:, (?:upstream|host|referrer|subrequest|server|client): |$))/u,
		kind: "request",
	},
	{ re: /(?<open>upstream: ")(?<value>(?:[^"\\]|\\.)*)(?<close>")/u, kind: "target" },
	{ re: /(?<open>referrer: ")(?<value>(?:[^"\\]|\\.)*)(?<close>")/u, kind: "referrer" },
];

/** A request target or URL: userinfo is always removed, the query only with `redact`, at most TARGET_MAX characters. */
const redactTarget = (target, redact) => {
	const clean = withoutUserinfo(target);
	const q = redact ? clean.indexOf("?") : -1;
	return (q === -1 ? clean : `${clean.slice(0, q)}?${HIDDEN}`).slice(0, TARGET_MAX);
};

// "METHOD target PROTO" (the text between the quotes); anything else is returned as it is
const redactRequest = (request, redact) => {
	const m = REQUEST_LINE.exec(request);
	return m ? `${m.groups.method} ${redactTarget(m.groups.target, redact)}${m.groups.rest}` : request;
};

const redactReferrer = (referrer, redact) => {
	if (referrer === "-") {
		return referrer;
	}
	return redact ? HIDDEN : withoutUserinfo(referrer);
};

// error_log request part: everything from the first "?" up to the last " HTTP/" is hidden (a raw quote or space may sit in it)
const redactErrorRequest = (value, redact) => {
	const text = redactRequest(value, false);
	const q = redact ? text.indexOf("?") : -1;
	if (q === -1) {
		return text;
	}
	const proto = text.lastIndexOf(" HTTP/");
	return `${text.slice(0, q)}?${HIDDEN}${proto > q ? text.slice(proto) : ""}`;
};

// Linear scan over the quoted strings of a line (an unterminated one runs to the end); \x escapes the next character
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
		out += `${line.slice(from, open)}"${fn(line.slice(open + 1, Math.min(i, line.length)))}${closed ? '"' : ""}`;
		from = Math.min(i + 1, line.length);
		open = line.indexOf('"', from);
	}
	return out + line.slice(from);
};

const redactClassic = (line, redact) => {
	if (!CLASSIC_HEAD.test(line)) {
		// not a known layout: every quoted string that looks like a request line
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

const redactJson = (line, redact) => {
	let data;
	try {
		data = JSON.parse(line);
	} catch {
		return null;
	}
	if (data === null || typeof data !== "object" || Array.isArray(data)) {
		return null;
	}
	if (typeof data.request === "string") {
		data.request = redactRequest(data.request, redact);
	}
	if (typeof data.http_referer === "string") {
		data.http_referer = redactReferrer(data.http_referer, redact);
	}
	return JSON.stringify(data);
};

const redactError = (line, redact) => {
	let out = line;
	for (const { re, kind } of ERROR_FIELDS) {
		out = out.replace(re, (...args) => {
			const { open, value, close } = args.at(-1);
			let next = value;
			if (kind === "request") {
				next = redactErrorRequest(value, redact);
			} else if (kind === "target") {
				next = redactTarget(value, redact);
			} else {
				next = redactReferrer(value, redact);
			}
			return `${open}${next}${close}`;
		});
	}
	return out;
};

/** Rewrites the raw line itself, so the detail row shows what the columns show. */
const redactLine = (source, text, { redact }) => {
	const raw = cutLine(text);
	if (source === "access") {
		return (raw.startsWith("{") ? redactJson(raw, redact) : null) ?? redactClassic(raw, redact);
	}
	if (source === "error" || source === "tls") {
		return redactError(raw, redact);
	}
	return raw;
};

export { HIDDEN, redactLine, redactTarget, TARGET_MAX };
