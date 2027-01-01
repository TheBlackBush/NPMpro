import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { installCertificatePlugins } from "./internal/certificate-plugins.js";
import internalHost from "./internal/host.js";
import internalNginx from "./internal/nginx.js";
import internalProxyHost from "./internal/proxy-host.js";
import {
	HOST_TYPES,
	loadEnabledHosts,
	rebuildAccessListFiles,
	regenerateAllHosts,
	regenerateDefaultSite,
} from "./internal/regenerate.js";
import internalUser from "./internal/user.js";
import Access from "./lib/access.js";
import { aioHost } from "./lib/aio-host.js";
import { missingUpstreams } from "./lib/forward-auth.js";
import { needsChange } from "./lib/password-rules.js";
import { rooted } from "./lib/paths.js";
import { effectiveEnv } from "./lib/runtime-config.js";
import { normalizeUsername } from "./lib/username.js";
import { setup as logger } from "./logger.js";
import certificateModel from "./models/certificate.js";
import settingModel from "./models/setting.js";
import userModel from "./models/user.js";

/**
 * Creates the first administrator from INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD when no user exists, with the
 * username of INITIAL_ADMIN_USERNAME when it is a valid one
 *
 * @returns {Promise}
 */
const setupDefaultUser = async () => {
	const initialAdminEmail = process.env.INITIAL_ADMIN_EMAIL?.trim();
	const initialAdminPassword = process.env.INITIAL_ADMIN_PASSWORD;

	// only when both variables are set (for automated deployments) and no user exists; otherwise the setup wizard runs

	if (!initialAdminEmail || !initialAdminPassword) {
		return;
	}

	const userIsetup = await isSetup();
	if (!userIsetup) {
		logger.info("Creating the first administrator from INITIAL_ADMIN_EMAIL");

		const access = new Access(null);
		await access.load(true);

		const initialAdminUsername = process.env.INITIAL_ADMIN_USERNAME?.trim();
		const username = normalizeUsername(initialAdminUsername);
		if (initialAdminUsername && !username) {
			logger.warn(
				"INITIAL_ADMIN_USERNAME is not a valid username (2 to 32 letters, digits, dots, dashes or underscores, first and last a letter or digit): the first administrator is created without a username",
			);
		}

		const account = {
			email: initialAdminEmail,
			npmpro_username: username,
			name: "Administrator",
			roles: ["admin"],
			auth: {
				type: "password",
				secret: initialAdminPassword,
			},
		};
		// an automated install has nobody to ask for another password: it is always created
		const user = await internalUser.create(access, account, { allowSignInName: true });
		logger.info(`Created the first administrator (user ${user.id})`);
		const names = { email: user.email, username: user.npmpro_username, name: user.name };
		if (await needsChange(initialAdminPassword, names)) {
			logger.warn("The password of the first administrator is not safe: change it in the account settings");
		}
	}
};

/**
 * Adds the default site setting when it is missing, then regenerates the default site
 *
 * @returns {Promise}
 */
const setupDefaultSettings = async () => {
	if (!(await settingModel.query().select("id").where({ id: "default-site" }).first())?.id) {
		await settingModel.query().insert({
			id: "default-site",
			name: "Default Site",
			description: "What to show when Nginx is hit with an unknown Host",
			value: process.env.INITIAL_DEFAULT_PAGE || "congratulations",
			meta: {},
		});
		logger.info("Default settings added");
	}

	await regenerateDefaultSite();
};

/**
 * Installs all Certbot plugins which are required for an installed certificate
 *
 * @returns {Promise}
 */
const setupCertbotPlugins = async () => {
	await installCertificatePlugins(await certificateModel.query().where("provider", "letsencrypt"));
};

/**
 * Regenerates host configs. All enabled hosts when an env or the template version changed, otherwise only enabled
 * hosts whose config file is missing, e.g. because a previous start stopped before regenerating them.
 *
 * @returns {Promise}
 */
const regenerateHosts = async () => {
	const regenerateAll = process.env.REGENERATE_ALL === "true";

	if (regenerateAll) {
		// host saves only write the merged files: a single-list file may still hold a line an older version wrote
		try {
			await rebuildAccessListFiles();
		} catch (err) {
			logger.error(`Access list files not rebuilt, save each access list once: ${err.message}`);
		}
		const hosts = await loadEnabledHosts();
		await regenerateAllHosts(hosts);
		await writeFile(rooted("/data/npmpro/env.sha512sum"), process.env.ENV_SHA512SUM);
		logger.info(`Regenerated ${hosts.length} host config(s)`);
		return;
	}

	let regenerated = 0;
	for (const [model, hostType, graph] of HOST_TYPES) {
		for (const host of await model.query().where("enabled", 1).withGraphFetched(graph)) {
			const configFile = internalNginx.getConfigName(hostType, host.id);
			// a config nginx rejected is kept as .err, regenerating it on every start would only fail again
			if (existsSync(configFile) || existsSync(`${configFile}.err`)) continue;
			// a proxy host that waits for a forward authentication upstream has no config on purpose: it is only marked
			if (hostType === "proxy_host" && missingUpstreams(host, effectiveEnv()).length > 0) {
				if (host.npmpro_nginx_online) await internalNginx.markMissingUpstream(hostType, host);
				continue;
			}
			// launch.sh and the startup apply fetched the OCSP responses, the reload below fetches the rest once
			await internalNginx.configure(model, hostType, host, { skipReload: true, fetchMissingOcsp: false });
			regenerated++;
		}
	}

	if (regenerated > 0) {
		logger.warn(`Regenerated ${regenerated} host config(s) that were missing`);
		await internalNginx.reload();
	}
};

/**
 * Creates the AIO proxy host if enabled and not already present
 *
 * @returns {Promise}
 */
const setupAio = async () => {
	const domain = process.env.NC_DOMAIN;
	if (process.env.NC_AIO !== "true" || !domain) return;
	if ((await internalHost.isHostnameTaken(domain)).is_taken) return;

	const access = new Access(null);
	await access.load(true);

	try {
		await internalProxyHost.create(access, aioHost(domain));
		logger.info("AIO proxy host created");
	} catch (err) {
		logger.error(`AIO proxy host setup failed, create it manually in the NPMpro UI: ${err.message}`);
	}
};

export const isSetup = async () => {
	const row = await userModel.query().select("id").first();
	return row?.id > 0;
};

export default async () => {
	await setupDefaultUser();
	await setupDefaultSettings();
	await setupCertbotPlugins();
	await regenerateHosts();
	await setupAio();
};
