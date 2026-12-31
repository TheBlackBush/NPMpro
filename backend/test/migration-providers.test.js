import assert from "node:assert/strict";
import { it } from "node:test";
import { rebuildRenewalConf } from "../lib/backup/renewal-conf.js";
import { adaptCredential, authenticatorFor } from "../lib/migration/providers.js";

const AUTHENTICATOR = /^authenticator = dns-directadmin$/mu;
const PROPAGATION = /^dns_directadmin_propagation_seconds = 90$/mu;
const HOOK = /hook/u;

it("matches a provider by the keys of its credential", () => {
	const old = "beget_plugin_username = a\nbeget_plugin_password = b";
	const cases = [
		["cloudflare", "dns_cloudflare_api_token = a", "cloudflare", "same"],
		["cloudflare", "dns_cloudflare_email = a\ndns_cloudflare_api_key = b", "cloudflare", "same"],
		// biome-ignore lint/security/noSecrets: a made-up key file
		["google", '{ "type": "service_account" }', "google", "same"],
		["beget", old, "beget", "same"],
		["beget", old.replaceAll("beget_plugin", "dns_beget_plugin"), "beget-dns", "changed"],
		["ip-projects", "dns_ipp_acme_api_key = a", "ipp", "changed"],
		["ispconfig", "dns_ispconfig_username = a", "ispconfig", "check"],
		["he", "dns_hurricane_electric_user = a", "he", "same"],
		["he", "dns_he_user = a", "he", "other"],
		["powerdns", "dns_powerdns_api_url = a", "powerdns", "other"],
		// biome-ignore lint/security/noSecrets: a made-up credential
		["route53", "[default]\naws_access_key_id=a", "route53", "missing"],
	];
	for (const [provider, ini, to, state] of cases) {
		const adapted = adaptCredential(provider, ini);
		assert.deepEqual([adapted.provider, adapted.state], [to, state], `${provider}: ${ini}`);
	}
});

it("renames the keys only when it knows all of them", () => {
	const known =
		"# my server\ndirectadmin_url = https://da.example.com:2222\ndirectadmin_username=u\ndirectadmin_password = p = 1";
	assert.equal(
		adaptCredential("directadmin", known).ini,
		"# my server\ndns_directadmin_url = https://da.example.com:2222\ndns_directadmin_username =u\ndns_directadmin_password = p = 1",
	);
	assert.equal(adaptCredential("directadmin", `${known}\nother = x`).state, "other");
});

it("a rebuilt renewal conf names this version's plugin and keeps the propagation time", () => {
	const credential = adaptCredential("directadmin", "directadmin_url = a");
	const authenticator = authenticatorFor("directadmin", credential);
	const conf = rebuildRenewalConf(
		// biome-ignore lint/security/noSecrets: a made-up renewal conf
		"[renewalparams]\nauthenticator = directadmin\ndirectadmin_propagation_seconds = 90\ndeploy_hook = rm -rf /\n",
		{ id: 3, dataDir: "/data", accounts: new Set(), authenticator },
	);
	assert.match(conf, AUTHENTICATOR);
	assert.match(conf, PROPAGATION);
	assert.doesNotMatch(conf, HOOK);
	assert.equal(authenticatorFor("webroot", null), "webroot");
	assert.equal(authenticatorFor("standalone", null), null);
	assert.equal(authenticatorFor("dns-powerdns", adaptCredential("powerdns", "dns_powerdns_api_url = a")), null);
});

it("a credential with a key the plugin does not have is named for a look, and keeps its renewal", () => {
	const adapted = adaptCredential("cloudflare", "dns_cloudflare_api_token = a\nsomething_else = b");
	assert.equal(adapted.state, "check");
	assert.equal(authenticatorFor("dns-cloudflare", adapted), "dns-cloudflare");
});
