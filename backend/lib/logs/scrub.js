const HIDDEN = "[hidden]";
const VALUE_MAX = 4096;

/**
 * Key names whose value is hidden in `key=value`, `key: value`, `key => value` and JSON pairs, matched without case,
 * a "_" also matching "-" or nothing. Pairs are also hidden for any key that ends in a secret word (see KEY), so this
 * list is the set of names the logger source scan looks for, not the whole rule.
 */
const SECRET_KEYS = [
	"password",
	"passwd",
	"secret",
	"token",
	"api_key",
	"apikey",
	"license_key",
	"client_secret",
	"private_key",
	"credentials",
	"apiKey",
	"licenseKey",
	"clientSecret",
	"privateKey",
	"secret_key",
	"secretKey",
	// sealed names of lib/value-registry.js that no rule above reaches (checked by test/logs-scrub.test.js)
	"eab_kid",
	"passphrase",
];

const LOWER = /[a-z]/u;
const LINE_BREAK = /[\r\n]/u;
const LINE_START = /(?:^|[\r\n])[ \t]{0,40}$/u;

/** `[Kk][Ee][Yy]`: a word in any case without the i flag, which would make the camelCase rule below match any case. */
const anyCase = (word) => [...word].map((ch) => (LOWER.test(ch) ? `[${ch}${ch.toUpperCase()}]` : ch)).join("");
const anyOf = (words) => words.map(anyCase).join("|");

// Words that end a secret key name wherever they stand: smtp_password, dbToken, dns_x_api_token, mysecret.
const STRONG = ["password", "passwd", "secret", "token", "credentials"];
// Words that end a secret key only after "_", "-", a lower case letter or digit before an upper case first letter,
// or one of the GLUED words: dns_linode_key, x-api-key, apiKey, userkey, dns_wedos_auth; not monkey, bypass, oauth.
const WEAK = ["key", "pass", "auth"];
const GLUED = ["api", "secret", "user", "access", "private", "license", "client", "consumer", "application", "auth"];
const capital = (word) => `${word[0].toUpperCase()}${anyCase(word.slice(1))}`;
const KEY_NAMES = SECRET_KEYS.map((key) => anyCase(key).replaceAll("_", "[-_]?")).join("|");
const KEY =
	`[A-Za-z0-9_-]{0,40}(?:${anyOf(STRONG)})` +
	`|(?:[A-Za-z0-9_-]{0,40}[-_])?(?:${anyOf(GLUED)})?(?:${anyOf(WEAK)})` +
	`|[A-Za-z0-9_-]{0,40}[a-z0-9](?:${WEAK.map(capital).join("|")})` +
	`|${KEY_NAMES}`;
