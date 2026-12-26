import { Agent, fetch as undiciFetch } from "undici";
import { rooted } from "../paths.js";
import { fetchDecisions, USER_AGENT } from "./decisions.js";

// The connection test of Settings, CrowdSec (the Test connection button, a save while the bouncer is on, the startup
// block): one decisions request to the LAPI with the bouncer's credentials, and with an AppSec URL one harmless
// request to AppSec with the bouncer's headers. A result never holds the key.

const TEST_IP = "127.0.0.1";
const TLS_CODE =
	/^(?:ERR_TLS_|ERR_SSL_|ERR_OSSL_|CERT_|UNABLE_TO_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|HOSTNAME_MISMATCH|ERR_CROWDSEC_TLS_SETUP)/u;
const agents = new Map();

const codeOf = (err) => err?.code ?? err?.cause?.code ?? "";
const check = (name, result, message = "") => ({ name, result, message });

// AppSec over undici with its own dispatcher: SSL_VERIFY=false must reach a self-signed AppSec like the bouncer does
const agentFor = (verify) => {
	if (!agents.has(verify)) agents.set(verify, new Agent({ connect: { rejectUnauthorized: verify } }));
	return agents.get(verify);
};

const checkLapi = async (values, { fetch, timeoutMs }) => {
	if (values.api_url === "") return check("lapi", "unreachable", "No LAPI URL is set");
	// no key and no client certificate: nothing to send (an empty key header would only be refused)
	if (!values.use_tls_auth && values.api_key === "") return check("lapi", "no_key", "No API key is set");
	try {
		await fetchDecisions(
			{
				apiUrl: values.api_url,
				apiKey: values.api_key,
				useTls: values.use_tls_auth,
				certFile: values.tls_client_cert ? rooted(values.tls_client_cert) : "",
				keyFile: values.tls_client_key ? rooted(values.tls_client_key) : "",
				sslVerify: values.ssl_verify,
				query: `?ip=${TEST_IP}`,
			},
			{ fetch, timeoutMs },
		);
		return check("lapi", "ok");
	} catch (err) {
		if (err?.status === 401 || err?.status === 403) return check("lapi", "key_refused", `HTTP ${err.status}`);
		if (err?.status) return check("lapi", "status", `HTTP ${err.status}`);
		return check("lapi", TLS_CODE.test(codeOf(err)) ? "tls_error" : "unreachable", err?.message ?? "error");
	}
};

// one harmless request to AppSec with the bouncer's headers: a GET of "/" by the given visitor
const askAppsec = (values, { ip, userAgent, timeoutMs }) =>
	undiciFetch(values.appsec_url, {
		method: "GET",
		headers: {
			"x-crowdsec-appsec-api-key": values.api_key,
			"x-crowdsec-appsec-ip": ip,
			"x-crowdsec-appsec-host": "npmpro.invalid",
			"x-crowdsec-appsec-verb": "GET",
			"x-crowdsec-appsec-uri": "/",
			"x-crowdsec-appsec-user-agent": userAgent,
			"User-Agent": USER_AGENT,
		},
		dispatcher: agentFor(values.ssl_verify !== false),
		// the key header must not follow a redirect to a host nobody entered: a 3xx is reported as a status
		redirect: "manual",
		signal: AbortSignal.timeout(timeoutMs),
	});

const checkAppsec = async (values, { timeoutMs }) => {
	if (values.api_key === "") return check("appsec", "no_key", "No API key is set");
	try {
		const res = await askAppsec(values, { ip: TEST_IP, userAgent: "NPMpro connection test", timeoutMs });
		await res.body?.cancel().catch(() => undefined);
		if (res.ok) return check("appsec", "ok");
		// AppSec answered and blocked the test request: it runs and took the key
		if (res.status === 403) return check("appsec", "ok", "HTTP 403: AppSec blocked the test request");
		if (res.status === 401) return check("appsec", "refused", "HTTP 401");
		return check("appsec", "status", `HTTP ${res.status}`);
	} catch (err) {
		const code = codeOf(err);
		if (TLS_CODE.test(code)) return check("appsec", "tls_error", code);
		return check("appsec", "unreachable", code || err?.name || "error");
	}
};

/**
 * @param   {Object}   values  settings in the API shape, secrets in plain text
 * @param   {Object}   [options]
 * @param   {Function} [options.fetch]      for the LAPI's verified API key path (tests)
 * @param   {number}   [options.timeoutMs]  per check
 * @returns {Promise<{ ok: boolean, checks: { name: string, result: string, message: string }[] }>}
 */
const testConnection = async (values, { fetch = globalThis.fetch, timeoutMs = 5000 } = {}) => {
	const checks = await Promise.all([
		checkLapi(values, { fetch, timeoutMs }),
		...(values.appsec_url === "" ? [] : [checkAppsec(values, { timeoutMs })]),
	]);
	return { ok: checks.every((item) => item.result === "ok"), checks };
};

// The visitor of the bot detection question: a documentation address and a browser, because AppSec rules often leave
// out local addresses and known tools
const VISITOR_IP = "192.0.2.1";
const VISITOR_AGENT =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const BOT_DETECTION_STATES = { challenge: "active", allow: "inactive" };

/**
 * Whether AppSec sends its bot detection check to a new browser. The action in the body tells, the HTTP status is the
 * administrator's choice in CrowdSec (only a 401 is about the key).
 *
 * @param   {Object} values  settings in the API shape, secrets in plain text, with an AppSec URL
 * @param   {Object} [options]
 * @param   {number} [options.timeoutMs]
 * @returns {Promise<"active"|"inactive"|"unknown">}  unknown: no answer, a refused key, or the request was blocked
 */
const askBotDetection = async (values, { timeoutMs = 5000 } = {}) => {
	if (values.api_key === "") return "unknown";
	try {
		const res = await askAppsec(values, { ip: VISITOR_IP, userAgent: VISITOR_AGENT, timeoutMs });
		if (res.status === 401) {
			await res.body?.cancel();
			return "unknown";
		}
		const { action } = await res.json();
		return Object.hasOwn(BOT_DETECTION_STATES, action) ? BOT_DETECTION_STATES[action] : "unknown";
	} catch {
		return "unknown";
	}
};

// Every question is a visitor who never solves the check, and CrowdSec bans an address after about ten of them (one is
// forgotten every 20 seconds). So an answer is kept for a while, and requests that overlap share one question.
const KEEP_MS = 30_000;
let kept = { about: "", until: 0, state: null };

/**
 * askBotDetection at most every 30 seconds for the same AppSec address and key; "unknown" is not kept.
 *
 * @param   {Object} values
 * @param   {Object} [options]
 * @returns {Promise<"active"|"inactive"|"unknown">}
 */
const botDetectionState = async (values, options) => {
	const about = JSON.stringify([values.appsec_url, values.api_key, values.ssl_verify]);
	if (kept.about === about && Date.now() < kept.until) return await kept.state;
	const mine = { about, until: Date.now() + KEEP_MS, state: askBotDetection(values, options) };
	kept = mine;
	const state = await mine.state;
	if (state === "unknown") mine.until = 0;
	return state;
};

export { botDetectionState, testConnection };
