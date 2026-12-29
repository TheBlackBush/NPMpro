import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { DEFAULT_IPV4_SERVICES, DEFAULT_IPV6_SERVICES } from "../lib/ddns/public-ip.js";
import { ddnsSettingsOf } from "../lib/ddns/settings.js";
import {
	ACME_ENV_KEYS,
	ENVIRONMENT_GROUPS,
	ENVIRONMENT_ITEMS,
	environmentInfo,
	LOCK_GROUP_ORDER,
	lockedByOf,
	settingLocksOf,
} from "../lib/environment-info.js";
import { EMAIL_ENV_KEYS, NOTIFICATION_ENV_KEYS } from "../lib/mail/settings-rules.js";
import { mergeMonitoringConfig } from "../lib/monitoring-rules.js";
import { isResolverAddress } from "../lib/resolver-address.js";
import { createRuntimeConfig } from "../lib/runtime-config.js";
import { RUNTIME_RULES } from "../lib/runtime-rule-table.js";
import { RUNTIME_ENV_NAMES, userSetEnvNames } from "../lib/runtime-rules.js";
import { displaysSet, envEntry, pageNames, secretEnvNames } from "../lib/value-registry.js";

const RUNTIME_LINE = /^NPMPRO_RUNTIME_ENVS="(?<names>[^"]*)"$/mu;
const SECRET_LINE = /^NPMPRO_SECRET_ENVS="(?<names>[^"]*)"$/mu;
const STARTUP_LINE = /^NPMPRO_STARTUP_ENVS="(?<names>[^"]*)"$/mu;
const ENVS_SH = new URL("../../rootfs/usr/local/bin/envs.sh", import.meta.url);
const SECRET_NAMES = ["DB_MYSQL_PASSWORD", "DB_POSTGRES_PASSWORD", "INITIAL_ADMIN_PASSWORD"];
const sorted = (list) => [...list].sort((a, b) => a.localeCompare(b));
const itemOf = (info, name) => info.groups.flatMap((group) => group.items).find((entry) => entry.name === name);

it("never returns a value for a secret item, set or not", () => {
	const env = Object.fromEntries(SECRET_NAMES.map((name) => [name, "hunter2"]));
	for (const source of [env, {}]) {
		const info = environmentInfo(source, []);
		for (const name of SECRET_NAMES) {
			const entry = itemOf(info, name);
			assert.equal(entry.secret, true);
			assert.equal(Object.hasOwn(entry, "value"), false, name);
			assert.equal(entry.default, null);
			assert.equal(entry.set, source === env);
		}
		assert.equal(JSON.stringify(info).includes("hunter2"), false);
	}
});

it("leaves the ACME account variables to the card: no item, in the startup and secret lists, locks as acme settings", () => {
	const names = ENVIRONMENT_ITEMS.map((entry) => entry.name);
	const envs = readFileSync(ENVS_SH, "utf8");
	const startup = STARTUP_LINE.exec(envs).groups.names.split(" ");
	const secrets = SECRET_LINE.exec(envs).groups.names.split(" ");
	for (const name of Object.values(ACME_ENV_KEYS)) {
		assert.equal(names.includes(name), false, name);
		assert.ok(startup.includes(name), name);
		// the variables that can also be given as a file (envs.sh): the email stays, so ACME_EMAIL__FILE keeps working
		assert.equal(secrets.includes(name), name !== "ACME_SERVER", name);
	}
	const env = {
		NPMPRO_USER_ENV: "ACME_SERVER ACME_EMAIL ACME_EAB_KID ACME_EAB_HMAC_KEY",
		ACME_EAB_HMAC_KEY: "hunter2",
	};
	const locks = settingLocksOf({ acme: ["server", "email", "eab_kid", "eab_hmac_key"] });
	const info = environmentInfo(env, [{ group: "certificates", key: "key_type" }, ...locks]);
	assert.deepEqual(
		info.locked_runtime.map(({ group, key, env: name, reason }) => [group, key, name, reason]),
		[
			["acme", "server", "ACME_SERVER", null],
			["acme", "email", "ACME_EMAIL", null],
			["acme", "eab_kid", "ACME_EAB_KID", null],
			["acme", "eab_hmac_key", "ACME_EAB_HMAC_KEY", null],
			["certificates", "key_type", "ACME_KEY_TYPE", null],
		],
	);
	assert.equal(JSON.stringify(info).includes("hunter2"), false);
	assert.deepEqual(settingLocksOf({ acme: [] }), []);
});

it("marks an item secret exactly when the registry says it shows set", () => {
	for (const item of ENVIRONMENT_ITEMS) {
		assert.equal(item.secret, displaysSet(envEntry(item.name)), item.name);
	}
	for (const name of secretEnvNames()) {
		const item = ENVIRONMENT_ITEMS.find((entry) => entry.name === name);
		if (item) assert.equal(item.secret, true, name);
	}
});

