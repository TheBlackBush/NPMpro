import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import dnsPlugins from "./certbot/dns-plugins.json" with { type: "json" };
import internalDnsCredential from "./internal/dns-credential.js";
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
import { installPlugins } from "./lib/certbot.js";
import { missingUpstreams } from "./lib/forward-auth.js";
import { rooted } from "./lib/paths.js";
import { missingProviderMessage } from "./lib/removed-dns-providers.js";
import { effectiveEnv } from "./lib/runtime-config.js";
import { setup as logger } from "./logger.js";
import certificateModel from "./models/certificate.js";
import settingModel from "./models/setting.js";
import userModel from "./models/user.js";

/**
 * Creates a default admin users if one doesn't already exist in the database
 *
 * @returns {Promise}
 */
const setupDefaultUser = async () => {
	const initialAdminEmail = process.env.INITIAL_ADMIN_EMAIL?.trim();
	const initialAdminPassword = process.env.INITIAL_ADMIN_PASSWORD;

	// only without active users and with both variables set; otherwise the setup wizard runs
	// Kept for automated deployments that set both variables.

	if (!initialAdminEmail || !initialAdminPassword) {
		return;
	}

	const userIsetup = await isSetup();
	if (!userIsetup) {
		logger.info("Creating the first administrator from INITIAL_ADMIN_EMAIL");

		const access = new Access(null);
		await access.load(true);

		const user = await internalUser.create(access, {
			email: initialAdminEmail,
			name: "Administrator",
			roles: ["admin"],
			auth: {
				type: "password",
				secret: initialAdminPassword,
			},
		});
		logger.info(`Created the first administrator (user ${user.id})`);
	}
};

/**
 * Creates default settings if they don't already exist in the database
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

	await settingModel.query().deleteById("oidc-config");

	await regenerateDefaultSite();
};

/**
 * Installs all Certbot plugins which are required for an installed certificate
 *
 * @returns {Promise}
 */
const setupCertbotPlugins = async () => {
	const plugins = [];

	for (const certificate of await certificateModel.query().where("provider", "letsencrypt")) {
		if (certificate.npmpro_dns_challenge) {
			if (dnsPlugins[certificate.npmpro_dns_provider]?.package_name === undefined) {
				logger.warn(`Cert #${certificate.id}: ${missingProviderMessage(certificate.npmpro_dns_provider)}`);
			} else {
				if (!plugins.includes(certificate.npmpro_dns_provider)) plugins.push(certificate.npmpro_dns_provider);
				// a removed provider gets no file: nothing renews with it, and its one log line is the one above
				try {
					await internalDnsCredential.writeCertificateFile(certificate);
				} catch (err) {
					logger.error(`Cert #${certificate.id}: ${err.message}`);
				}
			}
		}
	}

	try {
		await installPlugins(plugins);
	} catch (err) {
		logger.error(err.message);
		return;
	}

	if (plugins.length > 0) {
		logger.info(`Added Certbot plugins ${plugins.join(", ")}`);
	}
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
