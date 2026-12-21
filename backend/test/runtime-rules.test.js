import assert from "node:assert/strict";
import { availableParallelism } from "node:os";
import { performance } from "node:perf_hooks";
import { it } from "node:test";
import { crowdsecEnabledNow } from "../lib/crowdsec/config.js";
import { createRuntimeConfig } from "../lib/runtime-config.js";
import { RUNTIME_RULES } from "../lib/runtime-rule-table.js";
import {
	appliesOf,
	buildEffectiveEnv,
	LOCK_REASONS,
	mergeRuntimeConfig,
	RUNTIME_GROUPS,
	SETTING_LOCK_REASONS,
	userSetEnvNames,
	userSetNames,
} from "../lib/runtime-rules.js";

const NOPE = /"nope"/u;
const STALE_PROFILE = /certificates\.profile: the stored value was checked against another ACME server/u;
const sorted = (list) => [...list].sort((a, b) => a.localeCompare(b));
const rule = (key) => RUNTIME_RULES.find((entry) => entry.key === key);
const noImages = { fileExists: () => false };
// envs.sh exported defaults, nothing set by the user
const BOOT_ENV = {
	NPMPRO_USER_ENV: "PATH HOME",
	ACME_SERVER: "https://acme-v02.api.letsencrypt.org/directory",
	ACME_KEY_TYPE: "ecdsa",
	ACME_KEY_SIZE: "secp384r1",
	ACME_PROFILE: "shortlived",
	ACME_MUST_STAPLE: "false",
	ACME_OCSP_STAPLING: "false",
	ACME_SERVER_TLS_VERIFY: "true",
	CUSTOM_OCSP_STAPLING: "false",
	CERTBOT_RUN_INTERVAL: "3",
	CERT_WARNING_DAYS: "14",
	DEFAULT_CERT_ID: "0",
	ECH_ROTATION_INTERVAL: "1",
	TRUST_CLOUDFLARE: "false",
	REDIRECT_HTTP_TO_HTTPS: "false",
	LOGROTATE: "false",
	LOGROTATIONS: "3",
	GOA: "false",
	DISABLE_NGINX_BEAUTIFIER: "false",
	DISABLE_GRAVATAR: "false",
	AUTH_REQUEST_ANUBIS_USE_CUSTOM_IMAGES: "false",
	NGINX_WORKER_PROCESSES: "4",
	NGINX_WORKER_CONNECTIONS: "512",
	NGINX_WORKER_SHUTDOWN_TIMEOUT: "1h",
	NGINX_CPU_AFFINITY: "off",
	NGINX_LOG_NOT_FOUND: "false",
	NGINX_FORCE_X25519MLKEM768: "false",
	NGINX_DISABLE_TLS12: "false",
	NGINX_TRUST_SECPR1: "true",
	NGINX_TRUST_RSA_PKCS1: "false",
	NGINX_LOAD_NJS_MODULE: "false",
	NGINX_LOAD_LDAP_MODULE: "false",
	NGINX_LOAD_NTLM_MODULE: "false",
	NGINX_LOAD_VHOST_TRAFFIC_STATUS_MODULE: "false",
};
const NOT_A_DNS_ADDRESS = /not a DNS server address/u;
const userEnv = (vars) => ({ ...BOOT_ENV, ...vars, NPMPRO_USER_ENV: `PATH ${Object.keys(vars).join(" ")}` });

it("has the seven groups, every rule in one of them, keys unique", () => {
	assert.deepEqual(RUNTIME_GROUPS, ["certificates", "network", "nginx", "forward-auth", "logs", "advanced", "ddns"]);
	for (const entry of RUNTIME_RULES) assert.ok(RUNTIME_GROUPS.includes(entry.group), entry.key);
	assert.equal(new Set(RUNTIME_RULES.map((entry) => entry.key)).size, RUNTIME_RULES.length);
	// one env var per rule, except GOACLA, which sets all GoAccess options
	const own = RUNTIME_RULES.filter((entry) => entry.env !== "GOACLA");
	assert.equal(new Set(own.map((entry) => entry.env)).size, own.length);
	assert.equal(new Set(RUNTIME_RULES.map((entry) => entry.fileName ?? entry.env)).size, RUNTIME_RULES.length);
	for (const entry of RUNTIME_RULES) {
		assert.ok(["next-certificate", "reload", "immediately", "restart"].includes(entry.applies), entry.key);
	}
	assert.equal(appliesOf("logs").log_rotations, "immediately");
	assert.equal(appliesOf("certificates").key_type, "next-certificate");
	assert.equal(appliesOf("network").trusted_ips, "reload");
	assert.equal(appliesOf("advanced").time_zone, "restart");
	assert.equal(appliesOf("logs").goaccess, "restart");
});

it("validates booleans", () => {
	for (const key of [
		"must_staple",
		"server_tls_verify",
		"ocsp_stapling",
		"trust_cloudflare",
		"redirect_http",
		"gravatar",
	]) {
		assert.equal(rule(key).validate(true), null);
		assert.equal(rule(key).validate(false), null);
		assert.notEqual(rule(key).validate("true"), null);
	}
});

it("validates the key type and the key size per key type", () => {
	assert.equal(rule("key_type").validate("ecdsa"), null);
	assert.equal(rule("key_type").validate("rsa"), null);
	assert.notEqual(rule("key_type").validate("ed25519"), null);
	const size = rule("key_size");
	for (const value of ["secp256r1", "secp384r1", "secp521r1"])
		assert.equal(size.validate(value, { key_type: "ecdsa" }), null);
	for (const value of ["2048", "3072", "4096"]) assert.equal(size.validate(value, { key_type: "rsa" }), null);
	assert.notEqual(size.validate("4096", { key_type: "ecdsa" }), null);
	assert.notEqual(size.validate("secp384r1", { key_type: "rsa" }), null);
	assert.notEqual(size.validate("1024", { key_type: "rsa" }), null);
});

it("validates the integer ranges", () => {
	const cases = {
		renewal_interval: [1, 499],
		warning_days: [1, 60],
		ech_rotation_interval: [1, 24],
		log_rotations: [1, 1000],
	};
	for (const [key, [min, max]] of Object.entries(cases)) {
		assert.equal(rule(key).validate(min), null);
		assert.equal(rule(key).validate(max), null);
		assert.notEqual(rule(key).validate(min - 1), null);
		assert.notEqual(rule(key).validate(max + 1), null);
		assert.notEqual(rule(key).validate(1.5), null);
	}
	assert.equal(rule("default_certificate_id").validate(0), null);
	assert.equal(rule("default_certificate_id").validate(12), null);
	assert.notEqual(rule("default_certificate_id").validate(-1), null);
});

