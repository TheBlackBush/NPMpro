import assert from "node:assert/strict";
import { lstat, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";
import { fileExists } from "./support/hosts.js";

// The generated bouncer file moved from /data/crowdsec/crowdsec.conf to /data/npmpro/crowdsec.conf; the old one is
// retired (a generated one removed, a hand-edited one kept under a new name, never read again)
const HEADER = "# Written by NPMpro from Settings, CrowdSec. Changes here are overwritten.";
const OLD = "/data/crowdsec/crowdsec.conf";
const NEW = "/data/npmpro/crowdsec.conf";
const HAND_KEY = ["hand", "key"].join("-");
const RESTORED_KEY = ["restored", "key"].join("-");
const HAND = `ENABLED=true\nAPI_URL=http://127.0.0.1:9\nAPI_KEY=${HAND_KEY}\n`;
const OTHER_HAND = `ENABLED=false\nAPI_KEY=other-${HAND_KEY}\n`;
const HAND_KEY_LINE = new RegExp(`^API_KEY=${HAND_KEY}$`, "mu");
const RESTORED_KEY_LINE = new RegExp(`^API_KEY=${RESTORED_KEY}$`, "mu");
const BEFORE_SETTINGS = /crowdsec\.conf\.before-settings/u;
const SEALED = /^v1:/u;
const CANNOT_WRITE = /Could not write .*crowdsec\.conf/u;
const DATED = /^crowdsec\.conf\.before-settings\.\d{14}$/u;

let api;
before(async () => {
	api = await startApi();
});
after(() => api?.stop());

const inRoot = (file) => path.join(api.root, file);
const crowdsecDir = async () => (await readdir(inRoot("/data/crowdsec"))).sort();
const storedMeta = async () => {
	const row = await api.db("setting").where({ id: "crowdsec" }).first();
	return typeof row.meta === "string" ? JSON.parse(row.meta) : row.meta;
};
const recorder = () => {
	const lines = { info: [], warn: [], error: [] };
	return {
		lines,
		log: {
			info: (text) => lines.info.push(text),
			warn: (text) => lines.warn.push(text),
			error: (text) => lines.error.push(text),
			debug: () => {},
		},
	};
};

it("a fresh install writes only /data/npmpro/crowdsec.conf (0600) and nothing in /data/crowdsec", async () => {
	assert.equal((await api.read(NEW)).split("\n")[0], HEADER);
	assert.equal((await stat(inRoot(NEW))).mode.toString(8).slice(-3), "600");
	assert.equal(await fileExists(api, OLD), false);
	assert.deepEqual(
		(await crowdsecDir()).filter((name) => name.startsWith("crowdsec.conf")),
		[],
	);
});

it("removes a generated old file", async () => {
	const { startCrowdsec } = await import("../internal/crowdsec-setting.js");
	await writeFile(inRoot(OLD), `${HEADER}\nENABLED=false\n`);
	const { log, lines } = recorder();
	const started = await startCrowdsec({ log });
	assert.equal(started.nginxError, null);
	assert.equal(await fileExists(api, OLD), false);
	assert.deepEqual(lines.warn, []);
	assert.equal((await api.read(NEW)).split("\n")[0], HEADER);
});

it("with a row, a hand-edited old file is renamed with one warning and the row is not changed", async () => {
	const { startCrowdsec } = await import("../internal/crowdsec-setting.js");
	const rowBefore = await storedMeta();
	await writeFile(inRoot(OLD), HAND);
	const { log, lines } = recorder();
	const started = await startCrowdsec({ log });
	assert.equal(started.nginxError, null);
	assert.deepEqual(await storedMeta(), rowBefore);
	assert.equal(JSON.stringify(await storedMeta()).includes(HAND_KEY), false);
	assert.equal(await fileExists(api, OLD), false);
	assert.equal(await api.read(`${OLD}.before-settings`), HAND);
	assert.equal(lines.warn.length, 1);
	assert.match(lines.warn[0], BEFORE_SETTINGS);
	assert.equal(lines.warn[0].includes(HAND_KEY), false);
	assert.equal((await api.read(NEW)).includes(HAND_KEY), false);
});

it("a second hand-edited file gets the dated name", async () => {
	const { startCrowdsec } = await import("../internal/crowdsec-setting.js");
	await writeFile(inRoot(OLD), OTHER_HAND);
	const started = await startCrowdsec({ log: recorder().log });
	assert.equal(started.nginxError, null);
	assert.equal(await fileExists(api, OLD), false);
	assert.equal(await api.read(`${OLD}.before-settings`), HAND);
	const dated = (await crowdsecDir()).filter((name) => DATED.test(name));
	assert.equal(dated.length, 1);
	assert.equal(await readFile(inRoot(`/data/crowdsec/${dated[0]}`), "utf8"), OTHER_HAND);
});

it("without a row, a hand-edited file is imported, renamed and not written again", async () => {
	const { startCrowdsec } = await import("../internal/crowdsec-setting.js");
	await rm(inRoot(`${OLD}.before-settings`));
	await api.db("setting").where({ id: "crowdsec" }).delete();
	await writeFile(inRoot(OLD), HAND);
	const { log, lines } = recorder();
	const started = await startCrowdsec({ log });
	assert.equal(started.nginxError, null);
	const meta = await storedMeta();
	assert.equal(meta.api_url, "http://127.0.0.1:9");
	assert.match(meta.api_key, SEALED);
	assert.equal(await fileExists(api, OLD), false);
	assert.equal(await api.read(`${OLD}.before-settings`), HAND);
	assert.deepEqual(lines.warn, []);
	assert.match(await api.read(NEW), HAND_KEY_LINE);
	assert.equal(await fileExists(api, OLD), false);
});

it("refuses to write through a link at the new path", async () => {
	const { startCrowdsec } = await import("../internal/crowdsec-setting.js");
	const target = inRoot("elsewhere.conf");
	await writeFile(target, "untouched\n", { mode: 0o644 });
	await rm(inRoot(NEW));
	await symlink(target, inRoot(NEW));
	try {
		const { log, lines } = recorder();
		const started = await startCrowdsec({ log });
		assert.match(started.nginxError, CANNOT_WRITE);
		assert.equal(
			lines.error.some((line) => line.includes("Could not write")),
			true,
		);
		assert.equal((await lstat(inRoot(NEW))).isSymbolicLink(), true);
		assert.equal(await readFile(target, "utf8"), "untouched\n");
		assert.equal((await stat(target)).mode.toString(8).slice(-3), "644");
	} finally {
		await rm(inRoot(NEW));
	}
	assert.equal((await startCrowdsec({ log: recorder().log })).nginxError, null);
	assert.equal((await api.read(NEW)).split("\n")[0], HEADER);
});

it("a restore of a backup from before the move imports its crowdsec/crowdsec.conf", async () => {
	const { reloadCrowdsecAfterRestore } = await import("../internal/crowdsec-setting.js");
	await api.db("setting").where({ id: "crowdsec" }).delete();
	// the swap puts the older backup's file where the old versions kept it
	await writeFile(inRoot(OLD), `ENABLED=false\nAPI_URL=http://127.0.0.1:10\nAPI_KEY=${RESTORED_KEY}\n`);
	await reloadCrowdsecAfterRestore();
	const meta = await storedMeta();
	assert.equal(meta.enabled, false);
	assert.equal(meta.api_url, "http://127.0.0.1:10");
	assert.equal(JSON.stringify(meta).includes(RESTORED_KEY), false);
	assert.equal(await fileExists(api, OLD), false);
	assert.match(await api.read(NEW), RESTORED_KEY_LINE);
	const kept = (await crowdsecDir()).filter((name) => name.startsWith("crowdsec.conf.before-settings"));
	const texts = await Promise.all(kept.map((name) => readFile(inRoot(`/data/crowdsec/${name}`), "utf8")));
	assert.equal(
		texts.some((text) => text.includes(RESTORED_KEY)),
		true,
	);
});
