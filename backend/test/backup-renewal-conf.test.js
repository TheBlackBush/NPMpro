import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import {
	accountIds,
	checkStagedRenewals,
	namedAccounts,
	parseRenewalConf,
	rebuildRenewalConf,
} from "../lib/backup/renewal-conf.js";

const ACCOUNT = "a".repeat(32);
const options = { id: 7, dataDir: "/data", accounts: new Set([ACCOUNT]) };
const HOOK = /hook/u;
const LABEL = /a\.example\.com/u;
const ETC = /\/etc/u;

it("refuses a renewal conf without a known authenticator", () => {
	// biome-ignore lint/security/noSecrets: a renewal conf sample, not a secret
	for (const text of ["", "[renewalparams]\nauthenticator = manual\n", "authenticator = webroot\n"]) {
		assert.throws(
			() => rebuildRenewalConf(text, { ...options, label: "a.example.com" }),
			(error) => {
				assert.equal(error.code, "invalid-item");
				assert.match(error.message, LABEL);
				return true;
			},
		);
	}
});

it("drops hooks, quoted or odd values and a webroot_map outside renewalparams", () => {
	const conf = rebuildRenewalConf(
		[
			"[[webroot_map]]",
			"x.example.com = /etc",
			"[renewalparams]",
			"authenticator = webroot",
			"renew_hook = rm -rf /",
			"key_type = 'rsa'",
			"rsa_key_size = 4096 ; rm",
			"must_staple = True",
			"[other]",
			"deploy_hook = rm -rf /",
		].join("\n"),
		options,
	);
	assert.doesNotMatch(conf, HOOK);
	assert.doesNotMatch(conf, ETC);
	assert.equal(conf.includes("x.example.com"), false);
	assert.equal(conf.includes("key_type"), false);
	assert.equal(conf.includes("rsa_key_size"), false);
	assert.equal(conf.includes("must_staple = True"), true);
	assert.equal(conf.includes("archive_dir = /data/tls/certbot/archive/npm-7"), true);
});

it("keeps the server of a conf, also an http one, and refuses a conf whose server fails the check", () => {
	for (const server of ["https://acme-v02.api.letsencrypt.org/directory", "http://pebble_ca.lan:14000/dir"]) {
		const conf = rebuildRenewalConf(`[renewalparams]\nauthenticator = webroot\nserver = ${server}\n`, options);
		assert.ok(conf.split("\n").includes(`server = ${server}`), conf);
	}
	for (const server of ["https://evil.example.com/dir\\nx", "ftp://ca.lan/dir", "https://ca.lan/dir?x=1"]) {
		assert.throws(
			() =>
				rebuildRenewalConf(`[renewalparams]\nauthenticator = webroot\nserver = ${server}\n`, {
					...options,
					label: "a.example.com",
				}),
			(error) => error.code === "invalid-item" && LABEL.test(error.message),
			server,
		);
	}
});

