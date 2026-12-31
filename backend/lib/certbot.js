import dnsPlugins from "../certbot/dns-plugins.json" with { type: "json" };
import { certbot as logger } from "../logger.js";
import { cleanCertbotMessage, hideCredentialLine } from "./certbot-message.js";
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

// the certbot and pip runs going on now: the challenge cleanup never deletes a TXT record beside a run it cannot see
// inside (the DNS plugins do not report which record they use)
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
 * Runs certbot. A credential line it quotes is hidden in its output and in the error, before anything logs or sends it.
 *
 * @param   {String[]} args
 * @param   {Object} [options]  more execFile options (a timeout), spread after env
 * @returns {Promise<String>}
 */
const runCertbot = (args, options = {}) =>
	counted(async () => {
		try {
			return hideCredentialLine(await utils.execFile("certbot", args, { env: certbotEnv(), ...options }));
		} catch (error) {
			const message = hideCredentialLine(error.message);
			if (message === error.message) throw error;
			// without its cause, which holds the raw output
			throw new errs.CommandError(message);
		}
	});

const pinOf = ({ package_name: name, version }) => `${name}==${version}`;
const pipInstall = (...args) => ["install", "--no-cache-dir", "--constraint", CERTBOT_CONSTRAINTS, ...args];

/**
 * The pip runs that install a plugin, in order, each against the image's certbot versions and never upgrading anything
 * installed: one run with the pinned plugin and its extra_packages (packages it forgets to declare); a plugin whose
 * declared certbot limit only looks like a conflict (ignore_certbot_limit) takes two: its extra_packages, then the
 * plugin alone with --no-deps.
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
 * A deprecated provider keeps working for what already uses it, but is not offered for new certificates and DNS
 * credentials. A key that is not in the list (a removed provider) is refused as unknown.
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

// a stalled download must not hold a restore or a renewal run for ever
const PIP_TIMEOUT = 300_000;
const runPip = (args) => utils.execFile("pip", args, { env: certbotEnv(), timeout: PIP_TIMEOUT });

// a run of `certbot --version` normally takes 0.2 to 0.5 s; a hang must not hold the install queue
const CHECK_TIMEOUT = 60_000;
const REMOVE_SCRIPT = `${import.meta.dirname}/remove-package.py`;

/**
 * certbot loads every installed plugin at every start and exits when one of them does not load, whatever it is asked
 *
 * @returns {Promise<?{text: ?string}>}  null when certbot starts; else why it does not, text null when it said nothing
 *          (a missing binary, a timeout): such a failure says nothing about a plugin
 */
const certbotProblem = async () => {
	try {
		await runCertbot(["--version"], { timeout: CHECK_TIMEOUT });
		return null;
	} catch (err) {
		const raw = String(err.message ?? "").trim();
		return { text: raw === "" ? null : cleanCertbotMessage(raw) };
	}
};

/** Takes a plugin that stops certbot out again and throws what happened */
const removeBrokenPlugin = async (plugin, problem) => {
	try {
		await utils.execFile("python3", ["-P", REMOVE_SCRIPT, plugin.package_name], { env: certbotEnv() });
	} catch (err) {
		logger.error(`Uninstalling ${plugin.package_name} failed: ${err.message}`);
		throw new errs.CommandError(
			`The certbot plugin of the DNS provider ${plugin.name} stops certbot and could not be removed: ${err.message || "no message"}. certbot says: ${problem}`,
		);
	}
	const left = await certbotProblem();
	throw new errs.CommandError(
		left === null
			? `The certbot plugin of the DNS provider ${plugin.name} was removed again because certbot does not start with it: ${problem}`
			: `certbot does not start after the install of the plugin of the DNS provider ${plugin.name}, also without it: ${left.text ?? "no message"}`,
	);
};

// one install at a time: the check after it must see only its own plugin
let lastInstall = Promise.resolve();
const oneAtATime = (run) => {
	const result = lastInstall.then(run);
	lastInstall = result.catch(() => {});
	return result;
};

/**
 * Installs a certbot plugin given its key in ../certbot/dns-plugins.json and checks that certbot still starts; a plugin
 * that stops certbot (while certbot started before) is uninstalled again, so the other certificates keep renewing
 *
 * @param   {string}  pluginKey
 * @returns {Promise<string>}  pip's output
 */
const installPlugin = async (pluginKey) => {
	if (dnsPlugins[pluginKey]?.package_name === undefined) {
		throw new errs.ItemNotFoundError(pluginKey);
	}

	const plugin = dnsPlugins[pluginKey];
	return await counted(() =>
		oneAtATime(async () => {
			logger.start(`Installing ${pluginKey}...`);
			const before = await certbotProblem();
			const output = [];
			for (const args of pluginInstallSteps(plugin)) output.push(await runPip(args));
			const after = await certbotProblem();
			if (after !== null) {
				const text = after.text ?? "no message";
				if (before !== null) {
					throw new errs.CommandError(
						`certbot does not start before the install of the plugin of the DNS provider ${plugin.name} either: ${text}`,
					);
				}
				if (after.text === null) {
					throw new errs.CommandError(
						`certbot could not be checked after the install of the plugin of the DNS provider ${plugin.name}, the plugin stays`,
					);
				}
				await removeBrokenPlugin(plugin, text);
			}
			logger.complete(`Installed ${pluginKey}`);
			return output.join("\n");
		}),
	);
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