it("reports set from the user list and is_default when unset or equal to the default", () => {
	const env = { NPMPRO_USER_ENV: "HTTP_PORT HTTPS_PORT", HTTP_PORT: "8080", HTTPS_PORT: "443", NPM_PORT: "81" };
	const info = environmentInfo(env, []);
	assert.deepEqual(itemOf(info, "HTTP_PORT"), {
		name: "HTTP_PORT",
		value: "8080",
		default: "80",
		is_default: false,
		secret: false,
		set: true,
	});
	assert.equal(itemOf(info, "HTTPS_PORT").is_default, true);
	assert.equal(itemOf(info, "HTTPS_PORT").set, true);
	// filled in by envs.sh, not set by the user
	const filled = itemOf(info, "NPM_PORT");
	assert.equal(filled.set, false);
	assert.equal(filled.is_default, true);
	assert.equal(filled.value, "81");
});

it("shows the default value of an unset item", () => {
	const entry = itemOf(environmentInfo({}, []), "NPM_IPV4_BINDING");
	assert.equal(entry.value, "0.0.0.0");
	assert.equal(entry.set, false);
	assert.equal(entry.is_default, true);
});

it("puts every item in a known group, without duplicates or runtime names", () => {
	const names = ENVIRONMENT_ITEMS.map((entry) => entry.name);
	assert.equal(new Set(names).size, names.length);
	for (const entry of ENVIRONMENT_ITEMS) {
		assert.ok(ENVIRONMENT_GROUPS.includes(entry.group), entry.name);
		assert.equal(entry.description_key, `environment.${entry.group}.${entry.name}`);
		assert.equal(RUNTIME_ENV_NAMES.includes(entry.name), false, entry.name);
	}
	const info = environmentInfo({}, []);
	assert.deepEqual(
		info.groups.map((group) => group.id),
		ENVIRONMENT_GROUPS,
	);
	assert.equal(info.groups.flatMap((group) => group.items).length, names.length);
});

it("lists the locked runtime settings with their env var and names the variable that actually locks", () => {
	{
		const info = environmentInfo({}, [
			{ group: "certificates", key: "key_type" },
			{ group: "logs", key: "write_log_files" },
		]);
		assert.deepEqual(info.locked_runtime, [
			{ group: "certificates", key: "key_type", env: "ACME_KEY_TYPE", reason: null, shadowed: false },
			{ group: "logs", key: "write_log_files", env: "LOGROTATE", reason: null, shadowed: false },
		]);
		assert.deepEqual(environmentInfo({}, undefined).locked_runtime, []);
	}
	{
		const info = environmentInfo({}, [
			{ group: "certificates", key: "key_type", env: "ACME_KEY_SIZE", reason: "key-size" },
			{ group: "certificates", key: "must_staple", env: "ACME_OCSP_STAPLING", reason: "ocsp-stapling-off" },
			{ group: "logs", key: "write_log_files", env: "GOA", reason: "goaccess" },
		]);
		assert.deepEqual(
			info.locked_runtime.map(({ key, env, reason }) => [key, env, reason]),
			[
				["key_type", "ACME_KEY_SIZE", "key-size"],
				["must_staple", "ACME_OCSP_STAPLING", "ocsp-stapling-off"],
				["write_log_files", "GOA", "goaccess"],
			],
		);
	}
});

it("lists NGINX_LOG_FORMAT as a runtime name and as the variable that locks log_format", () => {
	assert.ok(RUNTIME_ENV_NAMES.includes("NGINX_LOG_FORMAT"));
	assert.ok(RUNTIME_LINE.exec(readFileSync(ENVS_SH, "utf8"))?.groups.names.split(" ").includes("NGINX_LOG_FORMAT"));
	assert.deepEqual(environmentInfo({}, [{ group: "logs", key: "log_format" }]).locked_runtime, [
		{ group: "logs", key: "log_format", env: "NGINX_LOG_FORMAT", reason: null, shadowed: false },
	]);
});

it("envs.sh accepts an unset, classic or json NGINX_LOG_FORMAT and refuses anything else, also several lines", () => {
	const text = readFileSync(ENVS_SH, "utf8");
	const start = text.indexOf('case "$NGINX_LOG_FORMAT" in');
	const block = text.slice(start, text.indexOf("esac", start) + "esac".length).replace("sleep inf", "exit 3");
	const run = (value) =>
		spawnSync("sh", ["-c", block], { env: { PATH: process.env.PATH, NGINX_LOG_FORMAT: value }, encoding: "utf8" });
	for (const value of ["", "classic", "json"]) assert.equal(run(value).status, 0, value);
	for (const value of ["xml", "JSON", "json\nclassic", "classic\n"]) {
		const out = run(value);
		assert.equal(out.status, 3, JSON.stringify(value));
		assert.equal(out.stdout, "NGINX_LOG_FORMAT needs to be classic or json.\n");
	}
});

