import assert from "node:assert/strict";
import { cp, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, beforeEach, it } from "node:test";
import dnsPlugins from "../certbot/dns-plugins.json" with { type: "json" };
import { setup as setupLogger } from "../logger.js";
import { startApi } from "./support/api.js";
import {
	acmeDirectory,
	certbotSucceeds,
	makeCertificate,
	makeExpiredCertificate,
	normalizedCalls,
} from "./support/certbot.js";

// Certificates whose DNS provider left the list (CloudXNS, Google Domains, the old DreamHost) or got another plugin
// under the same key (Oracle Cloud)

const CERTS = "/nginx/certificates";
const ACME = "https://acme.example.test/directory";
const CLOUDXNS = /^The DNS provider CloudXNS was removed because the service is closed\./u;
const GOOGLE = /^The DNS provider Google Domains was removed because the service is closed\./u;
const DREAMHOST = /^The old DNS provider DreamHost was removed because DreamHost closed the API it used\./u;
const INI = "/run/npmpro/certbot.ini";

let api;
let admin;
let pair;
let expired;
let internalCertificate;
let seen;

const conf = (id) => path.join(api.root, `data/tls/certbot/renewal/npm-${id}.conf`);
const commands = async () => [...(await normalizedCalls(api)), ...(await normalizedCalls(api, "pip"))];
const run = async () => {
	internalCertificate.intervalProcessing = false;
	await internalCertificate.processExpiringHosts();
};

// a certificate an older version requested: the row, its files and a renewal conf that names the old plugin
const oldCertificate = async (provider, authenticator, extra = {}) => {
	const name = `${provider}-${Math.random().toString(36).slice(2, 8)}.example.com`;
	const made = await admin.post(CERTS, { provider: "letsencrypt", domain_names: [name] });
	if (made.status !== 201) throw new Error(made.text);
	const { id } = made.body;
	const { defaultSecretBox } = await import("../lib/secret-box.js");
	const [credential] = await api.db("npmpro_dns_credential").insert({
		owner_user_id: 1,
		name,
		provider,
		values: defaultSecretBox.encrypt({ ini: "some_key = OLD-KEY" }),
		created_on: "2026-01-01 00:00:00",
		modified_on: "2026-01-01 00:00:00",
	});
	await api
		.db("certificate")
		.where({ id })
		.update({
			npmpro_dns_challenge: 1,
			npmpro_dns_provider: provider,
			npmpro_dns_credential_id: credential,
			...extra,
		});
	await writeFile(conf(id), `[renewalparams]\nserver = ${ACME}\nauthenticator = ${authenticator}\n`);
	return id;
};
const due = async (id) => {
	await api.db("certificate").where({ id }).update({ expires_on: "2020-06-01 00:00:00" });
	await cp(expired.certificate, path.join(api.root, `data/tls/certbot/live/npm-${id}/fullchain.pem`));
};
const failure = (id) => seen.find((one) => one.type === "certificate.renewal_failed" && one.data.id === id)?.data.error;

before(async () => {
	api = await startApi({ env: { ACME_SERVER: ACME, NPMPRO_TEST_OUTBOUND: "mock" } });
	api.outside.dns.set("acme.example.test", "192.0.2.50");
	acmeDirectory(api, ACME);
	admin = await api.admin();
	pair = await makeCertificate(path.join(api.root, "fake"), "a.example.com");
	expired = await makeExpiredCertificate(path.join(api.root, "fake"), "old.example.com");
	internalCertificate = (await import("../internal/certificate.js")).default;
	const { notify } = await import("../internal/notify.js");
	notify.registerChannel({
		id: "fake",
		accepts: () => true,
		targets: (envelope) => {
			seen.push(envelope);
			return Promise.resolve([]);
		},
	});
});
beforeEach(async () => {
	seen = [];
	await certbotSucceeds(api, pair);
	await api.db("certificate").delete();
});
after(() => api?.stop());

it("refuses a renewal and a new request at once, names the provider and says what to do, without pip or certbot", async () => {
	for (const [provider, authenticator, message] of [
		["cloudxns", "dns-cloudxns", CLOUDXNS],
		["googledomains", "dns-google-domains", GOOGLE],
		["dreamhost", "dns-dreamhost", DREAMHOST],
	]) {
		const id = await oldCertificate(provider, authenticator);
		await api.outside.clearCalls();
		const renewed = await admin.post(`${CERTS}/${id}/renew`, {});
		assert.equal(renewed.status, 400, renewed.text);
		assert.match(renewed.body.error.message, message);
		const changed = await admin.put(`${CERTS}/${id}/domains`, { domain_names: ["new.example.com"] });
		assert.equal(changed.status, 400, changed.text);
		assert.match(changed.body.error.message, message);
		assert.deepEqual(await commands(), []);
	}
});

it("the failed-renewal message of a timer run says that the provider was removed, another certificate keeps its own text", async () => {
	const removed = await oldCertificate("cloudxns", "dns-cloudxns");
	const other = await oldCertificate("cloudflare", "dns-cloudflare");
	await due(removed);
	await due(other);
	await api.outside.hookCommand("certbot", "#!/bin/sh\necho 'Some certbot text' >&2\nexit 1\n");
	await run();
	assert.match(failure(removed), CLOUDXNS);
	assert.equal(failure(other), "Some certbot text");
});

