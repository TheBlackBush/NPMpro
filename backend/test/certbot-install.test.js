import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { after, before, beforeEach, it } from "node:test";
import dnsPlugins from "../certbot/dns-plugins.json" with { type: "json" };
import { startApi } from "./support/api.js";

// The check after a plugin install: certbot loads every installed plugin at every start, so one that does not load
// stops every certificate of the instance.

let api;
let certbot;
const PIP = "pip install --no-cache-dir --constraint /usr/local/share/npmpro/certbot-constraints.txt";
// the pin moves with every certbot update
const CLOUDFLARE = `certbot-dns-cloudflare==${dnsPlugins.cloudflare.version}`;
const NOT_REMOVED = /^The certbot plugin of the DNS provider Hetzner stops certbot and could not be removed: /u;
const NOT_CHECKED = /^certbot could not be checked after the install of the plugin of the DNS provider Cloudflare/u;
const BROKEN = "The 'certbot_dns_x.dns_x' plugin errored while loading: No module named 'zope'.";

before(async () => {
	api = await startApi();
	certbot = await import("../lib/certbot.js");
});
after(() => api?.stop());

// pip records what is installed, python3 takes it out, certbot starts unless a broken package is there
const fakeInstalls = async ({ broken, removable = true }) => {
	const installed = `${api.root}/fake/installed`;
	await api.outside.hookCommand(
		"pip",
		`#!/bin/sh\nfor one in "$@"; do last="$one"; done\necho "$last" >> "${installed}"\n`,
	);
	await api.outside.hookCommand(
		"python3",
		`#!/bin/sh\n${removable ? `sed -i "/^$3==/d" "${installed}"` : "exit 1"}\n`,
	);
	await api.outside.hookCommand(
		"certbot",
		`#!/bin/sh\nif grep -q "^${broken}==" "${installed}"; then echo "${BROKEN}" >&2; exit 1; fi\n`,
	);
};
const calls = async () => (await api.outside.calls()).map((line) => line.replaceAll(api.root, ""));

beforeEach(async () => {
	await api.outside.hookCommand("pip", `#!/bin/sh\n: > "${api.root}/fake/installed"\n`);
	await certbot.installPlugin("cloudflare").catch(() => {});
	await api.outside.clearCalls();
});

it("checks once after an install that certbot starts", async () => {
	await fakeInstalls({ broken: "none" });
	await certbot.installPlugin("cloudflare");
	assert.deepEqual(await calls(), ["certbot --version", `${PIP} ${CLOUDFLARE}`, "certbot --version"]);
});

it("runs the two steps in order and stops when the first one fails", async () => {
	await fakeInstalls({ broken: "none" });
	await certbot.installPlugin("corenetworks");
	assert.deepEqual(await calls(), [
		"certbot --version",
		`${PIP} corenetworks==0.2.1 zope.interface==8.7`,
		`${PIP} --no-deps certbot-dns-corenetworks==0.2.1`,
		"certbot --version",
	]);
	await api.outside.clearCalls();
	await api.outside.hookCommand("pip", "#!/bin/sh\necho 'ERROR: no network' >&2\nexit 1\n");
	await assert.rejects(certbot.installPlugin("corenetworks"), { message: "ERROR: no network" });
	assert.deepEqual(await calls(), ["certbot --version", `${PIP} corenetworks==0.2.1 zope.interface==8.7`]);
});

it("removes a plugin that stops certbot, names its provider and installs the next ones", async () => {
	await fakeInstalls({ broken: "certbot-dns-hetzner" });
	await assert.rejects(certbot.installPlugins(["cloudflare", "hetzner", "gandi"]), (error) => {
		assert.equal(
			error.cause.message,
			`The certbot plugin of the DNS provider Hetzner was removed again because certbot does not start with it: ${BROKEN}`,
		);
		return true;
	});
	const lines = await calls();
	assert.equal(lines.filter((line) => line === "certbot --version").length, 7);
	assert.equal(lines.filter((line) => line.startsWith("python3 ")).length, 1);
	assert.equal(lines.at(-2), `${PIP} certbot-dns-gandi==1.6.2`);
	assert.equal(await certbot.runCertbot(["--version"]), "");
});

it("says so when the removal itself fails, and does not claim certbot was checked without the plugin", async () => {
	await fakeInstalls({ broken: "certbot-dns-hetzner", removable: false });
	await assert.rejects(certbot.installPlugin("hetzner"), (error) => {
		assert.match(error.message, NOT_REMOVED);
		assert.ok(error.message.includes(BROKEN));
		return true;
	});
});

it("says so when certbot does not start without the plugin either", async () => {
	await fakeInstalls({ broken: "certbot-dns-hetzner" });
	await api.outside.hookCommand("python3", "#!/bin/sh\nexit 0\n");
	await assert.rejects(certbot.installPlugin("hetzner"), {
		message: `certbot does not start after the install of the plugin of the DNS provider Hetzner, also without it: ${BROKEN}`,
	});
});

it("keeps a plugin when certbot did not start before the install either, and says why", async () => {
	await fakeInstalls({ broken: "certbot-dns-stale" });
	await api.outside.hookCommand(
		"pip",
		`#!/bin/sh\nfor one in "$@"; do last="$one"; done\necho "$last" >> "${api.root}/fake/installed"\n`,
	);
	await writeFile(`${api.root}/fake/installed`, "certbot-dns-stale==1.0\n");
	await assert.rejects(certbot.installPlugin("cloudflare"), {
		message: `certbot does not start before the install of the plugin of the DNS provider Cloudflare either: ${BROKEN}`,
	});
	assert.deepEqual(await calls(), ["certbot --version", `${PIP} ${CLOUDFLARE}`, "certbot --version"]);
});

it("keeps a plugin when the check fails without any text", async () => {
	await fakeInstalls({ broken: "none" });
	await api.outside.hookCommand(
		"certbot",
		`#!/bin/sh\nif grep -q cloudflare "${api.root}/fake/installed"; then exit 1; fi\n`,
	);
	await assert.rejects(certbot.installPlugin("cloudflare"), (error) => {
		assert.match(error.message, NOT_CHECKED);
		return true;
	});
	assert.equal(
		(await calls()).some((line) => line.startsWith("python3 ")),
		false,
	);
});

it("fails on the second pip step, and runs no check", async () => {
	await fakeInstalls({ broken: "none" });
	await api.outside.hookCommand(
		"pip",
		`#!/bin/sh\ncase "$*" in *--no-deps*) echo 'ERROR: second step' >&2; exit 1 ;; esac\n`,
	);
	await assert.rejects(certbot.installPlugin("corenetworks"), { message: "ERROR: second step" });
	assert.deepEqual(await calls(), [
		"certbot --version",
		`${PIP} corenetworks==0.2.1 zope.interface==8.7`,
		`${PIP} --no-deps certbot-dns-corenetworks==0.2.1`,
	]);
});

it("installs one plugin at a time, so a check sees only its own plugin", async () => {
	await fakeInstalls({ broken: "certbot-dns-hetzner" });
	const [first, second] = await Promise.allSettled([
		certbot.installPlugin("hetzner"),
		certbot.installPlugin("cloudflare"),
	]);
	assert.equal(first.status, "rejected");
	assert.equal(second.status, "fulfilled");
});