it("envs.sh checks NGINX_RESOLVER exactly like the setting's rule", () => {
	const text = readFileSync(ENVS_SH, "utf8");
	const start = text.indexOf('if [ -n "$NGINX_RESOLVER" ]; then');
	const block = text
		.slice(start, text.indexOf('if ! echo "$NGINX_RESOLVER_HOSTS"', start))
		.replaceAll("sleep inf", "exit 3");
	const run = (value) =>
		spawnSync("sh", ["-c", block], { env: { PATH: process.env.PATH, NGINX_RESOLVER: value }, encoding: "utf8" });
	const words = [
		"1.1.1.1",
		"1.1.1.1:53",
		"[2606:4700::1111]",
		"[2606:4700::1111]:5353",
		"[::1]:53",
		"[::]",
		"[1::]",
		"[::ffff:1.1.1.1]",
		"[1:2:3:4:5:6:1.1.1.1]",
		"[1:2:3:4:5:6:7:8]",
		"[1:2:3:4:5:6:7::]",
		"[::2:3:4:5:6:7:8]",
		"1.1.1.1:65535",
		"0.0.0.0",
		"255.255.255.255",
		"dns.example",
		"2606:4700::1111",
		"1.1.1.1:0",
		"1.1.1.1:65536",
		"1.1.1.1:99999",
		"1.1.1.1:",
		"1.1.1.1:000053",
		"1.1.1",
		"1.1.1.1.1",
		"[1.1.1.1]",
		"999.1.1.1",
		"1.1.1.256",
		"01.1.1.1",
		"[:::]",
		"[1::2::3]",
		"[1:2:3:4:5:6:7:8:9]",
		"[1:2:3:4:5:6:7:8::]",
		"[1.1.1.1::]",
		"[::1.1.1.1:1]",
		"[1:2:3:4:5:6:7]",
		"[12345::1]",
		"[zz::1]",
		"[::1",
		"[::1]x",
		"[::1]:53:1",
	];
	for (const word of words) {
		const out = run(word);
		assert.equal(out.status, isResolverAddress(word) ? 0 : 3, word);
		assert.equal(out.stdout === "", isResolverAddress(word), word);
	}
	assert.equal(run("").status, 0);
	assert.equal(run("1.1.1.1  [::1]:53").status, 0);
	assert.equal(run("1.1.1.1 1.1.1.1").status, 3);
	assert.equal(run("1.1.1.1 1.1.1.2 1.1.1.3 1.1.1.4 1.1.1.5 1.1.1.6 1.1.1.7 1.1.1.8").status, 0);
	assert.equal(run("1.1.1.1 1.1.1.2 1.1.1.3 1.1.1.4 1.1.1.5 1.1.1.6 1.1.1.7 1.1.1.8 1.1.1.9").status, 3);
	assert.equal(run("1.1.1.1 dns.example").status, 3);
});

it("envs.sh checks NGINX_RESOLVER_VALID exactly like the setting's rule", () => {
	const text = readFileSync(ENVS_SH, "utf8");
	const start = text.indexOf('if [ -n "$NGINX_RESOLVER_VALID" ]; then');
	const block = text.slice(start, text.indexOf("\nfi\n", start) + "\nfi\n".length).replaceAll("sleep inf", "exit 3");
	const rule = RUNTIME_RULES.find((entry) => entry.key === "resolver_valid");
	const run = (value) =>
		spawnSync("sh", ["-c", block], {
			env: { PATH: process.env.PATH, NGINX_RESOLVER_VALID: value },
			encoding: "utf8",
		});
	const values = [
		"",
		"30s",
		"90",
		"1w",
		"1M",
		"1y",
		"5m",
		"1h30m",
		"1y1M1w1d1h1m1s",
		"100ms",
		"1s500ms",
		"0",
		"0s",
		"00",
		"30 s",
		"30s\n1",
		"30s\n",
		"30s\nx;}",
		"-1",
		"1x",
		"30S",
		"1m1h",
		"1s1s",
		"1h 30m",
		"9".repeat(32),
		"9".repeat(33),
	];
	for (const value of values) {
		const expected = rule.validate(value) === null;
		const out = run(value);
		assert.equal(out.status, expected ? 0 : 3, JSON.stringify(value));
		assert.equal(out.stdout === "", expected, JSON.stringify(value));
	}
});