it("validates the ACME profile name", () => {
	assert.equal(rule("profile").validate(""), null);
	assert.equal(rule("profile").validate("shortlived"), null);
	assert.notEqual(rule("profile").validate("short lived"), null);
	assert.equal(rule("profile").parseEnv("none"), "");
	assert.equal(rule("profile").toEnv(""), "none");
});

it("validates forward auth upstreams like envs.sh", () => {
	const upstream = rule("anubis_upstream");
	for (const value of ["", "http://a:1", "https://cu_x", "http://[fd00::1]:8080", "https://auth.example.com:443"]) {
		assert.equal(upstream.validate(value), null, value);
	}
	for (const value of ["http://a/path", "http://a", "ftp://a:1", "http://a:1/", "https://cu_x/y", "a:1"]) {
		assert.notEqual(upstream.validate(value), null, value);
	}
});

it("validates trusted IPs entry by entry", () => {
	const ips = rule("trusted_ips");
	assert.equal(ips.validate([]), null);
	assert.equal(ips.validate(["192.168.1.1", "10.0.0.0/8", "fd00::1", "2001:db8::/32", "::1/128"]), null);
	assert.match(ips.validate(["10.0.0.0/8", "nope"]), NOPE);
	assert.notEqual(ips.validate(["10.0.0.0/33"]), null);
	assert.notEqual(ips.validate(["fd00::/129"]), null);
	assert.notEqual(ips.validate(["300.1.1.1"]), null);
	assert.notEqual(ips.validate(["10.0.0.0/8/1"]), null);
	assert.notEqual(ips.validate("10.0.0.0/8"), null);
	assert.deepEqual(ips.parseEnv(" 10.0.0.0/8  fd00::1 "), ["10.0.0.0/8", "fd00::1"]);
});

it("uses the defaults without stored values and with the envs.sh boot defaults", () => {
	const { values, locked } = mergeRuntimeConfig("certificates", {}, BOOT_ENV);
	assert.deepEqual(locked, []);
	assert.deepEqual(values, {
		key_type: "ecdsa",
		key_size: "secp384r1",
		profile: "shortlived",
		must_staple: false,
		server_tls_verify: true,
		renewal_interval: 3,
		warning_days: 14,
		ocsp_stapling: false,
		custom_ocsp_stapling: false,
		default_certificate_id: 0,
		ech_rotation_interval: 1,
	});
	assert.deepEqual(mergeRuntimeConfig("network", {}, BOOT_ENV).values, {
		trusted_ips: [],
		trust_cloudflare: false,
		redirect_http: false,
	});
	assert.deepEqual(mergeRuntimeConfig("logs", {}, BOOT_ENV).values, {
		write_log_files: false,
		log_format: "classic",
		tls_handshake_log: false,
		log_rotations: 3,
		goaccess: false,
		goaccess_keep_days: 30,
		goaccess_anonymize: "1",
		goaccess_drop_query_strings: true,
		goaccess_real_os: true,
		goaccess_resolve_hosts: true,
	});
	assert.deepEqual(mergeRuntimeConfig("advanced", {}, BOOT_ENV).values, {
		config_beautifier: true,
		gravatar: true,
		time_zone: "UTC",
	});
	assert.equal(mergeRuntimeConfig("forward-auth", {}, BOOT_ENV, noImages).values.anubis_custom_images, false);
	assert.equal(mergeRuntimeConfig("forward-auth", {}, BOOT_ENV, noImages).values.anubis_upstream, "");
});

it("uses the stored values when nothing is set by the user", () => {
	const { values, locked } = mergeRuntimeConfig("certificates", { key_type: "rsa", key_size: "2048" }, BOOT_ENV);
	assert.deepEqual(locked, []);
	assert.equal(values.key_type, "rsa");
	assert.equal(values.key_size, "2048");
});

it("lets env win and lock the field", () => {
	const env = userEnv({ ACME_KEY_TYPE: "rsa", ACME_KEY_SIZE: "4096", LOGROTATIONS: "7" });
	const certs = mergeRuntimeConfig("certificates", { key_type: "ecdsa", key_size: "secp256r1" }, env);
	assert.equal(certs.values.key_type, "rsa");
	assert.equal(certs.values.key_size, "4096");
	assert.deepEqual(sorted(certs.locked), ["key_size", "key_type"]);
	const logs = mergeRuntimeConfig("logs", { log_rotations: 20 }, env);
	assert.equal(logs.values.log_rotations, 7);
	assert.deepEqual(logs.locked, ["log_rotations"]);
});

it("takes the warning days from CERT_WARNING_DAYS and locks the field", () => {
	const certs = mergeRuntimeConfig("certificates", { warning_days: 30 }, userEnv({ CERT_WARNING_DAYS: "21" }));
	assert.equal(certs.values.warning_days, 21);
	assert.deepEqual(certs.locked, ["warning_days"]);
	assert.deepEqual(certs.locked_by, { warning_days: "CERT_WARNING_DAYS" });
	assert.equal(mergeRuntimeConfig("certificates", { warning_days: 30 }, BOOT_ENV).values.warning_days, 30);
	assert.equal(rule("warning_days").default, 14);
	assert.equal(rule("warning_days").applies, "immediately");
	assert.equal(rule("warning_days").parseEnv("45"), 45);
});

it("keeps a set env value that envs.sh accepts even outside the UI range", () => {
	const logs = mergeRuntimeConfig("logs", { log_rotations: 20 }, userEnv({ LOGROTATIONS: "0" }));
	assert.equal(logs.values.log_rotations, 0);
	assert.deepEqual(logs.locked, ["log_rotations"]);
});

it("treats the key size default by key type, and a stored size invalid for an env key type as the default", () => {
	const env = userEnv({ ACME_KEY_TYPE: "rsa" });
	const { values, locked, invalid } = mergeRuntimeConfig("certificates", { key_size: "secp256r1" }, env);
	assert.equal(values.key_size, "4096");
	assert.deepEqual(locked, ["key_type"]);
	assert.deepEqual(invalid, [{ key: "key_size", source: "stored" }]);
	assert.equal(mergeRuntimeConfig("certificates", { key_size: "2048" }, env).values.key_size, "2048");
});

it("derives and locks the key type when only the key size is set", () => {
	const { values, locked } = mergeRuntimeConfig(
		"certificates",
		{ key_type: "rsa" },
		userEnv({ ACME_KEY_SIZE: "secp521r1" }),
	);
	assert.equal(values.key_type, "ecdsa");
	assert.equal(values.key_size, "secp521r1");
	assert.deepEqual(sorted(locked), ["key_size", "key_type"]);
});

