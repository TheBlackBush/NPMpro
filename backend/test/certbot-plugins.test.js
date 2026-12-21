import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import renovate from "../../renovate.json" with { type: "json" };
import dnsFields from "../certbot/dns-fields.json" with { type: "json" };
import dnsPlugins from "../certbot/dns-plugins.json" with { type: "json" };
import { assertProviderForNew, CERTBOT_CONSTRAINTS, certbotEnv, pluginInstallSteps } from "../lib/certbot.js";

const VERSION = /^\d+(?:\.\d+)*(?:(?:a|b|rc|\.post|\.dev)\d+)?$/u;
const IPP_CREDENTIALS = /^dns_ipp_acme_api_key = /mu;
const BAIDU_ACCESS_KEY = /^dns_baidu_access_key = /mu;
const BAIDU_SECRET_KEY = /^dns_baidu_secret_key = /mu;
const BEGET_DNS_USERNAME = /^dns_beget_plugin_username = /mu;
const BEGET_DNS_PASSWORD = /^dns_beget_plugin_password = /mu;
const BEGET_OLD_USERNAME = /^beget_plugin_username = /mu;
const INSTALL = ["install", "--no-cache-dir", "--constraint", CERTBOT_CONSTRAINTS];
const CERTBOT_VERSION = /^\d+\.\d+\.\d+$/u;

it("pins every DNS plugin to an exact version", () => {
	for (const [key, plugin] of Object.entries(dnsPlugins)) {
		assert.match(plugin.version, VERSION, key);
		assert.ok(plugin.deprecated === undefined || plugin.deprecated === true, key);
	}
});

it("installs a plugin pinned, against the image's certbot constraints, without upgrading", () => {
	const steps = pluginInstallSteps({ package_name: "certbot-dns-example", version: "1.2.3" });
	assert.deepEqual(steps, [[...INSTALL, "certbot-dns-example==1.2.3"]]);
	assert.equal(steps.flat().includes("--upgrade"), false);
});

it("installs the packages a plugin forgets to declare in the plugin's own pip run", () => {
	assert.deepEqual(pluginInstallSteps(dnsPlugins.freedns), [
		[...INSTALL, "certbot-dns-freedns==0.2.0", "zope.interface==8.7"],
	]);
	assert.deepEqual(pluginInstallSteps(dnsPlugins.isset), [
		[...INSTALL, "certbot-dns-isset==0.0.3", "tldextract==5.4.0"],
	]);
});

it("installs a plugin with an ignored certbot limit after its dependencies, alone and without its declared ones", () => {
	assert.deepEqual(pluginInstallSteps(dnsPlugins.corenetworks), [
		[...INSTALL, "corenetworks==0.2.1", "zope.interface==8.7"],
		[...INSTALL, "--no-deps", "certbot-dns-corenetworks==0.2.1"],
	]);
	assert.deepEqual(pluginInstallSteps(dnsPlugins.dnspod), [
		[...INSTALL, "dnspod-sdk==0.0.2", "zope.interface==8.7"],
		[...INSTALL, "--no-deps", "certbot-dnspod==0.1.4"],
	]);
	// Constellix needs only requests, which the image has
	assert.deepEqual(pluginInstallSteps(dnsPlugins.constellix), [
		[...INSTALL, "--no-deps", "certbot-dns-constellix==0.3.1"],
	]);
});

it("ignores the certbot limit of three plugins and adds packages to six: a new one is a decision", () => {
	const keysWith = (field) => Object.keys(dnsPlugins).filter((key) => dnsPlugins[key][field] !== undefined);
	assert.deepEqual(keysWith("ignore_certbot_limit"), ["constellix", "corenetworks", "dnspod"]);
	assert.deepEqual(keysWith("extra_packages"), ["corenetworks", "dnspod", "freedns", "hover", "isset", "selectelv2"]);
	const extra = Object.values(dnsPlugins).flatMap((plugin) => plugin.extra_packages ?? []);
	for (const { package_name: name, version } of extra) assert.match(version, VERSION, name);
	// plugins share one Python folder, so a package has one version for all of them
	const pins = new Set(extra.map(({ package_name: name, version }) => `${name}==${version}`));
	assert.equal(pins.size, new Set(extra.map((one) => one.package_name)).size);
});