it("lists NGINX_TLS_HANDSHAKE_LOG as a runtime name and as the variable that locks tls_handshake_log", () => {
	assert.ok(RUNTIME_ENV_NAMES.includes("NGINX_TLS_HANDSHAKE_LOG"));
	assert.ok(
		RUNTIME_LINE.exec(readFileSync(ENVS_SH, "utf8"))?.groups.names.split(" ").includes("NGINX_TLS_HANDSHAKE_LOG"),
	);
	assert.deepEqual(environmentInfo({}, [{ group: "logs", key: "tls_handshake_log" }]).locked_runtime, [
		{ group: "logs", key: "tls_handshake_log", env: "NGINX_TLS_HANDSHAKE_LOG", reason: null, shadowed: false },
	]);
});

it("envs.sh accepts an unset, true or false NGINX_TLS_HANDSHAKE_LOG and refuses anything else, also several lines", () => {
	const text = readFileSync(ENVS_SH, "utf8");
	const start = text.indexOf('case "$NGINX_TLS_HANDSHAKE_LOG" in');
	const block = text.slice(start, text.indexOf("esac", start) + "esac".length).replace("sleep inf", "exit 3");
	const run = (value) =>
		spawnSync("sh", ["-c", block], {
			env: { PATH: process.env.PATH, NGINX_TLS_HANDSHAKE_LOG: value },
			encoding: "utf8",
		});
	for (const value of ["", "true", "false"]) assert.equal(run(value).status, 0, value);
	for (const value of ["TRUE", "yes", "1", "true\nfalse"]) {
		const out = run(value);
		assert.equal(out.status, 3, JSON.stringify(value));
		assert.equal(out.stdout, "NGINX_TLS_HANDSHAKE_LOG needs to be true or false.\n");
	}
});

it("envs.sh accepts true or false for REDIRECT_HTTP_TO_HTTPS, false when it is unset or empty, and refuses the rest", () => {
	const text = readFileSync(ENVS_SH, "utf8");
	const fallback = text.split("\n").find((line) => line.startsWith("export REDIRECT_HTTP_TO_HTTPS="));
	const start = text.indexOf('case "$REDIRECT_HTTP_TO_HTTPS" in');
	const block = text.slice(start, text.indexOf("esac", start) + "esac".length).replace("sleep inf", "exit 3");
	const run = (value) =>
		spawnSync("sh", ["-c", `${fallback}\n${block}\nprintf %s "$REDIRECT_HTTP_TO_HTTPS"`], {
			env: { PATH: process.env.PATH, ...(value === undefined ? {} : { REDIRECT_HTTP_TO_HTTPS: value }) },
			encoding: "utf8",
		});
	for (const [value, want] of [
		[undefined, "false"],
		["", "false"],
		["true", "true"],
		["false", "false"],
	]) {
		const out = run(value);
		assert.deepEqual([out.status, out.stdout], [0, want], String(value));
	}
	for (const value of ["TRUE", "yes", "1", "true\nfalse"]) {
		const out = run(value);
		assert.equal(out.status, 3, JSON.stringify(value));
		assert.equal(out.stdout, "REDIRECT_HTTP_TO_HTTPS needs to be true or false.\n");
	}
});

it("lists the runtime and environment names once in envs.sh", () => {
	const text = readFileSync(ENVS_SH, "utf8");
	const runtime = RUNTIME_LINE.exec(text)?.groups.names.split(" ") ?? [];
	const startup = STARTUP_LINE.exec(text)?.groups.names.split(" ") ?? [];
	const names = [...runtime, ...startup];
	assert.equal(new Set(names).size, names.length);
	assert.deepEqual(sorted(runtime), sorted(RUNTIME_ENV_NAMES));
	// the ACME account variables stay in the list (user env, _FILE) but the card shows them, not this page
	const acme = Object.values(ACME_ENV_KEYS);
	assert.deepEqual(
		sorted(startup.filter((name) => !acme.includes(name))),
		sorted(ENVIRONMENT_ITEMS.map((entry) => entry.name)),
	);
});

it("envs.sh hashes only the runtime vars the env sets: startup vars like TZ or PUID do not regenerate hosts", () => {
	const text = readFileSync(ENVS_SH, "utf8");
	const block = text.slice(
		text.indexOf("NPMPRO_RUNTIME_ENVS="),
		text.indexOf("export NPMPRO_USER_ENV") + "export NPMPRO_USER_ENV".length,
	);
	const run = (env) => {
		const out = spawnSync("sh", ["-c", `${block}\nprintf '%s|%s' "$NPMPRO_USER_ENV" "$NPMPRO_USER_RUNTIME_ENV"`], {
			env: { PATH: process.env.PATH, ...env },
			encoding: "utf8",
		});
		assert.equal(out.status, 0, out.stderr);
		return out.stdout.split("|");
	};
	assert.deepEqual(run({ ACME_KEY_TYPE: "rsa", TZ: "UTC", PUID: "99", ACME_KEY_SIZE: "" }), [
		"ACME_KEY_TYPE PUID TZ",
		"ACME_KEY_TYPE",
	]);
	assert.deepEqual(run({ ACME_KEY_TYPE: "rsa" }), ["ACME_KEY_TYPE", "ACME_KEY_TYPE"]);
	assert.deepEqual(run({ TZ: "UTC" }), ["TZ", ""]);
	const hashLine = text.split("\n").find((line) => line.startsWith("ENV_SHA512SUM="));
	assert.ok(hashLine.includes('echo "$NPMPRO_USER_RUNTIME_ENV"'));
	assert.equal(hashLine.includes('"$NPMPRO_USER_ENV"'), false);
});

