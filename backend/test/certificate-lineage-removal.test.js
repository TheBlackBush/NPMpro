import assert from "node:assert/strict";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, afterEach, before, beforeEach, it } from "node:test";
import { startApi } from "./support/api.js";
import { acmeDirectory, certbotSucceeds, makeCertificate } from "./support/certbot.js";

const CONF_FILE = /^npm-\d+\.conf$/u;
const CREATE_CLEANUP_FAILED = /Could not remove the files of lineage npm-\d+ after a failed request$/u;
const CERTS = "/nginx/certificates";
const ACME = "https://acme.example.test/directory";
let api;
let admin;
let pair;
let removeLineage;
let logged;
const originalLog = console.log;

const certbotPath = (...parts) => path.join(api.root, "data/tls/certbot", ...parts);
const exists = (file) =>
	stat(file).then(
		() => true,
		() => false,
	);
const seed = async (id) => {
	await mkdir(certbotPath("live", `npm-${id}`), { recursive: true });
	await mkdir(certbotPath("archive", `npm-${id}`), { recursive: true });
	await mkdir(certbotPath("renewal"), { recursive: true });
	await writeFile(certbotPath("renewal", `npm-${id}.conf`), "");
};
const present = async (id) => [
	await exists(certbotPath("renewal", `npm-${id}.conf`)),
	await exists(certbotPath("live", `npm-${id}`)),
	await exists(certbotPath("archive", `npm-${id}`)),
];

before(async () => {
	api = await startApi({ env: { ACME_SERVER: ACME, NPMPRO_TEST_OUTBOUND: "mock" } });
	api.outside.dns.set("acme.example.test", "192.0.2.50");
	acmeDirectory(api, ACME);
	admin = await api.admin();
	pair = await makeCertificate(path.join(api.root, "fake"), "lineage.example.com");
	({ removeLineage } = await import("../internal/certificate-acme.js"));
});
beforeEach(async () => {
	await rm(path.join(api.root, "fake/delete.fail"), { force: true });
	await certbotSucceeds(api, pair);
	logged = [];
	console.log = (...args) => logged.push(args.map(String).join(" "));
});

afterEach(() => {
	console.log = originalLog;
});

after(() => api?.stop());

it("removes the lineage files directly when certbot cannot delete the lineage, without logging its output", async () => {
	const made = await admin.post(CERTS, { provider: "letsencrypt", domain_names: ["lineage.example.com"] });
	assert.equal(made.status, 201, made.text);
	const id = made.body.id;
	await seed(id);
	await writeFile(path.join(api.root, "fake/delete.fail"), "Error: could not delete lineage for account 0123abcd\n");
	logged.length = 0;
	const gone = await admin.delete(`${CERTS}/${id}`);
	assert.equal(gone.status, 200, gone.text);
	assert.deepEqual(await present(id), [false, false, false]);
	const own = logged.filter((line) => line.includes(`could not delete lineage npm-${id}`));
	assert.equal(own.length, 1);
	assert.ok(own[0].includes(`Certbot could not delete lineage npm-${id}, its files were removed directly`));
	assert.equal(logged.filter((line) => line.includes("0123abcd")).length, 0);
});

// a certonly that writes the lineage files, then fails
const failingCertonly = () =>
	api.outside.hookCommand(
		"certbot",
		`#!/bin/sh
case "$*" in
	*certonly*)
		rest="\${*##*--cert-name npm-}"; next="\${rest%% *}"
		mkdir -p "${api.root}/data/tls/certbot/renewal" "${api.root}/data/tls/certbot/live/npm-$next" "${api.root}/data/tls/certbot/archive/npm-$next"
		: > "${api.root}/data/tls/certbot/renewal/npm-$next.conf"
		echo "challenge failed" >&2
		exit 1 ;;
esac
exit 0
`,
	);
const certonlyRuns = async () => (await api.outside.calls()).filter((line) => line.includes(" certonly ")).length;

it("removes the lineage files and the row after a failed create", async () => {
	await failingCertonly();
	await api.outside.clearCalls();
	const made = await admin.post(CERTS, { provider: "letsencrypt", domain_names: ["lineage.example.com"] });
	assert.notEqual(made.status, 201);
	assert.equal(await certonlyRuns(), 1);
	const ids = (await readdir(certbotPath("renewal"))).filter((name) => CONF_FILE.test(name));
	assert.equal(
		await api
			.db("certificate")
			.count({ n: "id" })
			.first()
			.then((row) => Number(row.n)),
		0,
	);
	assert.deepEqual(ids, []);
	assert.deepEqual(await readdir(certbotPath("live")), []);
	assert.deepEqual(await readdir(certbotPath("archive")), []);
});

it("warns and still removes the row when the lineage files cannot be removed after a failed create", async () => {
	await failingCertonly();
	await api.outside.clearCalls();
	// archive is a file, so removing archive/npm-<id> fails with ENOTDIR
	await rm(certbotPath("archive"), { recursive: true, force: true });
	await writeFile(certbotPath("archive"), "not a folder");
	logged.length = 0;
	const made = await admin.post(CERTS, { provider: "letsencrypt", domain_names: ["lineage.example.com"] });
	await rm(certbotPath("archive"), { force: true });
	await mkdir(certbotPath("archive"));
	assert.notEqual(made.status, 201);
	assert.equal(await certonlyRuns(), 1);
	const own = logged.filter((line) => CREATE_CLEANUP_FAILED.test(line));
	assert.equal(own.length, 1, logged.join("\n"));
	assert.equal(
		await api
			.db("certificate")
			.count({ n: "id" })
			.first()
			.then((row) => Number(row.n)),
		0,
	);
	for (const dir of ["renewal", "live"]) {
		for (const name of await readdir(certbotPath(dir)))
			await rm(certbotPath(dir, name), { recursive: true, force: true });
	}
});