it("ignores empty env values", () => {
	const env = { ...userEnv({ TRUST_IP: "" }), AUTH_REQUEST_ANUBIS_UPSTREAM: "" };
	env.NPMPRO_USER_ENV += " AUTH_REQUEST_ANUBIS_UPSTREAM";
	const network = mergeRuntimeConfig("network", { trusted_ips: ["10.0.0.0/8"] }, env);
	assert.deepEqual(network.values.trusted_ips, ["10.0.0.0/8"]);
	assert.deepEqual(network.locked, []);
	const auth = mergeRuntimeConfig("forward-auth", { anubis_upstream: "http://a:1" }, env, noImages);
	assert.equal(auth.values.anubis_upstream, "http://a:1");
	assert.deepEqual(auth.locked, []);
});

it("counts every non-empty runtime env var as set without the envs.sh list", () => {
	assert.deepEqual([...userSetEnvNames({ ACME_KEY_TYPE: "rsa", TRUST_IP: "" })], ["ACME_KEY_TYPE"]);
	assert.deepEqual([...userSetEnvNames(BOOT_ENV)], []);
	assert.deepEqual(mergeRuntimeConfig("logs", { log_rotations: 9 }, { LOGROTATIONS: "3" }).locked, ["log_rotations"]);
});

it("falls back to the default for an invalid stored value", () => {
	const { values, invalid } = mergeRuntimeConfig(
		"certificates",
		{ renewal_interval: 900, key_type: "dsa", profile: "a b" },
		BOOT_ENV,
	);
	assert.equal(values.renewal_interval, 3);
	assert.equal(values.key_type, "ecdsa");
	assert.equal(values.profile, "shortlived");
	assert.deepEqual(
		invalid.map((entry) => entry.key),
		["key_type", "profile", "renewal_interval"],
	);
	assert.deepEqual(mergeRuntimeConfig("network", { trusted_ips: ["bad"] }, BOOT_ENV).values.trusted_ips, []);
});

it("ignores null stored values", () => {
	assert.equal(mergeRuntimeConfig("logs", { log_rotations: null }, BOOT_ENV).values.log_rotations, 3);
});

it("computes the ACME server defaults like envs.sh", () => {
	const google = { ...BOOT_ENV, ACME_SERVER: "https://dv.acme-v02.api.pki.goog/directory" };
	const zerossl = { ...BOOT_ENV, ACME_SERVER: "https://acme.zerossl.com/v2/DV90" };
	const other = { ...BOOT_ENV, ACME_SERVER: "https://ca.example.com/acme/directory" };
	for (const env of [google, zerossl]) {
		const { values } = mergeRuntimeConfig("certificates", {}, env);
		assert.equal(values.must_staple, true);
		assert.equal(values.ocsp_stapling, true);
		assert.equal(values.profile, "");
	}
	const otherValues = mergeRuntimeConfig("certificates", {}, other).values;
	assert.equal(otherValues.must_staple, false);
	assert.equal(otherValues.ocsp_stapling, false);
	assert.equal(otherValues.profile, "");
	assert.equal(mergeRuntimeConfig("certificates", {}, { NPMPRO_USER_ENV: "" }).values.profile, "shortlived");
});

it("forces OCSP stapling on with must-staple and locks it when must-staple is set by env", () => {
	const stored = mergeRuntimeConfig("certificates", { must_staple: true, ocsp_stapling: false }, BOOT_ENV);
	assert.equal(stored.values.ocsp_stapling, true);
	assert.deepEqual(stored.locked, []);
	const env = mergeRuntimeConfig("certificates", { ocsp_stapling: false }, userEnv({ ACME_MUST_STAPLE: "true" }));
	assert.equal(env.values.ocsp_stapling, true);
	assert.deepEqual(sorted(env.locked), ["must_staple", "ocsp_stapling"]);
});

it("locks write_log_files on while CrowdSec is enabled, by the env var or by the stored setting", () => {
	const on = () => true;
	const stored = mergeRuntimeConfig("logs", { write_log_files: false }, BOOT_ENV, { crowdsecEnabled: on });
	assert.equal(stored.values.write_log_files, true);
	assert.deepEqual(stored.locked_by, { write_log_files: "CROWDSEC_ENABLED" });
	assert.deepEqual(stored.locked_reason, { write_log_files: "crowdsec-setting" });

	const env = mergeRuntimeConfig("logs", { write_log_files: false }, { ...BOOT_ENV, CROWDSEC_ENABLED: "true" });
	assert.deepEqual(env.locked_reason, { write_log_files: "crowdsec" });

	// LOGROTATE=false from the user is overridden like GOA does
	const both = mergeRuntimeConfig("logs", {}, userEnv({ LOGROTATE: "false" }), { crowdsecEnabled: on });
	assert.equal(both.values.write_log_files, true);
	assert.equal(both.locked_reason.write_log_files, "crowdsec-setting");
});

it("leaves write_log_files as stored when CrowdSec is off, also with ENABLED=true on disk and CROWDSEC_ENABLED=false", () => {
	const off = mergeRuntimeConfig("logs", { write_log_files: false }, BOOT_ENV, { crowdsecEnabled: () => false });
	assert.equal(off.values.write_log_files, false);
	assert.deepEqual(off.locked, []);
	const envOff = mergeRuntimeConfig(
		"logs",
		{ write_log_files: false },
		{ ...BOOT_ENV, CROWDSEC_ENABLED: "false" },
		{
			crowdsecEnabled: () =>
				crowdsecEnabledNow({ CROWDSEC_ENABLED: "false" }, { readText: () => "ENABLED=true" }),
		},
	);
	assert.equal(envOff.values.write_log_files, false);
});

it("gives GOA the reason when GOA and CrowdSec both keep the log files on", () => {
	const both = mergeRuntimeConfig("logs", {}, userEnv({ GOA: "true" }), { crowdsecEnabled: () => true });
	assert.equal(both.locked_by.write_log_files, "GOA");
	assert.equal(both.locked_reason.write_log_files, "goaccess");
});

it("locks write_log_files on when GOA is on", () => {
	const { values, locked } = mergeRuntimeConfig("logs", { write_log_files: false }, { ...BOOT_ENV, GOA: "true" });
	assert.equal(values.write_log_files, true);
	assert.deepEqual(locked, ["write_log_files"]);
	const both = mergeRuntimeConfig("logs", {}, { ...userEnv({ LOGROTATE: "false" }), GOA: "true" });
	assert.equal(both.values.write_log_files, true);
	assert.deepEqual(both.locked, ["write_log_files"]);
});

it("parses inverted env vars", () => {
	const { values, locked } = mergeRuntimeConfig(
		"advanced",
		{ config_beautifier: true, gravatar: false },
		userEnv({ DISABLE_NGINX_BEAUTIFIER: "true", DISABLE_GRAVATAR: "false" }),
	);
	assert.deepEqual(values, { config_beautifier: false, gravatar: true, time_zone: "UTC" });
	assert.deepEqual(locked, ["config_beautifier", "gravatar"]);
});