it("the start logs one line per certificate of a removed provider, installs the others and does not fail", async () => {
	const first = await oldCertificate("cloudxns", "dns-cloudxns");
	const second = await oldCertificate("dreamhost", "dns-dreamhost");
	await oldCertificate("cloudflare", "dns-cloudflare");
	const lines = [];
	const { warn } = setupLogger;
	setupLogger.warn = (text) => lines.push(text);
	await api.outside.clearCalls();
	try {
		await (await import("../setup.js")).default();
	} finally {
		setupLogger.warn = warn;
	}
	const about = lines.filter((line) => line.startsWith("Cert #"));
	assert.equal(about.length, 2);
	assert.match(about.find((line) => line.startsWith(`Cert #${first}: `)).slice(`Cert #${first}: `.length), CLOUDXNS);
	assert.match(
		about.find((line) => line.startsWith(`Cert #${second}: `)).slice(`Cert #${second}: `.length),
		DREAMHOST,
	);
	const pips = await normalizedCalls(api, "pip");
	assert.equal(pips.length, 1);
	assert.ok(pips[0].endsWith(` certbot-dns-cloudflare==${dnsPlugins.cloudflare.version}`));
});

it("renews an Oracle certificate of the old plugin with the new one, by certbot's own arguments", async () => {
	const id = await oldCertificate("oci", "dns-oci", { npmpro_propagation_seconds: 90 });
	const switched = `--authenticator dns-oraclecloud --dns-oraclecloud-credentials /tmp/certbot-credentials/credentials-${id} --dns-oraclecloud-propagation-seconds 90`;
	await api.outside.clearCalls();
	assert.equal((await admin.post(`${CERTS}/${id}/renew`, {})).status, 200);
	const renew = `certbot --config ${INI} renew --cert-name npm-${id} --new-key --force-renewal`;
	assert.equal((await normalizedCalls(api))[0], `${renew} ${switched}`);

	// the timer: a run of its own before the common one
	await api.outside.clearCalls();
	await run();
	assert.deepEqual(await normalizedCalls(api), [
		`certbot --config ${INI} renew --quiet --cert-name npm-${id} ${switched}`,
		`certbot --config ${INI} renew --quiet`,
	]);

	// certbot wrote the new plugin into the conf: an ordinary renewal from then on
	await writeFile(conf(id), `[renewalparams]\nserver = ${ACME}\nauthenticator = dns-oraclecloud\n`);
	await api.outside.clearCalls();
	assert.equal((await admin.post(`${CERTS}/${id}/renew`, {})).status, 200);
	assert.equal((await normalizedCalls(api))[0], renew);
	await api.outside.clearCalls();
	await run();
	assert.deepEqual(await normalizedCalls(api), [`certbot --config ${INI} renew --quiet`]);
});

it("a failed switch reports its own text, without a credential value, and the common run still happens", async () => {
	const id = await oldCertificate("oci", "dns-oci");
	await due(id);
	await api.outside.clearCalls();
	await api.outside.hookCommand(
		"certbot",
		"#!/bin/sh\ncase \"$*\" in *dns-oraclecloud*) echo 'OCI said no to OLD-KEY' >&2; exit 1 ;; esac\necho 'the dns-oci plugin is missing' >&2\nexit 1\n",
	);
	await run();
	assert.equal(failure(id), "OCI said no to ***");
	assert.equal((await normalizedCalls(api)).at(-1), `certbot --config ${INI} renew --quiet`);
});

it("a stale removed provider key on a certificate of the HTTP challenge changes no failure text", async () => {
	const id = await oldCertificate("cloudxns", "webroot", { npmpro_dns_challenge: 0 });
	await due(id);
	await api.outside.hookCommand("certbot", "#!/bin/sh\necho 'Some http failure' >&2\nexit 1\n");
	await run();
	assert.equal(failure(id), "Some http failure");
});

it("the start logs one line, not two, for a removed provider's certificate without a credential", async () => {
	const id = await oldCertificate("cloudxns", "dns-cloudxns", { npmpro_dns_credential_id: null });
	const lines = [];
	const { warn, error } = setupLogger;
	setupLogger.warn = (text) => lines.push(text);
	setupLogger.error = (text) => lines.push(text);
	try {
		await (await import("../setup.js")).default();
	} finally {
		setupLogger.warn = warn;
		setupLogger.error = error;
	}
	const about = lines.filter((line) => line.startsWith(`Cert #${id}: `));
	assert.equal(about.length, 1, about.join(" | "));
	assert.match(about[0].slice(`Cert #${id}: `.length), CLOUDXNS);
});

it("an Oracle certificate that is not due gets a switch run that cannot force a renewal; an HTTP one gets none", async () => {
	const id = await oldCertificate("oci", "dns-oci");
	await oldCertificate("oci", "dns-oci", { npmpro_dns_challenge: 0 });
	await api.outside.clearCalls();
	await run();
	const calls = await normalizedCalls(api);
	assert.equal(calls.length, 2, calls.join(" | "));
	assert.ok(calls[0].includes(`--cert-name npm-${id} `) && calls[0].includes("dns-oraclecloud"));
	assert.equal(calls[0].includes("--force-renewal") || calls[0].includes("--new-key"), false);
	assert.equal(calls[1], `certbot --config ${INI} renew --quiet`);
});