it("keeps userSetEnvNames to the runtime names", () => {
	const env = { NPMPRO_USER_ENV: "ACME_KEY_TYPE HTTP_PORT", ACME_KEY_TYPE: "rsa", HTTP_PORT: "8080" };
	assert.deepEqual([...userSetEnvNames(env)], ["ACME_KEY_TYPE"]);
});

it("lists ENABLE_PRERUN, which entrypoint.sh reads without exporting a default", () => {
	const entrypoint = readFileSync(new URL("../../rootfs/usr/local/bin/entrypoint.sh", import.meta.url), "utf8");
	assert.equal(/^\s*export ENABLE_PRERUN/mu.test(entrypoint), false);
	const unset = itemOf(environmentInfo({ NPMPRO_USER_ENV: "" }, []), "ENABLE_PRERUN");
	assert.equal(unset.value, "false");
	assert.equal(unset.set, false);
	const set = itemOf(
		environmentInfo({ NPMPRO_USER_ENV: "ENABLE_PRERUN", ENABLE_PRERUN: "true" }, []),
		"ENABLE_PRERUN",
	);
	assert.equal(set.value, "true");
	assert.equal(set.set, true);
	assert.equal(set.is_default, false);
});

it("lists the OIDC, monitoring and GeoIP env locks with their variables, in settings menu order", () => {
	const env = { NPMPRO_USER_ENV: "", LOGROTATE: "false" };
	const locks = settingLocksOf({
		oidc: ["issuer_url", "client_secret"],
		monitoring: ["traffic_enabled", "retention_days"],
		geoip: ["license_key", "editions"],
	});
	const info = environmentInfo(env, [{ group: "advanced", key: "gravatar" }, ...locks]);
	assert.deepEqual(
		info.locked_runtime.map(({ group, key, env: name, reason }) => [group, key, name, reason]),
		[
			["oidc", "issuer_url", "OIDC_ISSUER_URL", null],
			["oidc", "client_secret", "OIDC_CLIENT_SECRET", null],
			["monitoring", "traffic_enabled", "TRAFFIC_STATS", null],
			["monitoring", "retention_days", "TRAFFIC_RETENTION_DAYS", null],
			["geoip", "license_key", "GEOIP_LICENSE_KEY", null],
			["geoip", "editions", "GEOIP_EDITIONS", null],
			["advanced", "gravatar", "DISABLE_GRAVATAR", null],
		],
	);
});

it("never names LOGROTATE or GOA as a lock of traffic statistics, only TRAFFIC_STATS", () => {
	const traffic = (env) => settingLocksOf({ monitoring: mergeMonitoringConfig({}, env).locked });
	assert.deepEqual(traffic({ NPMPRO_USER_ENV: "LOGROTATE", LOGROTATE: "true" }), []);
	assert.deepEqual(traffic({ NPMPRO_USER_ENV: "GOA", LOGROTATE: "true", GOA: "true" }), []);
	assert.deepEqual(
		traffic({ NPMPRO_USER_ENV: "LOGROTATE TRAFFIC_STATS", LOGROTATE: "true", TRAFFIC_STATS: "false" }),
		[{ group: "monitoring", key: "traffic_enabled", env: "TRAFFIC_STATS", reason: null }],
	);
});

it("matches the environment response schema with the setting locks", async () => {
	const { getCompiledSchema } = await import("../schema/index.js");
	const { default: Ajv } = await import("ajv/dist/2020.js");
	const schema = await getCompiledSchema();
	const response = schema.paths["/settings/environment"].get.responses["200"].content["application/json"].schema;
	const env = { NPMPRO_USER_ENV: "LOGROTATE", LOGROTATE: "true" };
	const info = environmentInfo(env, [
		{ group: "logs", key: "write_log_files", env: "GOA", reason: "goaccess" },
		...settingLocksOf({ oidc: ["client_id"], monitoring: ["traffic_enabled"], geoip: ["account_id"] }),
	]);
	const ajv = new Ajv({ strict: false, allowUnionTypes: true });
	assert.equal(ajv.validate(response, info), true, ajv.errorsText());
	assert.deepEqual(response.properties.locked_runtime.items.properties.group.enum, LOCK_GROUP_ORDER);
});