it("finds the account ids of a data folder and those renewal confs name", async () => {
	const dir = await mkdtemp(path.join(os.tmpdir(), "renewal-conf-"));
	try {
		await mkdir(path.join(dir, `tls/certbot/accounts/acme-v02.api.letsencrypt.org/directory/${ACCOUNT}`), {
			recursive: true,
		});
		await mkdir(path.join(dir, "tls/certbot/accounts/acme-v02.api.letsencrypt.org/directory/not-an-id"));
		assert.deepEqual([...(await accountIds(dir))], [ACCOUNT]);
		assert.deepEqual([...(await accountIds(path.join(dir, "missing")))], []);
		assert.deepEqual(
			// biome-ignore lint/security/noSecrets: a renewal conf sample, not a secret
			[...namedAccounts([`[renewalparams]\naccount = ${ACCOUNT}\n`, "[renewalparams]\naccount = ../x\n", ""])],
			[ACCOUNT],
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

it("reads a webroot_map only below renewalparams", () => {
	const conf = rebuildRenewalConf(
		// biome-ignore lint/security/noSecrets: a renewal conf sample, not a secret
		"[renewalparams]\nauthenticator = webroot\n[other]\n[[webroot_map]]\nx.example.com = /etc\n",
		options,
	);
	assert.equal(conf.includes("x.example.com"), false);
});

it("refuses a staged renewal conf of an added certificate that is a folder", async () => {
	const stageDir = await mkdtemp(path.join(os.tmpdir(), "renewal-conf-"));
	try {
		await mkdir(path.join(stageDir, "files/tls/certbot/renewal/npm-3.conf"), { recursive: true });
		const items = [{ type: "certificates", action: "add", id: 3, label: "a.example.com" }];
		await assert.rejects(
			checkStagedRenewals({ stageDir, dataDir: "/data", items }),
			(error) => error.code === "invalid-archive",
		);
		await checkStagedRenewals({ stageDir, dataDir: "/data", items: [{ ...items[0], action: "existing" }] });
	} finally {
		await rm(stageDir, { recursive: true, force: true });
	}
});

it("keeps the required profile of a renewal conf", () => {
	// biome-ignore lint/security/noSecrets: a renewal conf sample, not a secret
	const text = "[renewalparams]\nauthenticator = webroot\nrequired_profile = classic\n";
	const conf = rebuildRenewalConf(text, options);
	assert.equal(conf.includes("required_profile = classic"), true);
});

it("rebuilds the renewal conf of a removed or replaced plugin with its old name, and refuses any other unknown one", () => {
	for (const name of ["dns-cloudxns", "dns-google-domains", "dns-dreamhost", "dns-oci"]) {
		const prefix = name.replaceAll("-", "_");
		const conf = rebuildRenewalConf(
			`[renewalparams]\nauthenticator = ${name}\n${prefix}_credentials = /etc/x\n${prefix}_propagation_seconds = 60\n`,
			options,
		);
		assert.ok(conf.includes(`authenticator = ${name}\n`), name);
		assert.ok(conf.includes(`${prefix}_credentials = /tmp/certbot-credentials/credentials-7\n`), name);
		assert.ok(conf.includes(`${prefix}_propagation_seconds = 60\n`), name);
	}
	// biome-ignore lint/security/noSecrets: a renewal conf sample, not a secret
	assert.throws(() => rebuildRenewalConf("[renewalparams]\nauthenticator = dns-nobody\n", options), {
		code: "invalid-item",
	});
});

it("reads sections, values and what is neither, however they are spaced", () => {
	const { top, params, webrootMap } = parseRenewalConf(
		[
			"version = 2.9.0",
			"  empty =",
			"= no name",
			"no value",
			"# version = 1",
			"[ renewalparams ]\r",
			"\tauthenticator=webroot  ",
			"server = https://ca.lan/?a=b",
			"server = https://second.lan/",
			"[not] a section",
			"[a[b]",
			"[]",
			"key = kept",
			"[[ webroot_map ]]",
			"a.example.com = /x",
			"[[other]]",
			"b.example.com = /x",
			"[ ]",
			"late = 1",
		].join("\n"),
	);
	assert.deepEqual(Object.fromEntries(top), { version: "2.9.0", empty: "" });
	assert.deepEqual(Object.fromEntries(params), {
		authenticator: "webroot",
		server: "https://ca.lan/?a=b",
		key: "kept",
	});
	assert.deepEqual(Object.fromEntries(webrootMap), { "a.example.com": "/x" });
});

it("reads a line of any length in time that grows with its length only", () => {
	const spaces = " ".repeat(1500);
	const long = " ".repeat(1024 ** 2);
	// the short one first: with a pattern that tries every split it takes seconds, for the long one years
	for (const space of [spaces, long]) {
		const started = performance.now();
		for (const line of [`[${space}x`, `[[${space}x`, `[${space}[x]`, `a${space}b`, `a${space}=${space}b`]) {
			parseRenewalConf(`[renewalparams]\n${line}\n`);
		}
		assert.ok(performance.now() - started < 1000, `${space.length} spaces took too long`);
	}
});
