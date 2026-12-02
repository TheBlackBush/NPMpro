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
];

// Every pattern is linear: bounded classes and counts, no nested quantifiers.
const PEM = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]{0,16384}?-----END [A-Z ]{0,40}PRIVATE KEY-----/gu;
const AUTHORIZATION =
	/(?<head>authorization["']?\s{0,8}[:=]\s{0,8}["']?(?:(?:bearer|basic|digest|token)\s{1,8})?)[^\s"',;]{1,4096}/giu;
const URL_USERINFO = /(?<head>\b[a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/?#@]{1,256}@/giu;
const URL_QUERY = /(?<head>\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s?#]{0,2048})\?[^\s#"']{1,4096}/giu;
const KEY_PAIR = new RegExp(
	`(?<![A-Za-z0-9_])(?<head>(?:[A-Za-z0-9_]{0,40}(?:password|secret|token)|${SECRET_KEYS.join("|")})["']?\\s{0,8}[:=]\\s{0,8})` +
		`(?:"[^"]{0,4096}"|'[^']{0,4096}'|[^\\s&,;"'})]{1,4096})`,
	"giu",
);
const JWT = /\beyJ[A-Za-z0-9_-]{5,2048}\.[A-Za-z0-9_-]{5,4096}\.[A-Za-z0-9_-]{0,2048}/gu;

const hideValue = (match, ...rest) => {
	const { head } = rest.at(-1);
	const value = match.slice(head.length);
	const quote = value[0];
	return quote === '"' || quote === "'" ? `${head}${quote}${HIDDEN}${quote}` : `${head}${HIDDEN}`;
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
		.replace(AUTHORIZATION, `$<head>${HIDDEN}`)
		.replace(URL_USERINFO, `$<head>${HIDDEN}@`)
		.replace(URL_QUERY, `$<head>?${HIDDEN}`)
		.replace(KEY_PAIR, hideValue)
		.replace(JWT, HIDDEN);

export { HIDDEN, SECRET_KEYS, scrub };