it("shows TZ and GOA as settings: the running value without the variable, set and locking with it", () => {
	const fromSettings = environmentInfo({ NPMPRO_USER_ENV: "", TZ: "Europe/Berlin", GOA: "false" }, []);
	assert.deepEqual(itemOf(fromSettings, "TZ"), {
		name: "TZ",
		value: "Europe/Berlin",
		default: "UTC",
		is_default: false,
		secret: false,
		set: false,
		setting: "advanced",
	});
	assert.equal(itemOf(fromSettings, "GOA").setting, "monitoring");
	assert.equal(itemOf(fromSettings, "GOA").is_default, true);
	assert.equal(itemOf(environmentInfo({}, []), "TZ").value, "UTC");
	const fromEnv = itemOf(environmentInfo({ NPMPRO_USER_ENV: "TZ", TZ: "Asia/Tokyo" }, []), "TZ");
	assert.equal(fromEnv.set, true);
	assert.equal(fromEnv.value, "Asia/Tokyo");
	assert.equal(itemOf(environmentInfo({}, []), "NPM_PORT").setting, undefined);
});

it("leaves the locks of the GoAccess report setting out of the env locked list", () => {
	const info = environmentInfo({ NPMPRO_USER_ENV: "" }, [
		{ group: "logs", key: "write_log_files", env: "GOA", reason: "goaccess-setting" },
		{ group: "logs", key: "log_rotations" },
	]);
	assert.deepEqual(
		info.locked_runtime.map(({ key }) => key),
		["log_rotations"],
	);
	// GOA=true from the setting turned LOGROTATE on in envs.sh: traffic statistics are not locked by an env var
	const fromSetting = { NPMPRO_USER_ENV: "", LOGROTATE: "true", GOA: "true" };
	assert.deepEqual(settingLocksOf({ monitoring: mergeMonitoringConfig({}, fromSetting).locked }), []);
});

it("lists the CrowdSec env locks after forward authentication", () => {
	const locks = settingLocksOf({ crowdsec: ["enabled", "api_key"] });
	const info = environmentInfo({ NPMPRO_USER_ENV: "" }, [{ group: "advanced", key: "gravatar" }, ...locks]);
	assert.deepEqual(
		info.locked_runtime.map(({ group, key, env: name }) => [group, key, name]),
		[
			["crowdsec", "enabled", "CROWDSEC_ENABLED"],
			["crowdsec", "api_key", "CROWDSEC_API_KEY"],
			["advanced", "gravatar", "DISABLE_GRAVATAR"],
		],
	);
});

it("names the variable of every locked oidc, monitoring and geoip key (locked_by), names only", () => {
	assert.deepEqual(lockedByOf("oidc", ["issuer_url", "client_secret"]), {
		issuer_url: "OIDC_ISSUER_URL",
		client_secret: "OIDC_CLIENT_SECRET",
	});
	assert.deepEqual(lockedByOf("monitoring", ["retention_days"]), { retention_days: "TRAFFIC_RETENTION_DAYS" });
	assert.deepEqual(lockedByOf("geoip", ["account_id", "editions"]), {
		account_id: "GEOIP_ACCOUNT_ID",
		editions: "GEOIP_EDITIONS",
	});
	assert.deepEqual(lockedByOf("geoip", []), {});
	assert.deepEqual(lockedByOf("oidc", undefined), {});
	// a key without a name in the map has no entry
	assert.deepEqual(lockedByOf("oidc", ["unknown_key", "skip_mfa"]), { skip_mfa: "OIDC_SKIP_MFA" });
});

it("lists Write log files as locked by CROWDSEC_ENABLED like GOA, and not when CrowdSec is turned on in Settings", () => {
	const lock = (reason) =>
		environmentInfo({}, [{ group: "logs", key: "write_log_files", env: "CROWDSEC_ENABLED", reason }]);
	assert.deepEqual(lock("crowdsec").locked_runtime, [
		{ group: "logs", key: "write_log_files", env: "CROWDSEC_ENABLED", reason: "crowdsec", shadowed: false },
	]);
	assert.deepEqual(lock("crowdsec-setting").locked_runtime, []);
});

it("lists the DDNS names as runtime names, each locking its own ddns key", () => {
	const listed = RUNTIME_LINE.exec(readFileSync(ENVS_SH, "utf8"))?.groups.names.split(" ") ?? [];
	for (const [key, env] of [
		["period", "DDNS_PERIOD"],
		["cooldown", "DDNS_COOLDOWN"],
		["ipv4_services", "DDNS_IPV4_SERVICES"],
		["ipv6_services", "DDNS_IPV6_SERVICES"],
		["resolver", "DDNS_RESOLVER"],
	]) {
		assert.ok(RUNTIME_ENV_NAMES.includes(env), env);
		assert.ok(listed.includes(env), env);
		assert.deepEqual(environmentInfo({}, [{ group: "ddns", key }]).locked_runtime, [
			{ group: "ddns", key, env, reason: null, shadowed: false },
		]);
	}
});

