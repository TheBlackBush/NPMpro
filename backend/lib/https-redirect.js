import { rooted } from "./paths.js";
import { effectiveEnv } from "./runtime-config.js";

// Settings, Network, Redirect all HTTP to HTTPS: nginx.conf includes this file. It defines $npmpro_https_redirect_all,
// which a host with a certificate and without Force HTTPS asks in _common.conf. data-setup.sh writes the off form when
// the file is missing, so nginx never meets an unknown variable; the file stays in /data, so a new container starts with
// the last saved state.
const HTTPS_REDIRECT_CONF = rooted("/data/npmpro/nginx/https-redirect.conf");

/**
 * @param   {boolean}  on
 * @returns {string}  on: the same answer as $npmpro_https_redirect (nginx.conf); off: never
 */
const renderHttpsRedirect = (on) =>
	`# redirect all HTTP to HTTPS (Settings, Network): ${on ? "on" : "off"}\nmap $npmpro_https_redirect $npmpro_https_redirect_all {\n  default 0;\n${on ? "  1 1;\n" : ""}}\n`;

/**
 * Whether plain HTTP visits of every host with a certificate are redirected now: the setting is on and nginx listens
 * on HTTP at all
 *
 * @param   {Object}  [env]  default effectiveEnv()
 * @returns {boolean}
 */
const redirectsAllHttp = (env = effectiveEnv()) => env.REDIRECT_HTTP_TO_HTTPS === "true" && env.DISABLE_HTTP !== "true";

export { HTTPS_REDIRECT_CONF, redirectsAllHttp, renderHttpsRedirect };
