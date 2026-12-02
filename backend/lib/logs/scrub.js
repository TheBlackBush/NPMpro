const HIDDEN = "[hidden]";

/**
 * Key names whose value is hidden in `key=value`, `key: value` and JSON pairs. Matching ignores case, and a key that
 * ends in `password`, `secret` or `token` (`smtp_password`, `dbToken`) is hidden too, see KEY_PAIR.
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
];

// Every pattern is linear: bounded classes and counts, no nested quantifiers.
const PEM = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]{0,16384}?-----END [A-Z ]{0,40}PRIVATE KEY-----/gu;
const PEM_OPEN_END = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]{0,16384}/gu;
const AUTHORIZATION_QUOTED =
	/(?<head>authorization["']?\s{0,8}[:=]\s{0,8}["'](?:(?:bearer|basic|digest|token)\s{1,8})?)[^"']{1,4096}/giu;
const BEARER = /(?<head>\bbearer\s{1,8})[A-Za-z0-9._~+/=-]{8,512}/giu;
const AUTHORIZATION =
	/(?<head>authorization["']?\s{0,8}[:=]\s{0,8}["']?(?:(?:bearer|basic|digest|token)\s{1,8})?)[^\s"',;]{1,4096}/giu;
const URL_USERINFO = /(?<head>\b[a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/?#@]{1,256}@/giu;
const URL_QUERY = /(?<head>\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s?#]{0,2048})\?[^\s#"']{1,4096}/giu;
// A "_" in a key name also matches "-" or nothing (api_key: api-key, apikey, apiKey with the i flag).
const KEY_NAMES = SECRET_KEYS.map((key) => key.replaceAll("_", "[-_]?")).join("|");
const KEY_PAIR = new RegExp(
	`(?<![A-Za-z0-9_])(?<head>(?:[A-Za-z0-9_]{0,40}(?:password|secret|token)|${KEY_NAMES})["']?\\s{0,8}(?:=>|[:=])\\s{0,8})` +
		`(?:"(?:[^"\\\\]|\\\\.){0,4096}"|'(?:[^'\\\\]|\\\\.|''){0,4096}'|"[^\\r\\n]{0,4096}|'[^\\r\\n]{0,4096}|[^\\s&,;"'})]{1,4096})`,
	"giu",
);
const JWT = /\beyJ[A-Za-z0-9_-]{5,2048}\.[A-Za-z0-9_-]{5,4096}\.[A-Za-z0-9_-]{0,2048}/gu;

const hideValue = (match, ...rest) => {
	const { head } = rest.at(-1);
	const value = match.slice(head.length);
	const quote = value[0];
	if (quote !== '"' && quote !== "'") {
		return `${head}${HIDDEN}`;
	}
	return value.length > 1 && value.endsWith(quote) ? `${head}${quote}${HIDDEN}${quote}` : `${head}${quote}${HIDDEN}`;
};

/**
 * Replaces secrets in a log line with `[hidden]`: PEM private keys, Authorization values, URL userinfo and query
 * strings, secret-named pairs (the key stays, only the value goes) and JWT-shaped strings. Applying it twice gives
 * the same text.
 *
 * @param   {string}  text
 * @returns {string}
 */
const scrub = (text) =>
	text
		.replace(PEM, HIDDEN)
		.replace(PEM_OPEN_END, HIDDEN)
		.replace(AUTHORIZATION_QUOTED, `$<head>${HIDDEN}`)
		.replace(AUTHORIZATION, `$<head>${HIDDEN}`)
		.replace(URL_USERINFO, `$<head>${HIDDEN}@`)
		.replace(URL_QUERY, `$<head>?${HIDDEN}`)
		.replace(BEARER, `$<head>${HIDDEN}`)
		.replace(KEY_PAIR, hideValue)
		.replace(JWT, HIDDEN);

export { HIDDEN, SECRET_KEYS, scrub };
