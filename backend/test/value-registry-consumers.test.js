import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { CROWDSEC_ENV_KEYS } from "../lib/crowdsec/settings.js";
import { ACME_ENV_KEYS, ENVIRONMENT_ITEMS } from "../lib/environment-info.js";
import { EMAIL_ENV_KEYS, NOTIFICATION_ENV_KEYS } from "../lib/mail/settings-rules.js";
import { GEOIP_ENV_KEYS, MONITORING_ENV_KEYS } from "../lib/monitoring-rules.js";
import { ENV_KEYS as OIDC_ENV_KEYS } from "../lib/oidc-rules.js";
import { RUNTIME_RULES } from "../lib/runtime-rules.js";
import { HIDDEN_IDS } from "../lib/setting-ids.js";
import {
	ENV_VALUES,
	envEntry,
	fileFormNames,
	lockOf,
	pageNames,
	STORED_VALUES,
	sealedValues,
	secretEnvNames,
} from "../lib/value-registry.js";

const SEAL_CALL = /\bencrypt\(|\bsealSecret\(|\bsealWebhookText\(/u;
const CONFIG_TAG = /<Config\s[^>]*>/gu;
const TARGET = /\bTarget="(?<name>[^"]*)"/u;
const MASKED = /\bMask="true"/u;
const SERVICE_KEY = /^ {2}[a-z][\w-]*:\s*$/mu;
const ROOT = new URL("../../", import.meta.url).pathname;
const BACKEND = path.join(ROOT, "backend");
const ENVS_SH = readFileSync(path.join(ROOT, "rootfs/usr/local/bin/envs.sh"), "utf8");

const listOf = (name) => {
	const found = new RegExp(`^${name}="(?<names>[^"]*)"$`, "mu").exec(ENVS_SH);
	if (!found) throw new Error(`${name} is not in envs.sh`);
	return found.groups.names.split(" ").filter(Boolean);
};

const missingFrom = (names, allowed) => names.filter((name) => !allowed.includes(name));

const filesUnder = (dir, keep) => {
	const found = [];
	for (const name of readdirSync(dir)) {
		const full = path.join(dir, name);
		if (statSync(full).isDirectory()) {
			if (!["node_modules", "test", "coverage"].includes(name)) found.push(...filesUnder(full, keep));
		} else if (keep(full)) found.push(full);
	}
	return found;
};

describe("value registry and envs.sh", () => {
	const secret = listOf("NPMPRO_SECRET_ENVS");
	const runtime = listOf("NPMPRO_RUNTIME_ENVS");
	const startup = listOf("NPMPRO_STARTUP_ENVS");

	it("has an entry for every name of the three envs.sh lists", () => {
		for (const [list, names] of [
			["NPMPRO_SECRET_ENVS", secret],
			["NPMPRO_RUNTIME_ENVS", runtime],
			["NPMPRO_STARTUP_ENVS", startup],
		]) {
			assert.deepEqual(
				names.filter((name) => !envEntry(name)),
				[],
				`${list} in envs.sh names a variable the registry lacks`,
			);
		}
	});

	it("matches the file-form names to NPMPRO_SECRET_ENVS", () => {
		const fileForm = fileFormNames();
		assert.deepEqual(
			missingFrom(secret, fileForm),
			[],
			"NPMPRO_SECRET_ENVS lists a name the registry does not mark fileForm",
		);
		assert.deepEqual(
			missingFrom(fileForm, secret),
			[],
			"the registry marks a name fileForm that NPMPRO_SECRET_ENVS does not list",
		);
	});

	it("lists every Environment page name in NPMPRO_STARTUP_ENVS", () => {
		assert.deepEqual(
			missingFrom(pageNames(), startup),
			[],
			"the registry gives a name a page that NPMPRO_STARTUP_ENVS does not list",
		);
	});

	it("gives every item of the Environment page the group the registry names", () => {
		for (const item of ENVIRONMENT_ITEMS) {
			assert.equal(
				envEntry(item.name)?.page,
				item.group,
				`${item.name}: ENVIRONMENT_ITEMS group and registry page`,
			);
		}
	});
});

describe("value registry and the lock maps", () => {
	const maps = [
		["oidc", OIDC_ENV_KEYS],
		["email", EMAIL_ENV_KEYS],
		["notifications", NOTIFICATION_ENV_KEYS],
		["monitoring", MONITORING_ENV_KEYS],
		["geoip", GEOIP_ENV_KEYS],
		["crowdsec", CROWDSEC_ENV_KEYS],
		["acme", ACME_ENV_KEYS],
	];
	const pairs = [
		...maps.flatMap(([group, map]) => Object.entries(map).map(([key, name]) => ({ group, key, name }))),
		...RUNTIME_RULES.filter((rule) => rule.env).map((rule) => ({
			group: rule.group,
			key: rule.key,
			name: rule.env,
		})),
	];

	// GOACLA locks every GoAccess option of the logs group: the registry names one of them
	it("locks a setting in the registry that every lock map and runtime rule agrees with", () => {
		const byName = Map.groupBy(pairs, (pair) => pair.name);
		for (const [name, list] of byName) {
			const lock = lockOf(name);
			assert.ok(
				list.some(({ group, key }) => lock?.group === group && lock?.key === key),
				`${name}: the registry locks ${JSON.stringify(lock)}, the code locks ${list.map(({ group, key }) => `${group}/${key}`).join(", ")}`,
			);
		}
	});

	it("has no registry lock that a lock map or runtime rule lacks", () => {
		const known = new Set(pairs.map(({ group, key, name }) => `${name} ${group}/${key}`));
		for (const entry of ENV_VALUES.filter((candidate) => candidate.locks)) {
			const { group, key } = entry.locks;
			assert.ok(known.has(`${entry.name} ${group}/${key}`), `${entry.name}: the registry locks ${group}/${key}`);
		}
	});
});

describe("value registry and the environment reads", () => {
	// names the code reads that are not settings: each is set by the container, the shell scripts or a test
	const INTERNAL_ENVS = [
		// the names of the variables the user set, listed by envs.sh
		"NPMPRO_USER_ENV",
		// the checksum of the saved environment, computed by envs.sh
		"ENV_SHA512SUM",
		// a flag of the start scripts: rewrite every host config at start
		"REGENERATE_ALL",
		// the group id of the nginx worker user, set by start.sh
		"NPMPRO_NGINX_WORKER_GID",
		// a test seam: the path of the process status file
		"NPMPRO_PROC_STATUS",
		// secret-key.js reads it itself: docker exec does not run envs.sh, which turns it into SECRET_KEY
		"SECRET_KEY_FILE",
	];
	const INTERNAL_PREFIXES = ["NPMPRO_TEST_"];
	const READS = [
		/process\.env\.(?<name>[A-Z][A-Z0-9_]*)/gu,
		/process\.env\["(?<name>[A-Z][A-Z0-9_]*)"\]/gu,
		/\benv\.(?<name>[A-Z][A-Z0-9_]*)/gu,
	];

	it("has an entry for every environment variable the backend and the templates read", () => {
		const files = [
			...filesUnder(BACKEND, (file) => file.endsWith(".js")),
			...filesUnder(path.join(BACKEND, "templates"), (file) => file.endsWith(".conf")),
		];
		const unknown = new Map();
		for (const file of new Set(files)) {
			const text = readFileSync(file, "utf8");
			for (const pattern of READS) {
				for (const found of text.matchAll(pattern)) {
					const { name } = found.groups;
					const internal =
						INTERNAL_ENVS.includes(name) || INTERNAL_PREFIXES.some((prefix) => name.startsWith(prefix));
					if (!(internal || envEntry(name))) unknown.set(name, path.relative(ROOT, file));
				}
			}
		}
		assert.deepEqual(
			[...unknown].map(([name, file]) => `${name} (read in ${file})`),
			[],
			"the code reads a variable that has no registry entry and is not internal",
		);
	});
});

describe("value registry and the seal call sites", () => {
	// A new sealed value needs a registry entry (sealed: true) and a line here for the file that writes it.
	// An id is "store key" of a sealed registry entry.
	const WRITES = {
		"internal/acme-account.js": ["npmpro_acme_account eab_kid", "npmpro_acme_account eab_hmac_key"],
		"internal/backup-schedules.js": ["npmpro_backup_schedule passphrase"],
		"internal/crowdsec-setting.js": ["setting:crowdsec api_key", "setting:crowdsec captcha_secret_key"],
		"internal/ddns-record.js": ["npmpro_ddns_record secret"],
		"internal/dns-credential.js": ["npmpro_dns_credential values"],
		"internal/mail-setting.js": ["setting:email password"],
		"internal/monitoring-setting.js": ["setting:geoip license_key"],
		"internal/oidc-setting-rules.js": ["setting:oidc client_secret"],
		"internal/oidc-setting.js": ["setting:oidc client_secret"],
		"internal/totp.js": ["auth secret"],
		"internal/webhook.js": ["npmpro_webhook url", "npmpro_webhook secret", "npmpro_webhook previous_secret"],
		"lib/crowdsec/import.js": ["setting:crowdsec api_key", "setting:crowdsec captcha_secret_key"],
		"lib/crowdsec/settings.js": ["setting:crowdsec api_key", "setting:crowdsec captcha_secret_key"],
		"lib/database/connection-file.js": ["file:database.json password"],
		"lib/notify/webhook-seal.js": ["npmpro_webhook url", "npmpro_webhook secret", "npmpro_webhook previous_secret"],
		"lib/totp-secret.js": ["auth secret"],
		"lib/traffic/visitor-hash.js": ["setting:traffic-state visitor_key"],
	};
	// the key check seals a fixed text, not a saved value; the walker re-seals every sealed entry with a new key
	const SKIPPED = [
		"lib/backup/types.js",
		"lib/instance-key-check.js",
		"lib/secret-box.js",
		"lib/secret-key/command.js",
		"lib/secret-key/sealed-values.js",
	];
	const sealedIds = sealedValues().map((entry) => `${entry.store} ${entry.key}`);

	it("maps every file that seals a value to sealed registry entries", () => {
		const found = [];
		for (const dir of ["internal", "lib"]) {
			for (const file of filesUnder(path.join(BACKEND, dir), (name) => name.endsWith(".js"))) {
				const relative = path.relative(BACKEND, file);
				if (!SKIPPED.includes(relative) && SEAL_CALL.test(readFileSync(file, "utf8"))) found.push(relative);
			}
		}
		assert.deepEqual(
			missingFrom(found, Object.keys(WRITES)),
			[],
			"a file seals a value but is not in WRITES: add the registry entry and a line here",
		);
		assert.deepEqual(
			missingFrom(Object.keys(WRITES), found),
			[],
			"WRITES names a file that has no seal call site any more",
		);
		for (const [file, ids] of Object.entries(WRITES)) {
			for (const id of ids) assert.ok(sealedIds.includes(id), `${file}: "${id}" is not a sealed registry entry`);
		}
	});

	it("has a writing file for every sealed registry entry", () => {
		const written = new Set(Object.values(WRITES).flat());
		assert.deepEqual(
			sealedIds.filter((id) => !written.has(id)),
			[],
			"a sealed registry entry is written by no file in WRITES",
		);
	});
});

describe("value registry, compose.yaml and the Unraid template", () => {
	it("gives every secret that compose.yaml lists its commented NAME_FILE line", () => {
		const compose = readFileSync(path.join(ROOT, "compose.yaml"), "utf8");
		const service = compose.split(SERVICE_KEY)[1] ?? "";
		const missing = secretEnvNames().filter(
			(name) => service.includes(`"${name}=`) && !service.includes(`"${name}_FILE=/run/secrets/`),
		);
		assert.deepEqual(
			missing,
			[],
			`compose.yaml lists ${missing.join(", ")} without its NAME_FILE=/run/secrets/ line`,
		);
	});

	it("masks exactly the secrets in the Unraid template", () => {
		const xml = readFileSync(path.join(ROOT, "unraid-npmpro.xml"), "utf8");
		const secrets = secretEnvNames();
		for (const tag of xml.match(CONFIG_TAG) ?? []) {
			const target = TARGET.exec(tag)?.groups.name;
			const masked = MASKED.test(tag);
			assert.equal(
				masked,
				secrets.includes(target),
				`unraid-npmpro.xml: ${target} is ${masked ? "masked but is no secret" : 'a secret without Mask="true"'}`,
			);
		}
	});
});

describe("sealed settings rows", () => {
	it("are hidden from the generic settings route or sanitized by sanitizeRow (oidc, geoip)", () => {
		const ids = new Set(
			STORED_VALUES.filter((entry) => entry.sealed && entry.store.startsWith("setting:")).map((entry) =>
				entry.store.slice("setting:".length),
			),
		);
		for (const id of ids) assert.ok(HIDDEN_IDS.includes(id) || ["oidc", "geoip"].includes(id), id);
	});
});
