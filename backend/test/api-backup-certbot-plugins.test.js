import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { setup as setupLogger } from "../logger.js";
import { startApi } from "./support/api.js";

// A DNS challenge plugin lives in the image's venv, not in /data: after a restore, a merge or on a timer run it may
// be missing, and certbot cannot renew with it (BE-1).

const BASE = "/backups";
const NOW = "2026-01-01 00:00:00";

let api;
let admin;

const insertCertificate = async (provider, expires = "2099-01-01 00:00:00") => {
	const [inserted] = await api.db("certificate").insert(
		{
			owner_user_id: 1,
			created_on: NOW,
			modified_on: NOW,
			provider: "letsencrypt",
			nice_name: `plugin ${provider}`,
			domain_names: JSON.stringify([`${provider}.example.com`]),
			expires_on: expires,
			meta: "{}",
			npmpro_dns_challenge: 1,
			npmpro_dns_provider: provider,
		},
		["id"],
	);
	return typeof inserted === "object" ? inserted.id : inserted;
};

const installs = async () =>
	(await api.outside.calls()).filter((line) => line.startsWith("pip ") && line.includes("install"));
const keepAndInspect = async (types) => {
	const kept = await admin.post(BASE, { types, secrets: false, keep: true });
	if (kept.status !== 200) throw new Error(kept.text);
	const inspected = await admin.post(`${BASE}/${kept.body.entry.name}/inspect`, {});
	if (inspected.status !== 200) throw new Error(inspected.text);
	return inspected.body.token;
};

before(async () => {
	api = await startApi();
	admin = await api.admin();
});
after(() => api?.stop());

it("a restore installs the plugin of a DNS certificate it brings", async () => {
	const id = await insertCertificate("cloudflare");
	const token = await keepAndInspect(["certificates"]);
	await api.db("certificate").where({ id }).delete();
	await api.outside.clearCalls();
	const done = await admin.post(`${BASE}/restore/${token}`, { types: ["certificates"], confirm: true });
	assert.equal(done.status, 200, done.text);
	assert.equal(
		(await installs()).some((line) => line.includes("certbot-dns-cloudflare")),
		true,
	);
});

it("a merge that adds a DNS certificate installs its plugin", async () => {
	const id = await insertCertificate("digitalocean");
	const token = await keepAndInspect(["certificates"]);
	await api.db("certificate").where({ id }).delete();
	await api.outside.clearCalls();
	const plan = await admin.post(`${BASE}/restore/${token}/plan`, { mode: "merge", types: ["certificates"] });
	assert.equal(plan.status, 200, plan.text);
	const done = await admin.post(`${BASE}/restore/${token}`, {
		mode: "merge",
		types: ["certificates"],
		plan_hash: plan.body.hash,
	});
	assert.equal(done.status, 200, done.text);
	assert.equal(
		(await installs()).some((line) => line.includes("certbot-dns-digitalocean")),
		true,
	);
});

it("a renewal run installs the plugin of a due DNS certificate before certbot renew, and only once", async () => {
	const internalCertificate = (await import("../internal/certificate.js")).default;
	await insertCertificate("linode", "2020-01-01 00:00:00");
	await api.outside.clearCalls();
	internalCertificate.intervalProcessing = false;
	await internalCertificate.processExpiringHosts();
	const calls = await api.outside.calls();
	const install = calls.findIndex((line) => line.startsWith("pip ") && line.includes("certbot-dns-linode"));
	const renew = calls.findIndex((line) => line.startsWith("certbot ") && line.includes(" renew"));
	assert.equal(install >= 0, true, calls.join("\n"));
	assert.equal(renew > install, true, calls.join("\n"));

	await api.outside.clearCalls();
	internalCertificate.intervalProcessing = false;
	await internalCertificate.processExpiringHosts();
	assert.equal(
		(await installs()).some((line) => line.includes("certbot-dns-linode")),
		false,
	);
});

it("a renewal run installs the plugin of a DNS certificate certbot may renew before NPMpro warns about it", async () => {
	const internalCertificate = (await import("../internal/certificate.js")).default;
	// 20 days left: outside the 14-day warning window, inside certbot's own renewal window (a third of 90 days)
	const expires = new Date(Date.now() + 20 * 24 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");
	await insertCertificate("porkbun", expires);
	await api.outside.clearCalls();
	internalCertificate.intervalProcessing = false;
	await internalCertificate.processExpiringHosts();
	assert.equal(
		(await installs()).some((line) => line.includes("certbot-dns-porkbun")),
		true,
	);
});

it("a removed provider is warned about at the start only, not on a restore or a renewal run", async () => {
	const { installCertificatePlugins } = await import("../internal/certificate-plugins.js");
	const row = { id: 991, npmpro_dns_challenge: 1, npmpro_dns_provider: "cloudxns" };
	const lines = [];
	const { warn } = setupLogger;
	setupLogger.warn = (text) => lines.push(String(text));
	try {
		await installCertificatePlugins([row], { quiet: true });
		assert.deepEqual(lines, []);
		await installCertificatePlugins([row]);
	} finally {
		setupLogger.warn = warn;
	}
	assert.equal(lines.length, 1, lines.join("\n"));
	assert.equal(lines[0].includes("CloudXNS was removed"), true, lines[0]);
});

it("a failing install is logged and never fails the restore", async () => {
	const id = await insertCertificate("gandi");
	const token = await keepAndInspect(["certificates"]);
	await api.db("certificate").where({ id }).delete();
	await api.outside.failCommand("pip", "ERROR: no matching distribution");
	const lines = [];
	const { error } = setupLogger;
	setupLogger.error = (text) => lines.push(String(text));
	try {
		const done = await admin.post(`${BASE}/restore/${token}`, { types: ["certificates"], confirm: true });
		assert.equal(done.status, 200, done.text);
	} finally {
		setupLogger.error = error;
		await api.outside.passCommand("pip");
	}
	assert.equal(
		(await installs()).some((line) => line.includes("certbot-dns-gandi")),
		true,
	);
	assert.equal(
		lines.some((line) => line.includes("Some plugins failed to install")),
		true,
		lines.join("\n"),
	);
});

it("a database error while reading the certificates is logged and not thrown", async () => {
	const { installStoredCertificatePlugins } = await import("../internal/certificate-plugins.js");
	const certificateModel = (await import("../models/certificate.js")).default;
	const lines = [];
	const { error } = setupLogger;
	const { query } = certificateModel;
	setupLogger.error = (text) => lines.push(String(text));
	certificateModel.query = () => {
		throw new Error("database is busy");
	};
	try {
		await installStoredCertificatePlugins();
	} finally {
		certificateModel.query = query;
		setupLogger.error = error;
	}
	assert.equal(
		lines.some((line) => line.includes("database is busy")),
		true,
	);
});