it("envs.sh has no check for a DDNS_ variable: an invalid value never stops the start", () => {
	const text = readFileSync(ENVS_SH, "utf8");
	// only the runtime names list mentions them: no export, no check, no sleep inf for them
	assert.deepEqual(
		text.split("\n").filter((line) => line.includes("DDNS_") && !line.startsWith("NPMPRO_RUNTIME_ENVS=")),
		[],
	);
});

it("drops an invalid DDNS_ env value, falls back to the default and logs one warning at startup", async () => {
	const bad = {
		DDNS_PERIOD: "30s",
		DDNS_COOLDOWN: "soon",
		DDNS_IPV4_SERVICES: "http://a.example",
		DDNS_IPV6_SERVICES: "nope",
		DDNS_RESOLVER: "dns.example",
	};
	const env = { ...bad, NPMPRO_USER_ENV: Object.keys(bad).join(" ") };
	const warnings = [];
	const config = createRuntimeConfig({
		readStored: async () => ({}),
		env,
		log: { warn: (line) => warnings.push(line) },
	});
	const { values, locked } = await config.getRuntimeConfig("ddns");
	assert.equal(values.period, "5m");
	assert.equal(values.cooldown, "5m");
	assert.deepEqual(values.ipv4_services, DEFAULT_IPV4_SERVICES);
	assert.deepEqual(values.ipv6_services, DEFAULT_IPV6_SERVICES);
	assert.deepEqual(values.resolver, []);
	assert.deepEqual(locked, []);
	assert.deepEqual(
		warnings,
		["period", "cooldown", "ipv4_services", "ipv6_services", "resolver"].map(
			(key) =>
				`Runtime setting ddns.${key}: the env value cannot be used, the stored value or the default applies`,
		),
	);
	await config.getRuntimeConfig("ddns");
	assert.equal(warnings.length, 5);
});

it("gives the updater the stored value an invalid DDNS_ env value leaves in place, like the view", async () => {
	const env = { DDNS_COOLDOWN: "30s", NPMPRO_USER_ENV: "DDNS_COOLDOWN" };
	const warnings = [];
	const config = createRuntimeConfig({
		readStored: async () => ({ cooldown: "20m" }),
		env,
		log: { warn: (line) => warnings.push(line) },
	});
	const view = await config.getRuntimeConfig("ddns");
	assert.equal(view.values.cooldown, "20m");
	assert.deepEqual(view.locked, []);
	assert.equal(ddnsSettingsOf(config.effectiveEnv()).cooldownMs, 20 * 60_000);
	await config.getRuntimeConfig("ddns");
	assert.deepEqual(warnings, [
		"Runtime setting ddns.cooldown: the env value cannot be used, the stored value or the default applies",
	]);
});

it("lists the mail and notification env locks, the mail credentials are secret envs, none is a startup env", () => {
	const envs = readFileSync(ENVS_SH, "utf8");
	const secrets = SECRET_LINE.exec(envs).groups.names.split(" ");
	const startup = STARTUP_LINE.exec(envs).groups.names.split(" ");
	const runtime = RUNTIME_LINE.exec(envs).groups.names.split(" ");
	assert.ok(secrets.includes("SMTP_USERNAME"));
	assert.ok(secrets.includes("SMTP_PASSWORD"));
	for (const name of [...Object.values(EMAIL_ENV_KEYS), ...Object.values(NOTIFICATION_ENV_KEYS)]) {
		assert.equal(startup.includes(name) || runtime.includes(name), false, name);
		assert.equal(
			ENVIRONMENT_ITEMS.some((entry) => entry.name === name),
			false,
			name,
		);
		assert.equal(secrets.includes(name), name === "SMTP_USERNAME" || name === "SMTP_PASSWORD", name);
	}
	const locks = settingLocksOf({ email: ["host", "password"], notifications: ["public_url"], oidc: ["skip_mfa"] });
	assert.deepEqual(
		environmentInfo({ NPMPRO_USER_ENV: "" }, locks).locked_runtime.map((lock) => [lock.group, lock.key, lock.env]),
		[
			["oidc", "skip_mfa", "OIDC_SKIP_MFA"],
			["email", "host", "SMTP_HOST"],
			["email", "password", "SMTP_PASSWORD"],
			["notifications", "public_url", "PUBLIC_URL"],
		],
	);
	assert.deepEqual(lockedByOf("email", ["port", "nope"]), { port: "SMTP_PORT" });
	assert.ok(Object.values(EMAIL_ENV_KEYS).includes("PASSWORD_RESET"));
	assert.deepEqual(lockedByOf("email", ["allow_password_reset"]), { allow_password_reset: "PASSWORD_RESET" });
	assert.deepEqual(lockedByOf("notifications", ["default_language"]), { default_language: "MAIL_LANGUAGE" });
	assert.deepEqual(lockedByOf("email", ["invitations", "account_notices"]), {
		invitations: "MAIL_INVITATIONS",
		account_notices: "MAIL_ACCOUNT_NOTICES",
	});
});

