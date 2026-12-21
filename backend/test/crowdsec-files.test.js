import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import {
	ADMIN_BANS,
	ADMIN_CHECKED,
	ADMIN_INCLUDE,
	ADMIN_INCLUDES,
	ADMIN_OUT,
	crowdsecFiles,
	INCLUDE_OFF,
	INCLUDE_ON,
} from "../lib/crowdsec/files.js";
import { CROWDSEC_DEFAULTS } from "../lib/crowdsec/settings.js";
import { clientPemFiles, opensslMissing } from "./support/tls-files.js";

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const echoOf = (content, name) => `echo "${content.trimEnd()}" > /data/npmpro/nginx/${name}`;

it("writes the same include lines in the startup scripts as the backend", () => {
	const dataSetup = read("rootfs/usr/local/bin/data-setup.sh");
	assert.ok(dataSetup.includes(echoOf(INCLUDE_ON, "crowdsec.conf")));
	assert.ok(dataSetup.includes(echoOf(INCLUDE_OFF, "crowdsec.conf")));
	assert.ok(dataSetup.includes(echoOf(ADMIN_CHECKED, "crowdsec-admin.conf")));
	const launch = read("rootfs/usr/local/bin/launch.sh");
	assert.ok(launch.includes(echoOf(INCLUDE_OFF, "crowdsec.conf")));
	assert.ok(launch.includes(echoOf(INCLUDE_ON, "crowdsec.conf")));
});