it("defaults the Anubis custom images to whether all three files exist", () => {
	const seen = [];
	const all = mergeRuntimeConfig("forward-auth", {}, BOOT_ENV, {
		fileExists: (path) => {
			seen.push(path);
			return true;
		},
	});
	assert.equal(all.values.anubis_custom_images, true);
	assert.deepEqual(seen, [
		"/data/public/anubis/happy.webp",
		"/data/public/anubis/reject.webp",
		"/data/public/anubis/pensive.webp",
	]);
	const some = mergeRuntimeConfig("forward-auth", {}, BOOT_ENV, { fileExists: (path) => path.includes("happy") });
	assert.equal(some.values.anubis_custom_images, false);
});

it("builds the effective env: stored values only for env vars the user did not set", () => {
	const env = userEnv({ ACME_KEY_TYPE: "rsa", TRUST_IP: "10.0.0.1" });
	const configs = {
		certificates: mergeRuntimeConfig("certificates", { key_type: "ecdsa", ocsp_stapling: true, profile: "" }, env),
		network: mergeRuntimeConfig("network", { trusted_ips: ["192.168.0.0/16"], trust_cloudflare: true }, env),
		advanced: mergeRuntimeConfig("advanced", { config_beautifier: false, gravatar: false }, env),
		"forward-auth": mergeRuntimeConfig("forward-auth", { tinyauth_upstream: "http://t:3000" }, env, noImages),
	};
	const out = buildEffectiveEnv({ ...env, AUTH_REQUEST_ANUBIS_UPSTREAM: "stale" }, configs);
	// set by the user: never overridden
	assert.equal(out.ACME_KEY_TYPE, "rsa");
	assert.equal(out.TRUST_IP, "10.0.0.1");
	// not set by the user: the stored value in env form
	assert.equal(out.ACME_OCSP_STAPLING, "true");
	assert.equal(out.ACME_PROFILE, "none");
	assert.equal(out.TRUST_CLOUDFLARE, "true");
	assert.equal(out.DISABLE_NGINX_BEAUTIFIER, "true");
	assert.equal(out.DISABLE_GRAVATAR, "true");
	assert.equal(out.AUTH_REQUEST_TINYAUTH_UPSTREAM, "http://t:3000");
	assert.equal("AUTH_REQUEST_ANUBIS_UPSTREAM" in out, false);
	assert.equal(out.ACME_KEY_SIZE, "4096");
	// groups that are not loaded keep the env, other vars are copied
	assert.equal(out.LOGROTATIONS, "3");
	assert.equal(out.ACME_SERVER, BOOT_ENV.ACME_SERVER);
	assert.notEqual(out, env);
	assert.equal(env.ACME_OCSP_STAPLING, "false");
});

it("keeps today's behaviour with env set and other values stored (review focus 1)", async () => {
	const env = userEnv({ ACME_KEY_TYPE: "rsa", ACME_KEY_SIZE: "2048", DISABLE_GRAVATAR: "true" });
	const stored = {
		certificates: { key_type: "ecdsa", key_size: "secp256r1" },
		advanced: { gravatar: true },
	};
	const config = createRuntimeConfig({ readStored: async (group) => stored[group] ?? {}, env, opts: noImages });
	await config.loadRuntimeConfig();
	const out = config.effectiveEnv();
	assert.equal(out.ACME_KEY_TYPE, "rsa");
	assert.equal(out.ACME_KEY_SIZE, "2048");
	assert.equal(out.DISABLE_GRAVATAR, "true");
	const certs = await config.getRuntimeConfig("certificates");
	assert.deepEqual(sorted(certs.locked), ["key_size", "key_type"]);
	assert.equal(certs.values.key_type, "rsa");
});

it("caches per group, invalidates, logs an invalid stored value once and takes overrides", async () => {
	let reads = 0;
	let stored = { log_rotations: 5000 };
	const warnings = [];
	const config = createRuntimeConfig({
		readStored: () => {
			reads += 1;
			return Promise.resolve(stored);
		},
		env: BOOT_ENV,
		log: { warn: (message) => warnings.push(message) },
		opts: noImages,
	});
	assert.equal(config.effectiveEnv().LOGROTATIONS, "3");
	assert.equal((await config.getRuntimeConfig("logs")).values.log_rotations, 3);
	await config.getRuntimeConfig("logs");
	assert.equal(reads, 1);
	config.invalidate("logs");
	await config.getRuntimeConfig("logs");
	assert.equal(reads, 2);
	assert.equal(warnings.length, 1);
	stored = { log_rotations: 12 };
	config.invalidate("logs");
	await config.getRuntimeConfig("logs");
	assert.equal(config.effectiveEnv().LOGROTATIONS, "12");
	assert.equal(config.effectiveEnv({ logs: { write_log_files: true, log_rotations: 40 } }).LOGROTATIONS, "40");
	assert.equal(config.effectiveEnv().LOGROTATIONS, "12");
	const cached = await config.getRuntimeConfig("logs");
	cached.values.log_rotations = 99;
	assert.equal((await config.getRuntimeConfig("logs")).values.log_rotations, 12);
});

it("never overrides an env var the user set, whatever the configs hold", () => {
	const env = userEnv({ ACME_KEY_TYPE: "rsa", TRUST_IP: " 10.0.0.1   10.0.0.2", LOGROTATIONS: "007" });
	const out = buildEffectiveEnv(env, {
		certificates: { values: { ...mergeRuntimeConfig("certificates", {}, BOOT_ENV).values, key_type: "ecdsa" } },
		network: { values: { trusted_ips: [], trust_cloudflare: false } },
		logs: { values: { write_log_files: false, log_rotations: 3 } },
	});
	assert.equal(out.ACME_KEY_TYPE, "rsa");
	assert.equal(out.TRUST_IP, " 10.0.0.1   10.0.0.2");
	assert.equal(out.LOGROTATIONS, "007");
	assert.equal(out.ACME_KEY_SIZE, "secp384r1");
});

it("locks must-staple off when OCSP stapling is switched off by env", () => {
	const env = userEnv({ ACME_OCSP_STAPLING: "false" });
	const merged = mergeRuntimeConfig("certificates", { must_staple: true }, env);
	assert.equal(merged.values.must_staple, false);
	assert.equal(merged.values.ocsp_stapling, false);
	assert.deepEqual(sorted(merged.locked), ["must_staple", "ocsp_stapling"]);
	const out = buildEffectiveEnv(env, { certificates: merged });
	assert.equal(out.ACME_MUST_STAPLE, String(merged.values.must_staple));
	assert.equal(out.ACME_OCSP_STAPLING, String(merged.values.ocsp_stapling));
	// OCSP stapling on by env leaves must-staple editable
	const on = mergeRuntimeConfig("certificates", { must_staple: true }, userEnv({ ACME_OCSP_STAPLING: "true" }));
	assert.equal(on.values.must_staple, true);
	assert.deepEqual(on.locked, ["ocsp_stapling"]);
});

