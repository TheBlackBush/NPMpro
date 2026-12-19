import dnsPlugins from "../certbot/dns-plugins.json" with { type: "json" };
import { installPlugins } from "../lib/certbot.js";
import { missingProviderMessage } from "../lib/removed-dns-providers.js";
import { setup as logger } from "../logger.js";
import internalDnsCredential from "./dns-credential.js";

// the plugins this process installed: a plugin lives in the image's venv, so a restart installs them again
const installed = new Set();

/**
 * Writes the credential files of the DNS-challenge certificates and installs their certbot plugins, so a certificate
 * that came with a restore or a merge, or whose plugin is missing, can renew. A failure is logged, never thrown.
 *
 * @param {Object[]} certificates  Let's Encrypt rows
 */
const installCertificatePlugins = async (certificates) => {
	const plugins = [];
	for (const certificate of certificates) {
		if (!certificate.npmpro_dns_challenge) continue;
		if (dnsPlugins[certificate.npmpro_dns_provider]?.package_name === undefined) {
			logger.warn(`Cert #${certificate.id}: ${missingProviderMessage(certificate.npmpro_dns_provider)}`);
			continue;
		}
		if (!installed.has(certificate.npmpro_dns_provider) && !plugins.includes(certificate.npmpro_dns_provider)) {
			plugins.push(certificate.npmpro_dns_provider);
		}
		// a removed provider gets no file: nothing renews with it, and its one log line is the one above
		try {
			await internalDnsCredential.writeCertificateFile(certificate);
		} catch (err) {
			logger.error(`Cert #${certificate.id}: ${err.message}`);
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

export { installCertificatePlugins };
