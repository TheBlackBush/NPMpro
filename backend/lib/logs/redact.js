import { QUOTED, withoutUserinfo } from "../traffic/parse.js";

export const HIDDEN = "[hidden]";
export const TARGET_MAX = 2000;

const QUOTED_G = new RegExp(QUOTED, "gu");
const CLASSIC_HEAD = /^\[[^\]]*\] \S+ \S+ \S+ "/u;
const REQUEST_LINE = /^([A-Za-z]{1,32}) (\S+)([\s\S]*)$/u;
const ERROR_FIELDS = [
	{ re: /(request: ")((?:[^"\\]|\\.)*)(")/u, kind: "request" },
	{ re: /(upstream: ")((?:[^"\\]|\\.)*)(")/u, kind: "target" },
	{ re: /(referrer: ")((?:[^"\\]|\\.)*)(")/u, kind: "referrer" },
];

/** A request target or URL: userinfo is always removed, the query only with `redact`, at most TARGET_MAX characters. */
export const redactTarget = (target, redact) => {
	const clean = withoutUserinfo(target);
	const q = redact ? clean.indexOf("?") : -1;
	return (q === -1 ? clean : `${clean.slice(0, q)}?${HIDDEN}`).slice(0, TARGET_MAX);
};

// "METHOD target PROTO" (the text between the quotes); anything else is returned as it is
const redactRequest = (request, redact) => {
	const m = REQUEST_LINE.exec(request);
	return m ? `${m[1]} ${redactTarget(m[2], redact)}${m[3]}` : request;
};

const redactReferrer = (referrer, redact) => (redact && referrer !== "-" ? HIDDEN : referrer);

const redactClassic = (line, redact) => {
	if (!CLASSIC_HEAD.test(line)) {
		// not a known layout: every quoted string that looks like a request line
		return line.replace(QUOTED_G, (q) => `"${redactRequest(q.slice(1, -1), redact)}"`);
	}
	let index = 0;
	return line.replace(QUOTED_G, (q) => {
		index += 1;
		const inner = q.slice(1, -1);
		if (index === 1) {
			return `"${redactRequest(inner, redact)}"`;
		}
		return index === 2 ? `"${redactReferrer(inner, redact)}"` : q;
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
		out = out.replace(re, (_all, open, value, close) => {
			let next = value;
			if (kind === "request") {
				next = redactRequest(value, redact);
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
export const redactLine = (source, raw, { redact }) => {
	if (source === "access") {
		return (raw.startsWith("{") ? redactJson(raw, redact) : null) ?? redactClassic(raw, redact);
	}
	if (source === "error" || source === "tls") {
		return redactError(raw, redact);
	}
	return raw;
};
