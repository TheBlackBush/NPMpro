import dnsPlugins from "../certbot/dns-plugins.json" with { type: "json" };
import { installPlugins } from "../lib/certbot.js";
import { missingProviderMessage } from "../lib/removed-dns-providers.js";
import { setup as logger } from "../logger.js";
import certificateModel from "../models/certificate.js";
import internalDnsCredential from "./dns-credential.js";

// the plugins this process installed: a plugin lives in the image's venv, so a restart installs them again
const installed = new Set();

/**
 * Writes the credential files of the DNS-challenge certificates and installs their certbot plugins, so a certificate
 * that came with a restore or a merge, or whose plugin is missing, can renew. A failure is logged, never thrown.
 *
 * @param {Object[]} certificates  Let's Encrypt rows
 * @param {Object}   [options]
 * @param {boolean}  [options.quiet]  a credential that cannot be written (blank, undecryptable) or a removed provider
 *                                    is skipped without a log line: the start already names it, a restore or a timer
 *                                    run would repeat it
 */
const installCertificatePlugins = async (certificates, { quiet = false } = {}) => {
	const plugins = [];
	for (const certificate of certificates) {
		if (!certificate.npmpro_dns_challenge) continue;
		if (dnsPlugins[certificate.npmpro_dns_provider]?.package_name === undefined) {
			if (!quiet)
				logger.warn(`Cert #${certificate.id}: ${missingProviderMessage(certificate.npmpro_dns_provider)}`);
			continue;
		}
		if (!installed.has(certificate.npmpro_dns_provider) && !plugins.includes(certificate.npmpro_dns_provider)) {
			plugins.push(certificate.npmpro_dns_provider);
		}
		// a removed provider gets no file: nothing renews with it, and its one log line is the one above (at the start)
		try {
			await internalDnsCredential.writeCertificateFile(certificate);
		} catch (err) {
			if (!quiet) logger.error(`Cert #${certificate.id}: ${err.message}`);
		}
	}
	if (plugins.length === 0) return;

	try {
		await installPlugins(plugins);
		for (const key of plugins) installed.add(key);
		logger.info(`Added Certbot plugins ${plugins.join(", ")}`);
	} catch (err) {
		// nothing is remembered, so the next run tries every plugin again
		logger.error(err.message);
	}
};

/** The plugins of every stored Let's Encrypt certificate; a database error is logged, never thrown (a restore or merge). */
const installStoredCertificatePlugins = async () => {
	try {
		await installCertificatePlugins(await certificateModel.query().where("provider", "letsencrypt"), {
			quiet: true,
		});
	} catch (err) {
		logger.error(`Certbot plugins not installed: ${err.message}`);
	}
};

export { installCertificatePlugins, installStoredCertificatePlugins };
