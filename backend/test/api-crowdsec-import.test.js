import assert from "node:assert/strict";
import { chmod, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";
import { fileExists } from "./support/hosts.js";
import { clientPemFiles, opensslMissing } from "./support/tls-files.js";

// The first start after the update: a hand-edited crowdsec.conf (and a .local) becomes the crowdsec row
const HAND_EDITED = [
	"﻿# my bouncer",
	"ENABLED=true",
	'export API_URL="http://127.0.0.1:9"',
	"API_KEY=old-key # from cscli",
	"MODE=STREAM",
	"BAN_TEMPLATE_PATH=/var/lib/crowdsec/lua/templates/ban.html",
	"CACHE_SIZE=1000",
	"",
].join("\r\n");
const LOCAL = "APPSEC_FAILURE_ACTION=passthrough\n";
const HEADER = "# Written by NPMpro from Settings, CrowdSec. Changes here are overwritten.";

let api;
before(async () => {
	api = await startApi({
		files: {
			"/data/crowdsec/crowdsec.conf": HAND_EDITED,
			"/data/crowdsec/crowdsec.conf.local": LOCAL,
			"/data/crowdsec/ban.html": "<p>banned</p>",
		},
	});
});
after(() => api?.stop());

const storedMeta = async () => {
	const row = await api.db("setting").where({ id: "crowdsec" }).first();
	return typeof row.meta === "string" ? JSON.parse(row.meta) : row.meta;
};

it("imports the file and its .local into the row, the key sealed", async () => {
	const meta = await storedMeta();
	assert.equal(meta.import_pending, undefined);
	assert.equal(typeof meta.imported_on, "string");
	assert.equal(meta.enabled, true);
	// a hand-edited file means an existing install: the admin UI stays checked like every host
	assert.equal(meta.admin_ui, "checked");
	assert.equal(meta.api_url, "http://127.0.0.1:9");
	assert.equal(meta.mode, "stream");
	assert.equal(meta.appsec_failure_action, "passthrough");
	assert.equal(meta.ban_template_path, "/data/public/pages/global/ban.html");
	assert.match(meta.api_key, /^v1:/u);
	assert.equal(JSON.stringify(meta).includes("old-key"), false);
});

it("keeps the old files and writes crowdsec.conf and the includes from the row", async () => {
	assert.equal(await api.read("/data/crowdsec/crowdsec.conf.before-settings"), HAND_EDITED);
	assert.equal(await api.read("/data/crowdsec/crowdsec.conf.local.before-settings"), LOCAL);
	assert.equal(await fileExists(api, "/data/crowdsec/crowdsec.conf.local"), false);
	const written = await api.read("/data/npmpro/crowdsec.conf");
	assert.equal(written.split("\n")[0], HEADER);
	assert.match(written, /^API_KEY=old-key$/mu);
	assert.match(written, /^MODE=stream$/mu);
	assert.match(written, /^APPSEC_FAILURE_ACTION=passthrough$/mu);
	assert.equal((await stat(path.join(api.root, "data/npmpro/crowdsec.conf"))).mode & 0o777, 0o600);
	assert.equal(
		await api.read("/data/npmpro/nginx/crowdsec.conf"),
		"include /usr/local/nginx/conf/crowdsec-bouncer.conf;\n",
	);
	assert.equal(
		await api.read("/data/npmpro/nginx/crowdsec-admin.conf"),
		"# the admin UI is checked by CrowdSec (Settings, CrowdSec)\n",
	);
});

it("does not import again: a later hand edit is overwritten at the next start", async () => {
	const { startCrowdsec } = await import("../internal/crowdsec-setting.js");
	await writeFile(path.join(api.root, "data/npmpro/crowdsec.conf"), "ENABLED=false\n");
	const started = await startCrowdsec();
	assert.equal(started.values.enabled, true);
	assert.equal(started.nginxError, null);
	assert.match(await api.read("/data/npmpro/crowdsec.conf"), /^ENABLED=true$/mu);
	assert.equal((await storedMeta()).enabled, true);
});

it("keeps the previous files when nginx -t fails at start", async () => {
	const { startCrowdsec } = await import("../internal/crowdsec-setting.js");
	const previous = await api.read("/data/npmpro/crowdsec.conf");
	await writeFile(path.join(api.root, "data/npmpro/crowdsec.conf"), "ENABLED=false\n");
	await api.outside.failCommand("nginx", "lua error: TLS client certificate");
	try {
		const started = await startCrowdsec();
		assert.match(started.nginxError, /lua error/u);
		assert.equal(await api.read("/data/npmpro/crowdsec.conf"), "ENABLED=false\n");
	} finally {
		await api.outside.passCommand("nginx");
		await writeFile(path.join(api.root, "data/npmpro/crowdsec.conf"), previous);
	}
});

const setMeta = (meta) =>
	api
		.db("setting")
		.where({ id: "crowdsec" })
		.update({ meta: JSON.stringify(meta) });
const BOUNCER_OFF = "# the CrowdSec bouncer is off (Settings, CrowdSec)\n";
const BOUNCER_ON = "include /usr/local/nginx/conf/crowdsec-bouncer.conf;\n";
const DECRYPT_OFF = /^CrowdSec: off \(a saved key cannot be decrypted, see the warning\)$/mu;
const DECRYPT_WARNING =
	/^Warning: {2}a saved CrowdSec key cannot be decrypted \(instance key changed or data restored\?\): enter it again in Settings, CrowdSec \(api_key\)$/mu;
const NO_KEY_LINE = /the bouncer is off: AppSec has no API key/u;
const GATE_DECRYPT = /^CrowdSec: the saved API key cannot be decrypted, the bouncer stays off/u;
const GATE_NO_KEY = /AppSec has no API key/u;
const CERT = "/data/crowdsec/client.crt";
const KEY = "/data/crowdsec/client.key";
// a PEM pair under the test root at CERT and KEY
const writeClientPem = () => {
	const made = clientPemFiles(path.join(api.root, "data/crowdsec"));
	return { cert: made.crt, key: made.key };
};
const removeClientPem = () =>
	Promise.all(
		["client.crt", "client.key", "client.der", "client-enc.key"].map((name) =>
			rm(path.join(api.root, "data/crowdsec", name), { force: true }),
		),
	);

it("switches the bouncer off, not nginx, while a TLS client file is missing or does not parse, and back on once it does", {
	skip: opensslMissing && "openssl not available",
}, async () => {
	const { startCrowdsec } = await import("../internal/crowdsec-setting.js");
	const { renderStartupBlock, startupWarnings } = await import("../lib/crowdsec/startup-block.js");
	const saved = await storedMeta();
	await setMeta({
		...saved,
		api_url: "https://127.0.0.1:9",
		use_tls_auth: true,
		tls_client_cert: CERT,
		tls_client_key: KEY,
	});
	try {
		const files = writeClientPem();
		const pemKey = await readFile(files.key, "utf8");
		await rm(files.key);
		const off = await startCrowdsec();
		assert.deepEqual(off.missingFiles, [KEY]);
		assert.equal(off.nginxError, null);
		assert.equal(await api.read("/data/npmpro/nginx/crowdsec.conf"), BOUNCER_OFF);
		assert.equal((await storedMeta()).use_tls_auth, true);
		assert.equal((await storedMeta()).enabled, true);
		const warnings = startupWarnings({ values: off.values, missingFiles: off.missingFiles });
		assert.match(
			renderStartupBlock({ values: off.values, warnings, bouncerOff: true }),
			/^CrowdSec: off \(a file it needs is not usable, see the warning\)$/mu,
		);
		assert.deepEqual(warnings, [`${KEY} is not set, does not exist, cannot be read or is not valid PEM`]);
		// a key that exists and is readable but is cut short: the bouncer could not parse it either
		await writeFile(files.key, pemKey.slice(0, 60));
		assert.deepEqual((await startCrowdsec()).missingFiles, [KEY]);
		assert.equal(await api.read("/data/npmpro/nginx/crowdsec.conf"), BOUNCER_OFF);
		await writeFile(files.key, "");
		await writeFile(files.cert, "");
		assert.deepEqual((await startCrowdsec()).missingFiles, [CERT, KEY]);
		await removeClientPem();
		writeClientPem();
		const on = await startCrowdsec();
		assert.deepEqual(on.missingFiles, []);
		assert.equal(await api.read("/data/npmpro/nginx/crowdsec.conf"), BOUNCER_ON);
	} finally {
		await setMeta(saved);
		await removeClientPem();
		await startCrowdsec();
	}
});

it("keeps the bouncer on while a ban or captcha page is missing, with a warning", async () => {
	const { startCrowdsec } = await import("../internal/crowdsec-setting.js");
	const { startupWarnings } = await import("../lib/crowdsec/startup-block.js");
	const saved = await storedMeta();
	const globalPages = ["/data/public/pages/global/ban.html", "/data/public/pages/global/captcha.html"];
	const kept = await Promise.all(globalPages.map((file) => api.read(file)));
	await setMeta({ ...saved, ban_response: "page", captcha_provider: "turnstile" });
	for (const file of globalPages) await rm(path.join(api.root, file));
	try {
		const started = await startCrowdsec();
		assert.deepEqual(started.missingFiles, []);
		assert.deepEqual(started.missingPages, globalPages);
		assert.equal(await api.read("/data/npmpro/nginx/crowdsec.conf"), BOUNCER_ON);
		assert.deepEqual(startupWarnings({ values: started.values, missingPages: started.missingPages }), [
			`${globalPages[0]} does not exist or cannot be read, the bouncer runs without this page`,
			`${globalPages[1]} does not exist or cannot be read, the bouncer runs without this page`,
		]);
	} finally {
		for (const [index, file] of globalPages.entries()) await writeFile(path.join(api.root, file), kept[index]);
		await setMeta(saved);
		await startCrowdsec();
	}
});

it("refuses a save while a file of the bouncer cannot be read", { skip: process.getuid?.() === 0 }, async () => {
	const file = path.join(api.root, "data/public/pages/global/ban.html");
	await chmod(file, 0o000);
	try {
		const res = await (await api.admin()).put("/settings/crowdsec", {
			ban_response: "page",
			force: true,
		});
		assert.equal(res.status, 400);
		assert.match(JSON.stringify(res.body), /cannot be read/u);
	} finally {
		await chmod(file, 0o644);
	}
});

it("never follows a link: a crowdsec.conf that is a link is not imported", async () => {
	const { importCrowdsecFile } = await import("../lib/crowdsec/import.js");
	const file = path.join(api.root, "data/crowdsec/crowdsec.conf");
	await writeFile(path.join(api.root, "elsewhere.txt"), "API_KEY=stolen-key\n");
	await symlink(path.join(api.root, "elsewhere.txt"), file);
	try {
		const result = await importCrowdsecFile({ log: { info: () => {}, warn: () => {} } });
		assert.equal(result.imported, false);
		assert.equal(JSON.stringify(await storedMeta()).includes("stolen-key"), false);
	} finally {
		await rm(file);
	}
});

it("warns and goes on when the .local file cannot be renamed after the import", async () => {
	const { importCrowdsecFile } = await import("../lib/crowdsec/import.js");
	const nodeFs = await import("node:fs/promises");
	const local = path.join(api.root, "data/crowdsec/crowdsec.conf.local");
	await writeFile(local, LOCAL);
	const warned = [];
	try {
		const result = await importCrowdsecFile({
			fs: {
				...nodeFs,
				rename: async () => {
					throw Object.assign(new Error("denied"), { code: "EACCES" });
				},
			},
			log: { info: () => {}, warn: (text) => warned.push(text) },
		});
		assert.equal(result.imported, true);
		assert.equal(
			warned.some((text) => text.includes("could not be renamed (EACCES)")),
			true,
		);
	} finally {
		await rm(local, { force: true });
	}
});

it("hides the row from the generic settings list", async () => {
	const admin = await api.admin();
	const list = await admin.get("/settings");
	assert.equal(list.status, 200);
	assert.equal(
		list.body.some((row) => row.id === "crowdsec"),
		false,
	);
});

it("imports the crowdsec.conf of an older backup after a restore and writes the files from the row", async () => {
	const { reloadCrowdsecAfterRestore } = await import("../internal/crowdsec-setting.js");
	await writeFile(
		path.join(api.root, "data/crowdsec/crowdsec.conf"),
		"ENABLED=false\nAPI_URL=http://127.0.0.1:10\nAPI_KEY=restored-key\n",
	);
	await reloadCrowdsecAfterRestore();
	const meta = await storedMeta();
	assert.equal(meta.enabled, false);
	assert.equal(meta.api_url, "http://127.0.0.1:10");
	assert.equal((await api.read("/data/npmpro/crowdsec.conf")).split("\n")[0], HEADER);
	assert.equal(
		await api.read("/data/npmpro/nginx/crowdsec.conf"),
		"# the CrowdSec bouncer is off (Settings, CrowdSec)\n",
	);
	assert.equal(JSON.stringify(meta).includes("restored-key"), false);
});

it("keeps the current settings when a restored database has no row and the file is the one NPMpro wrote", async () => {
	const { reloadCrowdsecAfterRestore } = await import("../internal/crowdsec-setting.js");
	const before = await storedMeta();
	await api.db("setting").where({ id: "crowdsec" }).delete();
	await reloadCrowdsecAfterRestore();
	const meta = await storedMeta();
	assert.equal(meta.enabled, before.enabled);
	assert.equal(meta.api_url, before.api_url);
	assert.equal((await api.read("/data/npmpro/crowdsec.conf")).split("\n")[0], HEADER);
	assert.match(await api.read("/data/npmpro/crowdsec.conf"), /API_URL=http:\/\/127\.0\.0\.1:10\n/u);
	assert.equal(JSON.stringify(meta).includes("restored-key"), false);
});

it("takes the admin UI choice of the written include when a row is recovered, checked when it cannot be read", async () => {
	const { reloadCrowdsecAfterRestore } = await import("../internal/crowdsec-setting.js");
	const include = path.join(api.root, "data/npmpro/nginx/crowdsec-admin.conf");
	const saved = await storedMeta();
	try {
		for (const [text, wanted] of [
			["set $crowdsec_disable_appsec 1;\n", "bans"],
			["set $npmpro_crowdsec_skip 1;\n", "out"],
			["something else\n", "checked"],
		]) {
			await writeFile(include, text);
			await api.db("setting").where({ id: "crowdsec" }).delete();
			await reloadCrowdsecAfterRestore();
			assert.equal((await storedMeta()).admin_ui, wanted, text);
		}
		await rm(include);
		await api.db("setting").where({ id: "crowdsec" }).delete();
		await reloadCrowdsecAfterRestore();
		assert.equal((await storedMeta()).admin_ui, "checked");
	} finally {
		await setMeta(saved);
		await reloadCrowdsecAfterRestore();
	}
});

it("refuses a save with a TLS client key that does not parse", {
	skip: opensslMissing && "openssl not available",
}, async () => {
	const files = writeClientPem();
	const before = await storedMeta();
	const previous = await api.read("/data/npmpro/crowdsec.conf");
	await writeFile(files.key, (await readFile(files.key, "utf8")).slice(0, 60));
	try {
		const res = await (await api.admin()).put("/settings/crowdsec", {
			enabled: true,
			api_url: "https://127.0.0.1:9",
			use_tls_auth: true,
			tls_client_cert: CERT,
			tls_client_key: KEY,
			force: true,
		});
		assert.equal(res.status, 400, res.text);
		assert.match(res.body.error.message, /client\.key is not an unencrypted PEM private key/u);
		assert.deepEqual(await storedMeta(), before);
		assert.equal(await api.read("/data/npmpro/crowdsec.conf"), previous);
	} finally {
		await removeClientPem();
	}
});

it("restores TLS auth onto an instance without the client files with the bouncer off, and writes both includes", {
	skip: opensslMissing && "openssl not available",
}, async () => {
	const { reloadCrowdsecAfterRestore, startCrowdsec } = await import("../internal/crowdsec-setting.js");
	const saved = await storedMeta();
	// an older backup's row has the switch and no admin_ui
	const { admin_ui: _newer, ...older } = saved;
	// the restored row: TLS auth, the bouncer on, the admin UI on Bans only (an older backup's switch); the client files are in no backup
	const restored = {
		...older,
		enabled: true,
		api_url: "https://127.0.0.1:9",
		use_tls_auth: true,
		tls_client_cert: CERT,
		tls_client_key: KEY,
		admin_ui_excluded: true,
	};
	await setMeta(restored);
	try {
		await reloadCrowdsecAfterRestore();
		assert.equal(await api.read("/data/npmpro/nginx/crowdsec.conf"), BOUNCER_OFF);
		assert.equal(await api.read("/data/npmpro/nginx/crowdsec-admin.conf"), "set $crowdsec_disable_appsec 1;\n");
		assert.match(await api.read("/data/npmpro/crowdsec.conf"), /^USE_TLS_AUTH=true$/mu);
		assert.deepEqual(await storedMeta(), restored);
		// once the files are there, the next restore (or start) turns it on
		writeClientPem();
		await reloadCrowdsecAfterRestore();
		assert.equal(await api.read("/data/npmpro/nginx/crowdsec.conf"), BOUNCER_ON);
		assert.equal(await api.read("/data/npmpro/nginx/crowdsec-admin.conf"), "set $crowdsec_disable_appsec 1;\n");
		// a row with the new choice
		const left = { ...restored, admin_ui: "out" };
		delete left.admin_ui_excluded;
		await setMeta(left);
		await reloadCrowdsecAfterRestore();
		assert.equal(await api.read("/data/npmpro/nginx/crowdsec-admin.conf"), "set $npmpro_crowdsec_skip 1;\n");
		assert.deepEqual(await storedMeta(), left);
	} finally {
		await setMeta(saved);
		await removeClientPem();
		await startCrowdsec();
	}
});

it("starts with the bouncer off while AppSec has no API key, with the reason in the startup block", async () => {
	const { logCrowdsecBlock, startCrowdsec } = await import("../internal/crowdsec-setting.js");
	const saved = await storedMeta();
	// an imported file or a restore without secrets: the bouncer on, an AppSec URL, no key
	const { api_key: _key, ...noKey } = { ...saved, enabled: true, appsec_url: "http://127.0.0.1:7422" };
	await setMeta(noKey);
	try {
		const started = await startCrowdsec();
		assert.equal(started.appsecNoKey, true);
		assert.deepEqual(started.missingFiles, []);
		assert.equal(await api.read("/data/npmpro/nginx/crowdsec.conf"), BOUNCER_OFF);
		assert.deepEqual(await storedMeta(), noKey);
		const printed = [];
		let tested = false;
		await logCrowdsecBlock(started, {
			print: (text) => printed.push(text),
			test: () => {
				tested = true;
				return { checks: [] };
			},
		});
		assert.equal(tested, false);
		assert.match(printed[0], /^CrowdSec: off \(AppSec has no API key, see the warning\)$/mu);
		assert.match(printed[0], /^Warning: {2}the bouncer is off: AppSec has no API key/mu);
		// the key is back: the next start loads the bouncer
		await setMeta({ ...noKey, api_key: saved.api_key });
		const on = await startCrowdsec();
		assert.equal(on.appsecNoKey, false);
		assert.equal(await api.read("/data/npmpro/nginx/crowdsec.conf"), BOUNCER_ON);
	} finally {
		await setMeta(saved);
		await startCrowdsec();
	}
});

it("starts with the bouncer off while a saved key cannot be decrypted, the block names the key", async () => {
	const { logCrowdsecBlock, startCrowdsec } = await import("../internal/crowdsec-setting.js");
	const saved = await storedMeta();
	// a key sealed by another instance: the start cannot decrypt it
	await setMeta({ ...saved, enabled: true, appsec_url: "http://127.0.0.1:7422", api_key: "not-a-ciphertext" });
	try {
		const warned = [];
		const started = await startCrowdsec({ log: { warn: (text) => warned.push(text), error: () => {} } });
		assert.ok(
			warned.some((text) => GATE_DECRYPT.test(text)),
			warned.join("\n"),
		);
		assert.ok(!warned.some((text) => GATE_NO_KEY.test(text)), warned.join("\n"));
		assert.equal(started.secretError, true);
		assert.deepEqual(started.failedSecrets, ["api_key"]);
		assert.equal(await api.read("/data/npmpro/nginx/crowdsec.conf"), BOUNCER_OFF);
		const printed = [];
		await logCrowdsecBlock(started, {
			print: (text) => printed.push(text),
			test: () => ({ checks: [] }),
		});
		assert.match(printed[0], DECRYPT_OFF);
		assert.match(printed[0], DECRYPT_WARNING);
		assert.doesNotMatch(printed[0], NO_KEY_LINE);
	} finally {
		await setMeta(saved);
		await startCrowdsec();
	}
});