it("gives certbot and pip only the environment they need", () => {
	const env = certbotEnv({
		PATH: "/usr/bin",
		HOME: "/tmp",
		PIP_USER: "1",
		PYTHONUSERBASE: "/tmp/certbot-python",
		HTTPS_PROXY: "http://proxy:3128",
		DB_MYSQL_PASSWORD: "secret",
		OIDC_CLIENT_SECRET: "secret",
		ACME_EAB_HMAC_KEY: "secret",
		COOKIE_SECRET: "secret",
	});
	assert.deepEqual(env, {
		PATH: "/usr/bin",
		HOME: "/tmp",
		PIP_USER: "1",
		PYTHONUSERBASE: "/tmp/certbot-python",
		HTTPS_PROXY: "http://proxy:3128",
	});
});

it("refuses deprecated providers for new certificates and credentials only", () => {
	const deprecated = Object.keys(dnsPlugins).filter((key) => dnsPlugins[key].deprecated);
	assert.deepEqual(deprecated.sort(), ["beget", "godaddy"]);
	for (const key of deprecated) assert.throws(() => assertProviderForNew(key), { status: 400 });
	assert.doesNotThrow(() => assertProviderForNew("cloudflare"));
});

it("lists 90 providers, without the removed ones, and refuses those for new use as unknown", () => {
	assert.equal(Object.keys(dnsPlugins).length, 90);
	for (const key of ["cloudxns", "googledomains", "dreamhost"]) {
		assert.equal(dnsPlugins[key], undefined, key);
		assert.throws(() => assertProviderForNew(key), { status: 400, message: `Unknown DNS provider '${key}'` });
	}
});

it("offers the repaired and replaced providers with their keys", () => {
	const entry = (key) => {
		const { name, package_name, version, full_plugin_name, deprecated, credentials } = dnsPlugins[key];
		return [key, name, `${package_name}==${version}`, full_plugin_name, deprecated === true, credentials];
	};
	assert.deepEqual(["dreamhost-api", "godaddy-v3"].map(entry), [
		[
			"dreamhost-api",
			"DreamHost",
			"certbot-dns-dreamhost-api==1.0.0",
			"dns-dreamhost-api",
			false,
			"dns_dreamhost_api_api_key = your-api-key",
		],
		[
			"godaddy-v3",
			"GoDaddy",
			"certbot-dns-godaddy-v3==3.0.1",
			"dns-godaddy-v3",
			false,
			"dns_godaddy_v3_token = your-personal-access-token",
		],
	]);
	assert.equal(dnsPlugins.godaddy.name, "GoDaddy (old plugin)");
	assert.equal(dnsPlugins.godaddy.package_name, "certbot-dns-godaddy");
	// Oracle keeps its key and its file content, so a saved credential works with the new plugin
	assert.equal(dnsPlugins.oci.full_plugin_name, "dns-oraclecloud");
	assert.equal(dnsPlugins.oci.package_name, "certbot-dns-oraclecloud");
	assert.equal(dnsPlugins.oci.credentials.startsWith("[DEFAULT]\n"), true);
});