it("does not count a whitespace-only env value as set", () => {
	const env = { ...userEnv({ TRUST_IP: "   " }) };
	assert.equal(userSetEnvNames(env).has("TRUST_IP"), false);
	const network = mergeRuntimeConfig("network", { trusted_ips: ["10.0.0.0/8"] }, env);
	assert.deepEqual(network.values.trusted_ips, ["10.0.0.0/8"]);
	assert.deepEqual(network.locked, []);
	assert.equal(buildEffectiveEnv(env, { network }).TRUST_IP, "10.0.0.0/8");
});

it("returns the set names of any list with userSetNames", () => {
	const env = { NPMPRO_USER_ENV: "A B", A: "1", B: "", C: "3" };
	assert.deepEqual([...userSetNames(env, ["A", "B", "C"])], ["A"]);
	assert.deepEqual([...userSetNames({ A: "1", C: " " }, ["A", "C"])], ["A"]);
});

it("does not cache a read that a save overtook", async () => {
	let stored = { log_rotations: 4 };
	let release;
	let slow = true;
	const config = createRuntimeConfig({
		readStored: () => {
			const snapshot = stored;
			if (!slow) return Promise.resolve(snapshot);
			return new Promise((resolve) => {
				release = () => resolve(snapshot);
			});
		},
		env: BOOT_ENV,
		opts: noImages,
	});
	const pending = config.getRuntimeConfig("logs");
	// the save: new row, then the cache refresh
	stored = { log_rotations: 8 };
	config.invalidate("logs");
	slow = false;
	release();
	assert.equal((await pending).values.log_rotations, 4);
	assert.equal((await config.getRuntimeConfig("logs")).values.log_rotations, 8);
	assert.equal(config.effectiveEnv().LOGROTATIONS, "8");
});

it("ignores a stored profile checked against another ACME server (Let's Encrypt to ZeroSSL)", () => {
	const le = "https://acme-v02.api.letsencrypt.org/directory";
	const zerossl = "https://acme.zerossl.com/v2/DV90";
	const stored = { profile: "classic", profile_server: le };
	const onLe = mergeRuntimeConfig("certificates", stored, BOOT_ENV, noImages);
	assert.equal(onLe.values.profile, "classic");
	assert.deepEqual(onLe.invalid, []);
	assert.equal("profile_server" in onLe.values, false);

	const onZerossl = mergeRuntimeConfig("certificates", stored, { ...BOOT_ENV, ACME_SERVER: zerossl }, noImages);
	assert.equal(onZerossl.values.profile, "");
	assert.deepEqual(onZerossl.invalid, [{ key: "profile", source: "server" }]);

	const unchecked = mergeRuntimeConfig("certificates", { profile: "classic" }, BOOT_ENV, noImages);
	assert.equal(unchecked.values.profile, "shortlived");
	const none = mergeRuntimeConfig("certificates", { profile: "" }, { ...BOOT_ENV, ACME_SERVER: zerossl }, noImages);
	assert.equal(none.values.profile, "");
	assert.deepEqual(none.invalid, []);
});

it("logs a stale stored profile once through the accessor", async () => {
	const warnings = [];
	const config = createRuntimeConfig({
		env: { ...BOOT_ENV, ACME_SERVER: "https://acme.zerossl.com/v2/DV90" },
		readStored: () =>
			Promise.resolve({ profile: "classic", profile_server: "https://acme-v02.api.letsencrypt.org/directory" }),
		log: { warn: (line) => warnings.push(line) },
		opts: noImages,
	});
	await config.getRuntimeConfig("certificates");
	config.invalidate();
	await config.getRuntimeConfig("certificates");
	assert.equal(warnings.length, 1);
	assert.match(warnings[0], STALE_PROFILE);
});

it("names the env var that locks each key in locked_by, also for the cross-locks", () => {
	const own = mergeRuntimeConfig("forward-auth", {}, userEnv({ AUTH_REQUEST_ANUBIS_UPSTREAM: "http://a:1" }));
	assert.deepEqual(own.locked_by, { anubis_upstream: "AUTH_REQUEST_ANUBIS_UPSTREAM" });
	assert.deepEqual(mergeRuntimeConfig("network", {}, BOOT_ENV).locked_by, {});

	const size = mergeRuntimeConfig("certificates", {}, userEnv({ ACME_KEY_SIZE: "4096" }));
	assert.deepEqual(size.locked_by, { key_size: "ACME_KEY_SIZE", key_type: "ACME_KEY_SIZE" });
	const both = mergeRuntimeConfig("certificates", {}, userEnv({ ACME_KEY_TYPE: "rsa", ACME_KEY_SIZE: "4096" }));
	assert.deepEqual(both.locked_by, { key_type: "ACME_KEY_TYPE", key_size: "ACME_KEY_SIZE" });

	const ocspOff = mergeRuntimeConfig("certificates", {}, userEnv({ ACME_OCSP_STAPLING: "false" }));
	assert.deepEqual(ocspOff.locked_by, { ocsp_stapling: "ACME_OCSP_STAPLING", must_staple: "ACME_OCSP_STAPLING" });
	const staple = mergeRuntimeConfig("certificates", {}, userEnv({ ACME_MUST_STAPLE: "true" }));
	assert.deepEqual(staple.locked_by, { must_staple: "ACME_MUST_STAPLE", ocsp_stapling: "ACME_MUST_STAPLE" });

	const goa = mergeRuntimeConfig("logs", {}, { ...BOOT_ENV, GOA: "true" });
	assert.deepEqual(goa.locked_by, { write_log_files: "GOA" });
	const goaAndLogrotate = mergeRuntimeConfig("logs", {}, { ...userEnv({ LOGROTATE: "true" }), GOA: "true" });
	assert.deepEqual(goaAndLogrotate.locked_by, { write_log_files: "GOA" });
	assert.deepEqual(goaAndLogrotate.locked, ["write_log_files"]);
	const logrotate = mergeRuntimeConfig("logs", {}, userEnv({ LOGROTATE: "true" }));
	assert.deepEqual(logrotate.locked_by, { write_log_files: "LOGROTATE" });

	// every locked key is named, and only those
	for (const merged of [own, size, both, ocspOff, staple, goa, logrotate]) {
		assert.deepEqual(sorted(Object.keys(merged.locked_by)), sorted(merged.locked));
	}
});