it("reads the files where the backend writes them", () => {
	const nginxConf = read("rootfs/usr/local/nginx/conf/nginx.conf");
	assert.match(nginxConf, /^ {2}include \/data\/npmpro\/nginx\/crowdsec\.conf;$/mu);
	assert.match(nginxConf, /map \$host \$npmpro_crowdsec_skip \{\n {4}default 0;\n {2}\}/u);
	assert.match(
		read("rootfs/usr/local/nginx/conf/conf.d/npmpro.conf"),
		/^ {2}include \/data\/npmpro\/nginx\/crowdsec-admin\.conf;$/mu,
	);
	assert.ok(INCLUDE_ON.includes("/usr/local/nginx/conf/crowdsec-bouncer.conf"));
	const bouncer = read("rootfs/usr/local/nginx/conf/crowdsec-bouncer.conf");
	assert.match(bouncer, /if ngx\.var\.unix == "1" or ngx\.var\.npmpro_crowdsec_skip == "1" then/u);
	assert.match(bouncer, /cs\.init\("\/data\/npmpro\/crowdsec\.conf"/u);
});

it("no longer switches the bouncer in start.sh or copies the example config", () => {
	assert.equal(read("rootfs/usr/local/bin/start.sh").includes("crowdsec.conf.disabled"), false);
	assert.equal(read("rootfs/usr/local/bin/data-setup.sh").includes("cp -van /etc/crowdsec.conf.example"), false);
});

// launch.sh checks the files the bouncer cannot start without, before nginx starts: the block runs here under sh
// against a temporary /data
const DISABLE_APPSEC_MAP = /map \$host \$crowdsec_disable_appsec \{\n {4}default 0;\n {2}\}/u;
const CHECK = /# crowdsec-files-check begin\n([\s\S]*?)# crowdsec-files-check end/u;
const runCheck = (root, conf) => {
	mkdirSync(path.join(root, "data/npmpro/nginx"), { recursive: true });
	mkdirSync(path.join(root, "data/crowdsec"), { recursive: true });
	writeFileSync(path.join(root, "data/npmpro/nginx/crowdsec.conf"), INCLUDE_ON);
	const confFile = path.join(root, "data/npmpro/crowdsec.conf");
	// null: no crowdsec.conf, undefined: leave it as it is
	if (conf === null) rmSync(confFile, { force: true });
	else if (conf !== undefined) writeFileSync(confFile, conf);
	const script = read("rootfs/usr/local/bin/launch.sh").match(CHECK)[1].replaceAll("/data/", `${root}/data/`);
	const run = spawnSync("sh", ["-c", script], { encoding: "utf8" });
	assert.equal(run.status, 0, run.stderr);
	return { out: run.stdout, include: readFileSync(path.join(root, "data/npmpro/nginx/crowdsec.conf"), "utf8") };
};
const offLine = (file, reason) =>
	`CrowdSec: ${file} ${reason}, the bouncer stays off until it is fixed (Settings, CrowdSec)\n`;
const CONF_REASON = "is missing or cannot be read";
const CERT_REASON = "is missing, cannot be read or is not a PEM certificate";
const KEY_REASON = "is missing, cannot be read or is not an unencrypted PEM key";
const UNSET = "is not set";

it("launch.sh turns the bouncer off while crowdsec.conf is missing or not a readable file", () => {
	const root = mkdtempSync(path.join(os.tmpdir(), "csl-"));
	try {
		const conf = `${root}/data/npmpro/crowdsec.conf`;
		const missing = runCheck(root, null);
		assert.equal(missing.include, INCLUDE_OFF);
		assert.equal(missing.out, offLine(conf, CONF_REASON));
		mkdirSync(conf);
		assert.equal(runCheck(root, undefined).include, INCLUDE_OFF);
		rmSync(conf, { recursive: true });
		const present = runCheck(root, "ENABLED=true\n");
		assert.equal(present.include, INCLUDE_ON);
		assert.equal(present.out, "");
		if (process.getuid?.() !== 0) {
			writeFileSync(conf, "ENABLED=true\n");
			chmodSync(conf, 0o000);
			assert.equal(runCheck(root, undefined).include, INCLUDE_OFF);
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

// the first start after the move: only the old file exists, so the include is switched off with the move note until
// the backend has written the new file (it then switches the include on and reloads)
it("launch.sh keeps the bouncer off at the first start after the move, until the new file exists", () => {
	const ENABLED_LINE = `${["ENABLED", "true"].join("=")}\n`;
	const root = mkdtempSync(path.join(os.tmpdir(), "csl-"));
	// the harness prefixes every /data/ path with the temporary root
	const note = `CrowdSec: the bouncer settings move to ${root}/data/npmpro/crowdsec.conf, the bouncer starts after the backend wrote them\n`;
	try {
		mkdirSync(path.join(root, "data/crowdsec"), { recursive: true });
		writeFileSync(path.join(root, "data/crowdsec/crowdsec.conf"), ENABLED_LINE);
		const first = runCheck(root, null);
		assert.equal(first.include, INCLUDE_OFF);
		assert.equal(first.out, note);
		const written = runCheck(root, ENABLED_LINE);
		assert.equal(written.include, INCLUDE_ON);
		assert.equal(written.out, "");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

it("launch.sh does not check the ban and captcha pages: the bouncer runs without them", () => {
	const root = mkdtempSync(path.join(os.tmpdir(), "csl-"));
	try {
		const conf = [
			"ENABLED=true",
			`BAN_TEMPLATE_PATH=${root}/data/crowdsec/ban.html`,
			"CAPTCHA_PROVIDER=turnstile",
			`CAPTCHA_TEMPLATE_PATH=${root}/data/crowdsec/captcha.html`,
			"",
		].join("\n");
		const result = runCheck(root, conf);
		assert.equal(result.include, INCLUDE_ON);
		assert.equal(result.out, "");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

it("launch.sh turns the bouncer off while AppSec has an URL but no API key", () => {
	const root = mkdtempSync(path.join(os.tmpdir(), "csl-"));
	const noKeyLine =
		"CrowdSec: AppSec has no API key, the bouncer stays off until the key is entered (Settings, CrowdSec)\n";
	try {
		for (const conf of [
			"ENABLED=true\nAPI_KEY=\nAPPSEC_URL=http://127.0.0.1:7422\n",
			"ENABLED=true\nAPPSEC_URL=http://127.0.0.1:7422\n",
			'ENABLED=true\nAPI_KEY="" # removed\nexport appsec_url="http://127.0.0.1:7422"\r\n',
		]) {
			const result = runCheck(root, conf);
			assert.equal(result.include, INCLUDE_OFF, conf);
			assert.equal(result.out, noKeyLine, conf);
		}
		// a key, or no AppSec URL: the bouncer stays on
		for (const conf of [
			"ENABLED=true\nAPI_KEY=k1\nAPPSEC_URL=http://127.0.0.1:7422\n",
			"ENABLED=true\nAPI_KEY=\nAPPSEC_URL=\n",
		]) {
			const result = runCheck(root, conf);
			assert.equal(result.include, INCLUDE_ON, conf);
			assert.equal(result.out, "", conf);
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

it("launch.sh turns the bouncer off while a TLS client file is not set, missing or not valid PEM", {
	skip: opensslMissing && "openssl not available",
}, () => {
	const root = mkdtempSync(path.join(os.tmpdir(), "csl-"));
	try {
		const dir = `${root}/data/crowdsec`;
		mkdirSync(dir, { recursive: true });
		const pem = clientPemFiles(dir);
		const tls = (crt, key) =>
			["ENABLED=true", "USE_TLS_AUTH=true  ", `TLS_CLIENT_CERT=${crt}\r`, `TLS_CLIENT_KEY=${key}\r`, ""].join(
				"\n",
			);
		const good = runCheck(root, tls(pem.crt, pem.key));
		assert.equal(good.include, INCLUDE_ON);
		assert.equal(good.out, "");
		const gone = `${dir}/gone.key`;
		const missing = runCheck(root, tls(pem.crt, gone));
		assert.equal(missing.include, INCLUDE_OFF);
		assert.equal(missing.out, offLine(gone, KEY_REASON));
		// an empty certificate, a corrupt key, a DER certificate, an encrypted key, the two files swapped
		const empty = `${dir}/empty.crt`;
		writeFileSync(empty, "");
		const corrupt = `${dir}/corrupt.key`;
		writeFileSync(corrupt, readFileSync(pem.key, "utf8").slice(0, 60));
		const cases = [
			[tls(empty, pem.key), empty, CERT_REASON],
			[tls(pem.crt, corrupt), corrupt, KEY_REASON],
			[tls(pem.der, pem.key), pem.der, CERT_REASON],
			[tls(pem.crt, pem.encrypted), pem.encrypted, KEY_REASON],
			[tls(pem.key, pem.crt), pem.key, CERT_REASON],
			[tls("", pem.key), "TLS_CLIENT_CERT", UNSET],
			[tls(pem.crt, ""), "TLS_CLIENT_KEY", UNSET],
		];
		for (const [conf, named, reason] of cases) {
			const result = runCheck(root, conf);
			assert.equal(result.include, INCLUDE_OFF, conf);
			assert.equal(result.out, offLine(named, reason), conf);
		}
		// TLS auth off: the TLS files are not opened
		assert.equal(runCheck(root, `USE_TLS_AUTH=false\nTLS_CLIENT_KEY=${gone}\n`).include, INCLUDE_ON);
		// the reading of the backend: key case, export, quotes, inline comments, tabs
		const forms = [
			`USE_TLS_AUTH="true"\nTLS_CLIENT_CERT=${pem.crt}\nTLS_CLIENT_KEY=${gone}\n`,
			`use_tls_auth='TRUE'\nTLS_CLIENT_CERT=${pem.crt}\ntls_client_key = "${gone}"\n`,
			`export USE_TLS_AUTH=true # on\nTLS_CLIENT_CERT=${pem.crt}\nexport TLS_CLIENT_KEY=${gone}\t# gone\n`,
			`USE_TLS_AUTH=true\nTLS_CLIENT_CERT=${pem.crt}\nTLS_CLIENT_KEY='${gone}'\t\n`,
		];
		for (const form of forms) {
			const result = runCheck(root, form);
			assert.equal(result.include, INCLUDE_OFF, form);
			assert.equal(result.out, offLine(gone, KEY_REASON), form);
		}
		// a # inside quotes is part of the path, a # without a space before it too; a glob character is not expanded
		const odd = `${dir}/c#1*`;
		writeFileSync(odd, readFileSync(pem.crt));
		assert.equal(
			runCheck(root, `USE_TLS_AUTH=true\nTLS_CLIENT_CERT="${odd}"\nTLS_CLIENT_KEY=${pem.key} # k\n`).include,
			INCLUDE_ON,
		);
		assert.equal(
			runCheck(root, `USE_TLS_AUTH=true\nTLS_CLIENT_CERT=${odd}\nTLS_CLIENT_KEY=${pem.key}\n`).include,
			INCLUDE_ON,
		);
		assert.equal(
			runCheck(root, `USE_TLS_AUTH=true\nTLS_CLIENT_CERT=${dir}/c*\nTLS_CLIENT_KEY=${pem.key}\n`).include,
			INCLUDE_OFF,
		);
		if (process.getuid?.() !== 0) {
			chmodSync(pem.key, 0o000);
			assert.equal(runCheck(root, tls(pem.crt, pem.key)).include, INCLUDE_OFF);
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

it("writes the admin include of each admin UI choice", () => {
	const content = (admin_ui) =>
		crowdsecFiles({ ...CROWDSEC_DEFAULTS, admin_ui }).find((file) => file.path === ADMIN_INCLUDE).content;
	assert.equal(content("checked"), ADMIN_CHECKED);
	assert.equal(content("bans"), "set $crowdsec_disable_appsec 1;\n");
	assert.equal(content("out"), "set $npmpro_crowdsec_skip 1;\n");
	assert.equal(content(undefined), ADMIN_CHECKED);
	assert.equal(ADMIN_INCLUDES.bans, ADMIN_BANS);
	assert.equal(ADMIN_INCLUDES.out, ADMIN_OUT);
});

it("keeps the variable that Bans only sets in every nginx config", () => {
	assert.match(read("rootfs/usr/local/nginx/conf/nginx.conf"), DISABLE_APPSEC_MAP);
});
