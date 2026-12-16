import dnsPlugins from "../certbot/dns-plugins.json" with { type: "json" };
import { certbot as logger } from "../logger.js";
import errs from "./error.js";
import utils from "./utils.js";

// the exact versions of certbot and its dependencies in the image (Dockerfile, pip freeze): a plugin can never
// change them
const CERTBOT_CONSTRAINTS = "/usr/local/share/npmpro/certbot-constraints.txt";

// what certbot and pip get from the backend's environment: no database, cookie, OIDC or ACME secrets
const CERTBOT_ENV_KEYS = [
	"PATH",
	"HOME",
	"TZ",
	"LANG",
	"LC_ALL",
	"PIP_USER",
	"PYTHONUSERBASE",
	"HTTP_PROXY",
	"HTTPS_PROXY",
	"NO_PROXY",
	"http_proxy",
	"https_proxy",
	"no_proxy",
	"SSL_CERT_FILE",
	"SSL_CERT_DIR",
	"REQUESTS_CA_BUNDLE",
];

/**
 * @param   {Object} [env]  defaults to process.env
 * @returns {Object}        only the CERTBOT_ENV_KEYS that are set
 */
const certbotEnv = (env = process.env) =>
	Object.fromEntries(CERTBOT_ENV_KEYS.filter((key) => env[key] !== undefined).map((key) => [key, env[key]]));

// the runs of certbot and of pip (plugin installs) going on now, so the challenge cleanup never deletes a TXT record
// beside a run it cannot see inside (the DNS plugins do not report which record they use)
let running = 0;

/** @returns {number} how many certbot runs and plugin installs of this instance are going on */
const certbotRunning = () => running;

const counted = async (run) => {
	running += 1;
	try {
		return await run();
	} finally {
		running -= 1;
	}
};

/**
 * @param   {String[]} args
 * @param   {Object} [options]  more execFile options (a timeout), spread after env
 * @returns {Promise<String>}
 */
const runCertbot = (args, options = {}) =>
	counted(() => utils.execFile("certbot", args, { env: certbotEnv(), ...options }));

const pinOf = ({ package_name: name, version }) => `${name}==${version}`;
const pipInstall = (...args) => ["install", "--no-cache-dir", "--constraint", CERTBOT_CONSTRAINTS, ...args];

/**
 * The pip runs that install a plugin, in order, each against the image's certbot versions and never upgrading anything
 * already installed: one run with the pinned plugin and the packages it forgets to declare (extra_packages). A plugin
 * whose declared certbot limit only looks like a conflict (ignore_certbot_limit) takes two: its own dependencies
 * (extra_packages), then the plugin alone without its declared dependencies.
 *
 * @param   {Object} plugin  an entry of ../certbot/dns-plugins.json
 * @returns {String[][]}
 */
const pluginInstallSteps = (plugin) => {
	const extra = (plugin.extra_packages ?? []).map(pinOf);
	if (plugin.ignore_certbot_limit !== true) return [pipInstall(pinOf(plugin), ...extra)];
	return [...(extra.length > 0 ? [pipInstall(...extra)] : []), pipInstall("--no-deps", pinOf(plugin))];
};

/**
 * A deprecated provider (its service is gone, its plugin needs an older certbot than the image's, or a new plugin with
 * other credential keys replaces it) keeps working for what already uses it, but is not offered for new certificates
 * and DNS credentials. A key that is not in the list (a removed provider) is refused as unknown.
 *
 * @param {String} pluginKey
 */
const assertProviderForNew = (pluginKey) => {
	if (!dnsPlugins[pluginKey]) throw new errs.ValidationError(`Unknown DNS provider '${pluginKey}'`);
	if (dnsPlugins[pluginKey].deprecated === true) {
		throw new errs.ValidationError(
			`The DNS provider ${dnsPlugins[pluginKey].name} is no longer supported for new certificates`,
		);
	}
};

const runPip = (args) => utils.execFile("pip", args, { env: certbotEnv() });

/**
 * Installs a certbot plugin given its key in ../certbot/dns-plugins.json
 *
 * @param   {string}  pluginKey
 * @returns {Promise<string>}  pip's output
 */
const installPlugin = async (pluginKey) => {
	if (dnsPlugins[pluginKey]?.package_name === undefined) {
		throw new errs.ItemNotFoundError(pluginKey);
	}

	const plugin = dnsPlugins[pluginKey];
	return await counted(async () => {
		logger.start(`Installing ${pluginKey}...`);
		const output = [];
		for (const args of pluginInstallSteps(plugin)) output.push(await runPip(args));
		logger.complete(`Installed ${pluginKey}`);
		return output.join("\n");
	});
};

/**
 * @param {array} pluginKeys
 */
const installPlugins = async (pluginKeys) => {
	let failed;
	for (const pluginKey of pluginKeys) {
		try {
			await installPlugin(pluginKey);
		} catch (err) {
			logger.error(err.message);
			failed ??= err;
		}
	}
	if (failed) {
		throw new errs.CommandError("Some plugins failed to install. Please check the logs above", { cause: failed });
	}
};

export {
	assertProviderForNew,
	CERTBOT_CONSTRAINTS,
	certbotEnv,
	certbotRunning,
	installPlugin,
	installPlugins,
	pluginInstallSteps,
	runCertbot,
};