it("keeps locked_by and locked_reason in the cache and after prime", async () => {
	{
		const env = userEnv({ ACME_KEY_SIZE: "4096" });
		const config = createRuntimeConfig({ readStored: async () => ({}), env, log: { warn: () => {} } });
		const first = await config.getRuntimeConfig("certificates");
		assert.equal(first.locked_by.key_type, "ACME_KEY_SIZE");
		assert.equal((await config.getRuntimeConfig("certificates")).locked_by.key_type, "ACME_KEY_SIZE");
		config.prime("certificates", first);
		assert.deepEqual((await config.getRuntimeConfig("certificates")).locked_by, first.locked_by);
		config.prime("logs", { values: {}, locked: [] });
		assert.deepEqual((await config.getRuntimeConfig("logs")).locked_by, {});
	}
	{
		const env = userEnv({ ACME_KEY_SIZE: "4096" });
		const config = createRuntimeConfig({ readStored: async () => ({}), env, log: { warn: () => {} } });
		const first = await config.getRuntimeConfig("certificates");
		assert.deepEqual(first.locked_reason, { key_type: "key-size" });
		assert.equal("invalid" in first, false);
		config.prime("certificates", first);
		assert.deepEqual((await config.getRuntimeConfig("certificates")).locked_reason, { key_type: "key-size" });
		config.prime("logs", { values: {}, locked: [] });
		assert.deepEqual((await config.getRuntimeConfig("logs")).locked_reason, {});
	}
});

it("marks the indirect locks with their reason in locked_reason, direct locks are not in it", () => {
	const reasonOf = (group, env) => mergeRuntimeConfig(group, {}, env).locked_reason;
	assert.deepEqual(reasonOf("forward-auth", userEnv({ AUTH_REQUEST_ANUBIS_UPSTREAM: "http://a:1" })), {});
	assert.deepEqual(reasonOf("certificates", userEnv({ ACME_KEY_SIZE: "4096" })), { key_type: "key-size" });
	assert.deepEqual(reasonOf("certificates", userEnv({ ACME_KEY_TYPE: "rsa", ACME_KEY_SIZE: "4096" })), {});
	assert.deepEqual(reasonOf("certificates", userEnv({ ACME_OCSP_STAPLING: "false" })), {
		must_staple: "ocsp-stapling-off",
	});
	assert.deepEqual(reasonOf("certificates", userEnv({ ACME_MUST_STAPLE: "true" })), {
		ocsp_stapling: "must-staple",
	});
	// GOA from the user: an env lock; GOA from the GoAccess report setting (startup settings file): a setting lock
	assert.deepEqual(reasonOf("logs", userEnv({ GOA: "true" })), { write_log_files: "goaccess" });
	assert.deepEqual(reasonOf("logs", { ...BOOT_ENV, GOA: "true" }), { write_log_files: "goaccess-setting" });
	assert.deepEqual(reasonOf("logs", { ...userEnv({ LOGROTATE: "true" }), GOA: "true" }), {
		write_log_files: "goaccess-setting",
	});
	assert.deepEqual(reasonOf("logs", userEnv({ LOGROTATE: "true", GOA: "true" })), { write_log_files: "goaccess" });
	assert.deepEqual(reasonOf("logs", userEnv({ LOGROTATE: "true" })), {});
	for (const reason of ["key-size", "ocsp-stapling-off", "must-staple", "goaccess"]) {
		assert.ok(LOCK_REASONS.includes(reason));
	}
});

const NGINX_DEFAULTS_CPU = String(Math.min(availableParallelism(), 4));

it("the nginx group has today's defaults and takes valid stored values", () => {
	const { values, locked } = mergeRuntimeConfig("nginx", {}, BOOT_ENV);
	assert.equal(values.worker_processes, NGINX_DEFAULTS_CPU);
	assert.equal(values.worker_connections, 512);
	assert.equal(values.worker_shutdown_timeout, "1h");
	assert.equal(values.tls12, true);
	assert.equal(values.secp_curves, true);
	assert.equal(values.module_vts, false);
	assert.deepEqual(locked, []);
	const stored = mergeRuntimeConfig(
		"nginx",
		{ worker_processes: "auto", worker_shutdown_timeout: "90s", module_njs: true },
		BOOT_ENV,
	).values;
	assert.equal(stored.worker_processes, "auto");
	assert.equal(stored.worker_shutdown_timeout, "90s");
	assert.equal(stored.module_njs, true);
	for (const entry of RUNTIME_RULES.filter((one) => one.group === "nginx")) assert.equal(entry.applies, "reload");
});

it("refuses invalid nginx values and falls back to the default for a stored one", () => {
	assert.notEqual(rule("worker_processes").validate(String(availableParallelism() + 1)), null);
	assert.notEqual(rule("worker_connections").validate(63), null);
	assert.notEqual(rule("worker_shutdown_timeout").validate("1 h"), null);
	assert.notEqual(rule("worker_shutdown_timeout").validate("1h;"), null);
	for (const ok of ["1h30m", "90", "0", "1d12h", "500ms"])
		assert.equal(rule("worker_shutdown_timeout").validate(ok), null);
	for (const bad of ["1s1h", "5m5m", "1h30m15", "30s10", "1 h", "1h;"]) {
		assert.notEqual(rule("worker_shutdown_timeout").validate(bad), null, bad);
		assert.equal(rule("worker_shutdown_timeout").parseEnv(bad), undefined, bad);
	}
	assert.equal(rule("worker_shutdown_timeout").parseEnv("1h30m"), "1h30m");
	const { values, invalid } = mergeRuntimeConfig("nginx", { worker_processes: "999" }, BOOT_ENV);
	assert.equal(values.worker_processes, NGINX_DEFAULTS_CPU);
	assert.deepEqual(invalid, [{ key: "worker_processes", source: "stored" }]);
});

it("the resolver rules default to today's line and parse their envs", () => {
	const { values } = mergeRuntimeConfig("nginx", {}, BOOT_ENV);
	assert.deepEqual(values.resolver_addresses, []);
	assert.equal(values.resolver_hosts, true);
	assert.equal(values.resolver_ipv6, true);
	assert.equal(values.resolver_valid, "");
	const env = userEnv({
		NGINX_RESOLVER: "1.1.1.1  [::1]:53",
		NGINX_RESOLVER_HOSTS: "false",
		NGINX_RESOLVER_IPV6: "false",
		NGINX_RESOLVER_VALID: "30s",
	});
	const set = mergeRuntimeConfig("nginx", {}, env);
	assert.deepEqual(set.values.resolver_addresses, ["1.1.1.1", "[::1]:53"]);
	assert.equal(set.values.resolver_hosts, false);
	assert.equal(set.values.resolver_ipv6, false);
	assert.equal(set.values.resolver_valid, "30s");
	for (const key of ["resolver_addresses", "resolver_hosts", "resolver_ipv6", "resolver_valid"]) {
		assert.ok(set.locked.includes(key), key);
		assert.equal(rule(key).applies, "reload");
	}
	assert.equal(rule("resolver_addresses").toEnv([]), undefined);
	assert.equal(rule("resolver_addresses").toEnv(["1.1.1.1", "[::1]"]), "1.1.1.1 [::1]");
	assert.equal(rule("resolver_valid").toEnv(""), undefined);
	assert.equal(rule("resolver_valid").toEnv("5m"), "5m");
});