it("keeps certbot's output out of the log when a delete revokes and deletes", async () => {
	const revokeFails = await admin.post(CERTS, { provider: "letsencrypt", domain_names: ["lineage.example.com"] });
	assert.equal(revokeFails.status, 201, revokeFails.text);
	const revokeWorks = await admin.post(CERTS, { provider: "letsencrypt", domain_names: ["lineage.example.com"] });
	assert.equal(revokeWorks.status, 201, revokeWorks.text);
	// every certbot step prints a marker: revoke fails for the first certificate and succeeds for the second
	await api.outside.hookCommand(
		"certbot",
		`#!/bin/sh
case "$*" in
	*" revoke "*/npm-${revokeFails.body.id}/*|*" revoke "*"--cert-name npm-${revokeFails.body.id} "*)
		echo "REVOKE-FAILED-MARKER account 0123abcd" >&2; exit 1 ;;
	*" revoke "*) echo "REVOKE-DONE-MARKER account 0123abcd"; exit 0 ;;
	*" delete "*) echo "DELETE-DONE-MARKER account 0123abcd"; exit 0 ;;
esac
exit 0
`,
	);
	await api.outside.clearCalls();
	logged.length = 0;
	assert.equal((await admin.delete(`${CERTS}/${revokeFails.body.id}`)).status, 200);
	assert.equal((await admin.delete(`${CERTS}/${revokeWorks.body.id}`)).status, 200);
	const calls = await api.outside.calls();
	assert.equal(calls.filter((line) => line.includes(" revoke ")).length, 3, calls.join("\n"));
	assert.equal(calls.filter((line) => line.includes(" delete ")).length, 2, calls.join("\n"));
	assert.equal(
		logged.filter((line) => line.includes("MARKER") || line.includes("0123abcd")).length,
		0,
		logged.join("\n"),
	);
	const fixed = [
		`Revoking certificate npm-${revokeFails.body.id} through the ACME account failed, trying the certificate's key`,
		`Could not revoke certificate npm-${revokeFails.body.id}`,
		`Certificate npm-${revokeWorks.body.id} was revoked`,
		`Certbot deleted lineage npm-${revokeFails.body.id}`,
		`Certbot deleted lineage npm-${revokeWorks.body.id}`,
	];
	for (const line of fixed) assert.equal(logged.filter((entry) => entry.endsWith(line)).length, 1, line);
});

it("a custom certificate create removes no certbot folder", async () => {
	// sentinel folders for every id the new row can get
	for (let id = 1; id <= 50; id += 1) await mkdir(certbotPath("live", `npm-${id}`), { recursive: true });
	const made = await admin.post(CERTS, { provider: "other", nice_name: "custom" });
	assert.equal(made.status, 201, made.text);
	assert.equal(await exists(certbotPath("live", `npm-${made.body.id}`)), true);
	for (let id = 1; id <= 50; id += 1) await rm(certbotPath("live", `npm-${id}`), { recursive: true, force: true });
});

it("answers 200 and still cleans up when the lineage cannot be removed directly", async () => {
	const made = await admin.post(CERTS, { provider: "letsencrypt", domain_names: ["lineage.example.com"] });
	assert.equal(made.status, 201, made.text);
	const id = made.body.id;
	// archive is a file, so removing archive/npm-<id> fails with ENOTDIR
	await rm(certbotPath("archive"), { recursive: true, force: true });
	await writeFile(certbotPath("archive"), "not a folder");
	await writeFile(certbotPath("live", `npm-${id}.der`), "der");
	await writeFile(path.join(api.root, "fake/delete.fail"), "Error: delete failed\n");
	logged.length = 0;
	const gone = await admin.delete(`${CERTS}/${id}`);
	await rm(certbotPath("archive"), { force: true });
	assert.equal(gone.status, 200, gone.text);
	assert.equal(await api.db("certificate").where({ id }).first(), undefined);
	assert.equal(await exists(certbotPath("live", `npm-${id}.der`)), false);
	const own = logged.filter((line) => line.includes(`lineage npm-${id} could not be removed`));
	assert.equal(own.length, 1);
	assert.equal(
		logged.some((line) => line.includes("Error: delete failed")),
		false,
	);
});

it("logs the plain warning when certbot fails and there was nothing to remove directly", async () => {
	const made = await admin.post(CERTS, { provider: "letsencrypt", domain_names: ["lineage.example.com"] });
	const id = made.body.id;
	await rm(certbotPath("live", `npm-${id}`), { recursive: true, force: true });
	await rm(certbotPath("renewal", `npm-${id}.conf`), { force: true });
	await writeFile(path.join(api.root, "fake/delete.fail"), "Error: delete failed\n");
	logged.length = 0;
	assert.equal((await admin.delete(`${CERTS}/${id}`)).status, 200);
	const own = logged.filter((line) => line.includes(`Certbot could not delete lineage npm-${id}`));
	assert.equal(own.length, 1);
	assert.equal(own[0].endsWith(`npm-${id}`), true);
});

it("removeLineage refuses anything but a positive integer and removes nothing", async () => {
	await seed(7);
	for (const bad of ["1/../x", 0, -1, 1.5, "7"]) assert.equal(await removeLineage(bad), false);
	assert.deepEqual(await present(7), [true, true, true]);
	assert.equal(await removeLineage(7), true);
	assert.deepEqual(await present(7), [false, false, false]);
	assert.equal(await removeLineage(7), false);
});