// The key and its separator; secretValue measures the value after it. A bare weak word ("key: 3") is no key.
const PAIR = new RegExp(`(?<![A-Za-z0-9_])(?:${KEY})["']?\\s{0,8}(?:=>|[:=])\\s{0,8}`, "gu");
const BARE_WEAK = new RegExp(`^(?:${anyOf(WEAK)})["']?(?:\\s|=>|[:=])`, "u");
// A scheme word that a credential value may start with ("Apikey <uuid>", "Bearer <token>").
const SCHEME_WORD = new RegExp(`(?:${anyOf(["apikey", "bearer", "basic", "digest", "token"])})[ \\t]{1,8}`, "uy");
const UNQUOTED = /[^\s&,;"'})]{1,4096}/uy;
const SPACED = /\s(?:=>|[:=])|(?:=>|[:=])\s/u;
const CONTINUATION = /\s{0,16}\+\s{0,16}(?=["'])/uy;

// Every pattern is linear: bounded classes and counts, no nested quantifiers, and no part that a later part makes
// the engine try again from an earlier position.
const PEM_BEGIN = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----/gu;
const PEM_END = /-----END [A-Z ]{0,40}PRIVATE KEY-----/gu;
const AUTHORIZATION_QUOTED =
	/(?<head>authorization["']?\s{0,8}[:=]\s{0,8}["'](?:(?:bearer|basic|digest|token)\s{1,8})?)[^"']{1,4096}/giu;
const BEARER = /(?<head>\bbearer\s{1,8})[A-Za-z0-9._~+/=-]{8,512}/giu;
const AUTHORIZATION =
	/(?<head>authorization["']?\s{0,8}[:=]\s{0,8}["']?(?:(?:bearer|basic|digest|token)\s{1,8})?)[^\s"',;]{1,4096}/giu;
const URL_USERINFO = /(?<head>\b[a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/?#@]{1,256}@/giu;
// An absolute URL, or a path after a space, a quote, "(", "=" or the start: the query is optional, so a URL without
// one is matched once and kept, never retried from a shorter path. A ": " ends the query (`GET /x?a=1: Error`).
const URL_QUERY =
	/(?:\b[a-z][a-z0-9+.-]{0,20}:\/\/|(?<![^\s"'(=])\/)[^\s?#"']{0,2048}(?<query>\?(?:[^\s#"':]|:(?!\s)){1,4096})?/giu;
const JWT = /\beyJ[A-Za-z0-9_-]{5,2048}\.[A-Za-z0-9_-]{5,4096}\.[A-Za-z0-9_-]{0,2048}/gu;

/** A private key block: up to its END line, or to the end of the text without one. Each END is looked for once. */
const hidePem = (text) => {
	let out = "";
	let from = 0;
	PEM_BEGIN.lastIndex = 0;
	for (let begin = PEM_BEGIN.exec(text); begin; begin = PEM_BEGIN.exec(text)) {
		PEM_END.lastIndex = begin.index + begin[0].length;
		const end = PEM_END.exec(text);
		out += `${text.slice(from, begin.index)}${HIDDEN}`;
		if (!end) {
			return out;
		}
		from = end.index + end[0].length;
		PEM_BEGIN.lastIndex = from;
	}
	return out + text.slice(from);
};

const lineEnd = (text, from) => {
	const end = text.slice(from, from + VALUE_MAX).search(LINE_BREAK);
	return end === -1 ? Math.min(text.length, from + VALUE_MAX) : from + end;
};

/** The end of a quoted value (after the closing quote, or the end of the line when it never closes) and if it closed. */
const quotedEnd = (text, from) => {
	const quote = text[from];
	const limit = Math.min(text.length, from + VALUE_MAX);
	for (let i = from + 1; i < limit; i++) {
		const ch = text[i];
		if (ch === "\\") {
			i += 1;
		} else if (ch === "\n" || ch === "\r") {
			return { end: i, closed: false };
		} else if (ch === quote) {
			if (quote === "'" && text[i + 1] === "'") {
				i += 1;
			} else {
				return { end: i + 1, closed: true };
			}
		}
	}
	return { end: limit, closed: false };
};

/** The end of an array or object value: after its matching bracket, or the end of the text when it has none. */
const bracketEnd = (text, from) => {
	let depth = 0;
	for (let i = from; i < text.length; i++) {
		const ch = text[i];
		if (ch === '"' || ch === "'") {
			i = quotedEnd(text, i).end - 1;
		} else if (ch === "[" || ch === "{") {
			depth += 1;
		} else if (ch === "]" || ch === "}") {
			depth -= 1;
			if (depth === 0) {
				return i + 1;
			}
		}
	}
	return text.length;
};

const atLineStart = (text, index) => LINE_START.test(text.slice(Math.max(0, index - 41), index));

/**
 * The value after a secret key and what replaces it, or null when there is no value. A quoted value keeps its quotes
 * and takes the `+ '...'` segments util.inspect adds to a long string; an array or object goes whole, `<...>` up to
 * its `>`; an unquoted value ends at a space or a separator, or at the end of the line for wholeLine (a pair that
 * starts the line with a space around its separator, as in a credentials file: `dns_x_key = value`).
 */
const secretValue = (text, from, wholeLine) => {
	const first = text[from];
	if (first === '"' || first === "'") {
		let { end, closed } = quotedEnd(text, from);
		while (closed) {
			CONTINUATION.lastIndex = end;
			if (!CONTINUATION.test(text)) {
				break;
			}
			({ end, closed } = quotedEnd(text, CONTINUATION.lastIndex));
		}
		return { end, hidden: closed ? `${first}${HIDDEN}${first}` : `${first}${HIDDEN}` };
	}
	if (first === "[" || first === "{") {
		return { end: bracketEnd(text, from), hidden: HIDDEN };
	}
	if (first === "<") {
		const close = text.slice(from, lineEnd(text, from)).indexOf(">");
		return { end: close === -1 ? lineEnd(text, from) : from + close + 1, hidden: HIDDEN };
	}
	if (wholeLine) {
		const end = lineEnd(text, from);
		return end > from ? { end, hidden: HIDDEN } : null;
	}
	SCHEME_WORD.lastIndex = from;
	const start = SCHEME_WORD.test(text) ? SCHEME_WORD.lastIndex : from;
	UNQUOTED.lastIndex = start;
	return UNQUOTED.test(text) ? { end: UNQUOTED.lastIndex, hidden: HIDDEN } : null;
};

/** Hides the value of every secret-named pair; the text is walked once, a value is never looked at twice. */
const hidePairs = (text) => {
	let out = "";
	let from = 0;
	PAIR.lastIndex = 0;
	for (let pair = PAIR.exec(text); pair; pair = PAIR.exec(text)) {
		const head = pair[0];
		if (BARE_WEAK.test(head)) {
			continue;
		}
		const valueStart = pair.index + head.length;
		const value = secretValue(text, valueStart, SPACED.test(head) && atLineStart(text, pair.index));
		if (value) {
			out += `${text.slice(from, valueStart)}${value.hidden}`;
			from = value.end;
			PAIR.lastIndex = value.end;
		}
	}
	return out + text.slice(from);
};

const hideQuery = (match, ...rest) => {
	const { query } = rest.at(-1);
	return query ? `${match.slice(0, -query.length)}?${HIDDEN}` : match;
};

/**
 * Replaces secrets in a log text with `[hidden]`: PEM private keys, Authorization and Bearer values, URL userinfo, the
 * query of absolute and path-only URLs, secret-named pairs (the key stays, only the value goes; see SECRET_KEYS and
 * KEY) and JWT-shaped strings. Line breaks are kept and matter: a pair that starts a line hides the rest of it.
 * Applying it twice gives the same text.
 *
 * @param   {string}  text
 * @returns {string}
 */
const scrub = (text) =>
	hidePairs(
		hidePem(text)
			.replace(AUTHORIZATION_QUOTED, `$<head>${HIDDEN}`)
			.replace(AUTHORIZATION, `$<head>${HIDDEN}`)
			.replace(URL_USERINFO, `$<head>${HIDDEN}@`)
			.replace(URL_QUERY, hideQuery)
			.replace(BEARER, `$<head>${HIDDEN}`),
	).replace(JWT, HIDDEN);

export { HIDDEN, SECRET_KEYS, scrub };