it("ignores a bad resolver env value and uses the rule's fallback", () => {
	const env = userEnv({ NGINX_RESOLVER: "1.1.1.1 dns.example", NGINX_RESOLVER_VALID: "0" });
	const { values, invalid, locked } = mergeRuntimeConfig("nginx", {}, env);
	assert.deepEqual(values.resolver_addresses, []);
	assert.equal(values.resolver_valid, "");
	assert.deepEqual(invalid, [
		{ key: "resolver_addresses", source: "env" },
		{ key: "resolver_valid", source: "env" },
	]);
	assert.equal(locked.includes("resolver_addresses"), false);
	assert.deepEqual(rule("resolver_addresses").parseEnv("1.1.1.1 1.1.1.1"), undefined);
});

it("validates resolver_addresses and resolver_valid, and a stored invalid list falls back to the default", () => {
	assert.equal(rule("resolver_addresses").validate(["1.1.1.1", "[2606:4700::1111]:53"]), null);
	assert.match(rule("resolver_addresses").validate(["dns.example"]), NOT_A_DNS_ADDRESS);
	assert.notEqual(rule("resolver_addresses").validate(Array.from({ length: 9 }, (_, i) => `10.0.0.${i}`)), null);
	for (const ok of ["", "30s", "5m", "1h30m", "90"]) assert.equal(rule("resolver_valid").validate(ok), null, ok);
	for (const bad of ["0", "1x", "1h;", "5m 1s"]) assert.notEqual(rule("resolver_valid").validate(bad), null, bad);
	const stored = mergeRuntimeConfig("nginx", { resolver_addresses: ["dns.example"], resolver_valid: "0" }, BOOT_ENV);
	assert.deepEqual(stored.values.resolver_addresses, []);
	assert.deepEqual(stored.invalid, [
		{ key: "resolver_addresses", source: "stored" },
		{ key: "resolver_valid", source: "stored" },
	]);
	const kept = mergeRuntimeConfig("nginx", { resolver_addresses: ["1.1.1.1"], resolver_valid: "30s" }, BOOT_ENV);
	assert.deepEqual(kept.values.resolver_addresses, ["1.1.1.1"]);
	assert.equal(kept.values.resolver_valid, "30s");
});

it("cpu_affinity is off by default, takes an env value and keeps a stored list the container no longer allows", () => {
	assert.equal(mergeRuntimeConfig("nginx", {}, BOOT_ENV).values.cpu_affinity, "off");
	for (const value of ["auto", "16-19", "16,18,20"]) {
		const {
			values,
			locked,
			locked_by: lockedBy,
		} = mergeRuntimeConfig("nginx", {}, userEnv({ NGINX_CPU_AFFINITY: value }));
		assert.equal(values.cpu_affinity, value);
		assert.deepEqual(locked, ["cpu_affinity"]);
		assert.equal(lockedBy.cpu_affinity, "NGINX_CPU_AFFINITY");
	}
	const bad = mergeRuntimeConfig("nginx", { cpu_affinity: "off" }, userEnv({ NGINX_CPU_AFFINITY: "3-1" }));
	assert.equal(bad.values.cpu_affinity, "off");
	assert.deepEqual(bad.invalid, [{ key: "cpu_affinity", source: "env" }]);
	// the syntax only: a list outside the container's CPUs stays stored
	assert.equal(mergeRuntimeConfig("nginx", { cpu_affinity: "0-3" }, BOOT_ENV).values.cpu_affinity, "0-3");
	assert.notEqual(rule("cpu_affinity").validate("1 ,2"), null);
	assert.equal(rule("cpu_affinity").validate("auto"), null);
	assert.equal(rule("cpu_affinity").parseEnv(" 16-19 "), "16-19");
	assert.equal(rule("cpu_affinity").parseEnv("0-1024"), undefined);
});

it("log_format is classic by default, a stored json is kept, the env locks it and an invalid env falls back", () => {
	assert.equal(mergeRuntimeConfig("logs", {}, BOOT_ENV).values.log_format, "classic");
	const stored = mergeRuntimeConfig("logs", { log_format: "json" }, BOOT_ENV);
	assert.equal(stored.values.log_format, "json");
	assert.deepEqual(stored.locked, []);
	assert.deepEqual(stored.invalid, []);
	const {
		values,
		locked,
		locked_by: lockedBy,
	} = mergeRuntimeConfig("logs", { log_format: "classic" }, userEnv({ NGINX_LOG_FORMAT: "json" }));
	assert.equal(values.log_format, "json");
	assert.deepEqual(locked, ["log_format"]);
	assert.equal(lockedBy.log_format, "NGINX_LOG_FORMAT");
	const bad = mergeRuntimeConfig("logs", { log_format: "json" }, userEnv({ NGINX_LOG_FORMAT: "xml" }));
	assert.equal(bad.values.log_format, "json");
	assert.deepEqual(bad.invalid, [{ key: "log_format", source: "env" }]);
	assert.deepEqual(mergeRuntimeConfig("logs", { log_format: "xml" }, BOOT_ENV).invalid, [
		{ key: "log_format", source: "stored" },
	]);
	// a save that keeps the stored value passes
	assert.equal(rule("log_format").validate("json"), null);
	assert.equal(rule("log_format").validate("classic"), null);
	assert.equal(rule("log_format").validate("xml"), "must be classic or json");
	assert.equal(rule("log_format").parseEnv(" json "), "json");
	assert.equal(rule("log_format").parseEnv("JSON"), undefined);
});

it("tls_handshake_log is off by default, a stored true is kept, the env locks it and an invalid env falls back", () => {
	assert.equal(mergeRuntimeConfig("logs", {}, BOOT_ENV).values.tls_handshake_log, false);
	assert.equal(mergeRuntimeConfig("logs", { tls_handshake_log: true }, BOOT_ENV).values.tls_handshake_log, true);
	// the merge never forces it off with the log files off
	const kept = mergeRuntimeConfig("logs", { tls_handshake_log: true, write_log_files: false }, BOOT_ENV);
	assert.equal(kept.values.tls_handshake_log, true);
	const {
		values,
		locked,
		locked_by: lockedBy,
	} = mergeRuntimeConfig("logs", { tls_handshake_log: false }, userEnv({ NGINX_TLS_HANDSHAKE_LOG: "true" }));
	assert.equal(values.tls_handshake_log, true);
	assert.ok(locked.includes("tls_handshake_log"));
	assert.equal(lockedBy.tls_handshake_log, "NGINX_TLS_HANDSHAKE_LOG");
	const bad = mergeRuntimeConfig("logs", { tls_handshake_log: true }, userEnv({ NGINX_TLS_HANDSHAKE_LOG: "yes" }));
	assert.equal(bad.values.tls_handshake_log, true);
	assert.deepEqual(bad.invalid, [{ key: "tls_handshake_log", source: "env" }]);
});