it("offers ip-projects and the new Baidu and Beget plugins, and keeps the old Beget plugin for what already uses it", () => {
	const entry = (key) => [
		key,
		dnsPlugins[key]?.package_name,
		dnsPlugins[key]?.full_plugin_name,
		dnsPlugins[key]?.deprecated === true,
	];
	assert.deepEqual(["ipp", "baidu", "beget-dns", "beget"].map(entry), [
		["ipp", "certbot-dns-ipp", "dns-ipp", false],
		// the same plugin name and keys as the package it replaces, so saved credentials and renewal files still fit
		["baidu", "certbot-dns-baidu-bcd", "dns-baidu", false],
		["beget-dns", "certbot-dns-beget-plugin", "dns-beget-plugin", false],
		["beget", "certbot-beget-plugin", "beget-plugin", true],
	]);
	assert.match(dnsPlugins.ipp.credentials, IPP_CREDENTIALS);
	assert.match(dnsPlugins.baidu.credentials, BAIDU_ACCESS_KEY);
	assert.match(dnsPlugins.baidu.credentials, BAIDU_SECRET_KEY);
	assert.match(dnsPlugins["beget-dns"].credentials, BEGET_DNS_USERNAME);
	assert.match(dnsPlugins["beget-dns"].credentials, BEGET_DNS_PASSWORD);
	assert.match(dnsPlugins.beget.credentials, BEGET_OLD_USERNAME);
});

it("offers Neostrada pinned to 0.1.0, certificate only, sorted after Name.com", () => {
	assert.deepEqual(dnsPlugins.neostrada, {
		credentials: "dns_neostrada_api_key = your-api-key",
		full_plugin_name: "dns-neostrada",
		name: "Neostrada",
		package_name: "certbot-dns-neostrada",
		version: "0.1.0",
	});
	// no labelled form, zone listing or Dynamic DNS: the plain INI text box
	assert.equal(dnsFields.neostrada, undefined);
	const keys = Object.keys(dnsPlugins);
	assert.equal(keys.indexOf("neostrada"), keys.indexOf("namecom") + 1);
});

// certbot's own DNS plugins are released with certbot and pinned to the same version
const CERTBOT_DNS_PLUGINS = [
	"cloudflare",
	"digitalocean",
	"dnsimple",
	"dnsmadeeasy",
	"google",
	"linode",
	"luadns",
	"nsone",
	"ovh",
	"rfc2136",
];

const pinnedIn = (file, name) =>
	readFileSync(new URL(`../certbot/${file}`, import.meta.url), "utf8").match(
		new RegExp(`^${name}==(\\S+)`, "mu"),
	)?.[1];

it("pins certbot's own DNS plugins and acme at the certbot version of requirements.in", () => {
	const certbot = pinnedIn("requirements.in", "certbot");
	assert.match(certbot, CERTBOT_VERSION);
	assert.equal(pinnedIn("requirements.txt", "certbot"), certbot);
	// acme is pinned in requirements.in too, so the weekly lock refresh cannot move it without certbot
	assert.equal(pinnedIn("requirements.in", "acme"), certbot);
	assert.equal(pinnedIn("requirements.txt", "acme"), certbot);
	for (const key of CERTBOT_DNS_PLUGINS) {
		assert.equal(dnsPlugins[key].version, certbot, key);
	}
});

// main keeps its own small renovate.json (only the GitHub Actions updates of main): the rules live on develop
const renovateRules = renovate.customManagers ? false : "renovate.json has no custom managers (the main branch)";

it("lets Renovate's DNS plugin manager find the pin of every entry in dns-plugins.json", {
	skip: renovateRules,
}, () => {
	const manager = renovate.customManagers.find((entry) =>
		entry.managerFilePatterns.includes("/^backend/certbot/dns-plugins\\.json$/"),
	);
	assert.equal(manager.matchStrings.length, 1);
	// Renovate runs the pattern with RE2-compatible syntax (named groups, no lookaround): keep it simple
	const text = readFileSync(new URL("../certbot/dns-plugins.json", import.meta.url), "utf8");
	const pins = [...text.matchAll(new RegExp(manager.matchStrings[0], "gu"))].map((match) => match.groups.depName);
	// in file order: the extra packages of an entry, then its plugin
	assert.deepEqual(
		pins,
		Object.values(dnsPlugins).flatMap((plugin) => [
			...(plugin.extra_packages ?? []).map((extra) => extra.package_name),
			plugin.package_name,
		]),
	);
});