it("shows the first-start email as a value and marks the first-start variables", () => {
	const env = { NPMPRO_USER_ENV: "INITIAL_ADMIN_EMAIL", INITIAL_ADMIN_EMAIL: "admin@example.com" };
	const email = itemOf(environmentInfo(env, []), "INITIAL_ADMIN_EMAIL");
	assert.equal(email.value, "admin@example.com");
	assert.equal(email.secret, false);
	assert.equal(email.set, true);
	const all = environmentInfo({}, []).groups.flatMap((group) => group.items);
	const marked = all.filter((entry) => Object.hasOwn(entry, "first_start_only"));
	assert.deepEqual(
		marked.map((entry) => entry.name),
		["INITIAL_ADMIN_EMAIL", "INITIAL_ADMIN_USERNAME", "INITIAL_ADMIN_PASSWORD", "INITIAL_DEFAULT_PAGE"],
	);
	assert.deepEqual(
		marked.map((entry) => entry.first_start_only),
		[true, true, true, true],
	);
});

it("lists the cookie secret as a secret, the MySQL TLS flags and the key file path", () => {
	const set = itemOf(
		environmentInfo({ NPMPRO_USER_ENV: "COOKIE_SECRET", COOKIE_SECRET: "hunter2" }, []),
		"COOKIE_SECRET",
	);
	assert.deepEqual(set, { name: "COOKIE_SECRET", default: null, is_default: false, secret: true, set: true });
	const info = environmentInfo({}, []);
	assert.equal(itemOf(info, "COOKIE_SECRET").set, false);
	assert.equal(itemOf(info, "DB_MYSQL_SSL").default, "false");
	assert.equal(itemOf(info, "DB_MYSQL_SSL_REJECT_UNAUTHORIZED").default, "true");
	assert.equal(itemOf(info, "DB_MYSQL_SSL_VERIFY_IDENTITY").default, "true");
	assert.equal(itemOf(info, "NPMPRO_SECRET_KEY_FILE").default, "/data/npmpro/secret.key");
	const key = itemOf(environmentInfo({ NPMPRO_USER_ENV: "SECRET_KEY", SECRET_KEY: "x" }, []), "SECRET_KEY");
	assert.deepEqual(key, { name: "SECRET_KEY", default: null, is_default: false, secret: true, set: true });
	assert.equal(itemOf(info, "SECRET_KEY").set, false);
	const names = info.groups.find((group) => group.id === "database").items.map((entry) => entry.name);
	assert.equal(names.indexOf("SECRET_KEY"), names.indexOf("COOKIE_SECRET") + 1);
	const database = info.groups.find((group) => group.id === "database").items.map((entry) => entry.name);
	assert.ok(database.indexOf("DB_MYSQL_SSL") === database.indexOf("DB_MYSQL_PASSWORD") + 1);
});

it("lists exactly the registry page names as items", () => {
	const names = ENVIRONMENT_ITEMS.map((entry) => entry.name);
	assert.deepEqual(sorted(pageNames()), sorted(names));
});

it("lists CLEAR_CLIENT_HEADERS on the network page as a plain flag, default true", () => {
	const item = ENVIRONMENT_ITEMS.find((entry) => entry.name === "CLEAR_CLIENT_HEADERS");
	assert.equal(item?.group, "network");
	assert.equal(item.default, "true");
	assert.equal(item.secret, false);
	assert.equal(envEntry("CLEAR_CLIENT_HEADERS").class, "plain");
	assert.equal(envEntry("CLEAR_CLIENT_HEADERS").page, "network");
	const unset = itemOf(environmentInfo({}, []), "CLEAR_CLIENT_HEADERS");
	assert.equal(unset.value, "true");
	assert.equal(unset.is_default, true);
	assert.equal(unset.set, false);
	const off = itemOf(
		environmentInfo({ NPMPRO_USER_ENV: "CLEAR_CLIENT_HEADERS", CLEAR_CLIENT_HEADERS: "false" }, []),
		"CLEAR_CLIENT_HEADERS",
	);
	assert.equal(off.value, "false");
	assert.equal(off.is_default, false);
	assert.equal(off.set, true);
});