it("locks tls_handshake_log off while LISTEN_PROXY_PROTOCOL_HTTPS is on, over a stored true and its own env var", () => {
	const proxy = { ...BOOT_ENV, LISTEN_PROXY_PROTOCOL_HTTPS: "true" };
	const stored = mergeRuntimeConfig("logs", { write_log_files: true, tls_handshake_log: true }, proxy);
	assert.equal(stored.values.tls_handshake_log, false);
	assert.ok(stored.locked.includes("tls_handshake_log"));
	assert.equal(stored.locked_by.tls_handshake_log, "LISTEN_PROXY_PROTOCOL_HTTPS");
	assert.deepEqual(stored.locked_reason, { tls_handshake_log: "proxy-protocol" });
	const env = mergeRuntimeConfig("logs", {}, { ...userEnv({ NGINX_TLS_HANDSHAKE_LOG: "true" }), ...proxy });
	assert.equal(env.values.tls_handshake_log, false);
	assert.equal(env.locked_reason.tls_handshake_log, "proxy-protocol");
	// with CrowdSec on too: the log files stay on, the TLS handshake log stays off
	const crowdsec = mergeRuntimeConfig("logs", { tls_handshake_log: true }, proxy, { crowdsecEnabled: () => true });
	assert.equal(crowdsec.values.write_log_files, true);
	assert.equal(crowdsec.values.tls_handshake_log, false);
	// PROXY protocol on port 80 only, or off: no lock
	for (const value of ["false", undefined]) {
		const off = mergeRuntimeConfig(
			"logs",
			{ tls_handshake_log: true },
			{ ...BOOT_ENV, LISTEN_PROXY_PROTOCOL_HTTP: "true", LISTEN_PROXY_PROTOCOL_HTTPS: value },
		);
		assert.equal(off.values.tls_handshake_log, true);
		assert.equal(off.locked.includes("tls_handshake_log"), false);
	}
	assert.ok(LOCK_REASONS.includes("proxy-protocol"));
	assert.equal(SETTING_LOCK_REASONS.includes("proxy-protocol"), false);
});

it("an env var locks its nginx field, NGINX_DISABLE_TLS12 inverted", () => {
	const env = userEnv({ NGINX_DISABLE_TLS12: "true", NGINX_LOAD_VHOST_TRAFFIC_STATUS_MODULE: "true" });
	const {
		values,
		locked,
		locked_by: lockedBy,
	} = mergeRuntimeConfig("nginx", { tls12: true, module_vts: false }, env);
	assert.equal(values.tls12, false);
	assert.equal(values.module_vts, true);
	assert.deepEqual(sorted(locked), ["module_vts", "tls12"]);
	assert.equal(lockedBy.tls12, "NGINX_DISABLE_TLS12");
});

it("post-quantum only forces TLS 1.2 and the P curves off, by env or by the setting", () => {
	const byEnv = mergeRuntimeConfig(
		"nginx",
		{ tls12: true, secp_curves: true },
		userEnv({ NGINX_FORCE_X25519MLKEM768: "true" }),
	);
	assert.equal(byEnv.values.tls12, false);
	assert.equal(byEnv.values.secp_curves, false);
	assert.equal(byEnv.locked_reason.tls12, "force-mlkem");
	assert.equal(byEnv.locked_by.secp_curves, "NGINX_FORCE_X25519MLKEM768");
	// set in the UI, and the env sets TLS 1.2 back on: post-quantum still wins
	const bySetting = mergeRuntimeConfig(
		"nginx",
		{ force_mlkem: true, tls12: true },
		userEnv({ NGINX_DISABLE_TLS12: "false" }),
	);
	assert.equal(bySetting.values.tls12, false);
	assert.equal(bySetting.values.secp_curves, false);
	assert.equal(bySetting.locked_reason.tls12, "force-mlkem-setting");
	assert.equal(bySetting.locked_reason.secp_curves, "force-mlkem-setting");
	assert.equal(bySetting.locked_by.tls12, "NGINX_FORCE_X25519MLKEM768");
	assert.equal(bySetting.locked_by.secp_curves, "NGINX_FORCE_X25519MLKEM768");
	assert.ok(SETTING_LOCK_REASONS.includes("force-mlkem-setting"));
	assert.ok(LOCK_REASONS.includes("force-mlkem"));
});

it("refuses a long bad worker_shutdown_timeout without backtracking", () => {
	const start = performance.now();
	assert.notEqual(rule("worker_shutdown_timeout").validate(`${"1".repeat(30)}x`), null);
	assert.notEqual(rule("worker_shutdown_timeout").validate(`${"1h".repeat(15)}x`), null);
	assert.ok(performance.now() - start < 50);
	assert.equal(rule("worker_shutdown_timeout").validate("90"), null);
});

it("the redirect of all HTTP follows the variable, which wins and locks it; an unusable value is ignored", () => {
	const stored = { redirect_http: true };
	assert.equal(mergeRuntimeConfig("network", stored, BOOT_ENV).values.redirect_http, true);
	assert.deepEqual(mergeRuntimeConfig("network", stored, BOOT_ENV).locked, []);
	const off = mergeRuntimeConfig("network", stored, userEnv({ REDIRECT_HTTP_TO_HTTPS: "false" }));
	assert.equal(off.values.redirect_http, false);
	assert.deepEqual(off.locked_by, { redirect_http: "REDIRECT_HTTP_TO_HTTPS" });
	const on = mergeRuntimeConfig("network", {}, userEnv({ REDIRECT_HTTP_TO_HTTPS: "true" }));
	assert.equal(on.values.redirect_http, true);
	const bad = mergeRuntimeConfig("network", stored, userEnv({ REDIRECT_HTTP_TO_HTTPS: "yes" }));
	assert.equal(bad.values.redirect_http, true);
	assert.deepEqual(bad.locked, []);
	assert.deepEqual(bad.invalid, [{ key: "redirect_http", source: "env" }]);
	const network = mergeRuntimeConfig("network", stored, BOOT_ENV);
	assert.equal(buildEffectiveEnv(BOOT_ENV, { network }).REDIRECT_HTTP_TO_HTTPS, "true");
});
