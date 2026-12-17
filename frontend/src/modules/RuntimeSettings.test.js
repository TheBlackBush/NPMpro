import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import {
	appliesMessageId,
	defaultKeySize,
	fieldOfApiError,
	fieldOfError,
	formFieldOf,
	GROUP_KEYS,
	isEmptyPayload,
	isRestartField,
	isRestartPending,
	isServableCertificate,
	keySizeOptions,
	parseTrustedIps,
	RESTART_LABELS,
	restartPendingFields,
	runtimeSettingsPayload,
	timeZoneOptions,
	trustedIpLines,
	warningTexts,
} from "./RuntimeSettings.js";

it("keySizeOptions follows the key type", () => {
	assert.deepEqual(keySizeOptions("ecdsa"), ["secp256r1", "secp384r1", "secp521r1"]);
	assert.deepEqual(keySizeOptions("rsa"), ["2048", "3072", "4096"]);
	assert.deepEqual(keySizeOptions("nope"), keySizeOptions("ecdsa"));
	assert.equal(defaultKeySize("rsa"), "4096");
	assert.equal(defaultKeySize("ecdsa"), "secp384r1");
});

it("runtimeSettingsPayload drops locked keys, unknown keys and unchanged values", () => {
	const values = { keyType: "rsa", keySize: "2048", mustStaple: true, applies: {}, locked: ["key_type"] };
	assert.deepEqual(runtimeSettingsPayload("certificates", values, ["key_type"]), {
		keySize: "2048",
		mustStaple: true,
	});
	const initial = { keyType: "rsa", keySize: "4096", mustStaple: true };
	assert.deepEqual(runtimeSettingsPayload("certificates", values, [], initial), { keySize: "2048" });
	assert.deepEqual(
		runtimeSettingsPayload("network", { trustedIps: ["1.1.1.1"] }, [], { trustedIps: ["1.1.1.1"] }),
		{},
	);
	assert.deepEqual(
		runtimeSettingsPayload("network", { trustedIps: ["1.1.1.1"], trustCloudflare: true }, ["trusted_ips"]),
		{
			trustCloudflare: true,
		},
	);
	// the redirect alone is saved without the trusted IPs, and not while REDIRECT_HTTP_TO_HTTPS locks it
	const saved = { trustedIps: ["1.1.1.1"], trustCloudflare: false, redirectHttp: false };
	assert.deepEqual(runtimeSettingsPayload("network", { ...saved, redirectHttp: true }, [], saved), {
		redirectHttp: true,
	});
	assert.deepEqual(runtimeSettingsPayload("network", { ...saved, redirectHttp: true }, ["redirect_http"], saved), {});
	assert.deepEqual(runtimeSettingsPayload("forward-auth", { anubisUpstream: "" }, ["anubis_custom_images"]), {
		anubisUpstream: "",
	});
	assert.deepEqual(runtimeSettingsPayload("nope", { a: 1 }, []), {});
});

it("parseTrustedIps accepts addresses and CIDR ranges, one per line", () => {
	const text = "10.0.0.1\n\n  192.168.0.0/16 \r\n2001:db8::/32\n::1\n::ffff:1.2.3.4\n1:2:3:4:5:6:7:8\n0.0.0.0/0";
	const { list, errors } = parseTrustedIps(text);
	assert.deepEqual(errors, []);
	assert.equal(list.length, 7);
	assert.deepEqual(parseTrustedIps(""), { list: [], errors: [] });
});

it("parseTrustedIps reports the 1-based line of each bad entry", () => {
	const bad = [
		"",
		"1.2.3",
		"1.2.3.4/33",
		"::/129",
		"1.2.3.4/",
		"256.1.1.1",
		"a.b.c.d",
		"1::2::3",
		"1.2.3.4/8/8",
		"host",
		"1:2:3:4:5:6:7",
	];
	const { list, errors } = parseTrustedIps(`10.0.0.1\n${bad.join("\n")}`);
	assert.deepEqual(list, ["10.0.0.1"]);
	const lines = bad.map((entry, i) => [entry, i + 2]).filter(([entry]) => entry !== "");
	assert.deepEqual(
		errors.map((e) => e.line),
		lines.map(([, line]) => line),
	);
	assert.ok(errors.every((e) => e.message.startsWith("settings.")));
});

it("isEmptyPayload", () => {
	assert.equal(isEmptyPayload({}), true);
	assert.equal(isEmptyPayload(undefined), true);
	assert.equal(isEmptyPayload({ gravatar: false }), false);
});

it("runtimeSettingsPayload for logs and advanced", () => {
	const logs = { writeLogFiles: true, logRotations: 5 };
	assert.deepEqual(runtimeSettingsPayload("logs", logs, [], { writeLogFiles: false, logRotations: 5 }), {
		writeLogFiles: true,
	});
	assert.deepEqual(runtimeSettingsPayload("logs", logs, ["write_log_files"]), { logRotations: 5 });
	const advanced = { configBeautifier: false, gravatar: true };
	assert.deepEqual(runtimeSettingsPayload("advanced", advanced, ["gravatar"], { configBeautifier: true }), {
		configBeautifier: false,
	});
	assert.deepEqual(runtimeSettingsPayload("advanced", advanced, [], advanced), {});
});

it("runtimeSettingsPayload treats a missing or null initial value as changed", () => {
	assert.deepEqual(runtimeSettingsPayload("certificates", { profile: "" }, [], { profile: null }), { profile: "" });
	assert.deepEqual(runtimeSettingsPayload("certificates", { profile: "" }, [], {}), { profile: "" });
	assert.deepEqual(runtimeSettingsPayload("certificates", { profile: undefined }, [], {}), {});
});

it("runtimeSettingsPayload sends a changed resolver list and skips an unchanged or locked one", () => {
	const initial = { resolverAddresses: ["1.1.1.1"], resolverValid: "" };
	assert.deepEqual(
		runtimeSettingsPayload("nginx", { resolverAddresses: ["1.1.1.1", "9.9.9.9"], resolverValid: "" }, [], initial),
		{ resolverAddresses: ["1.1.1.1", "9.9.9.9"] },
	);
	assert.deepEqual(
		runtimeSettingsPayload("nginx", { resolverAddresses: ["1.1.1.1"], resolverValid: "" }, [], initial),
		{},
	);
	assert.deepEqual(
		runtimeSettingsPayload("nginx", { resolverAddresses: [], resolverHosts: false }, ["resolver_addresses"], {}),
		{ resolverHosts: false },
	);
});

it("certificates payload carries the warning days", () => {
	assert.deepEqual(runtimeSettingsPayload("certificates", { warningDays: 30 }, [], { warningDays: 14 }), {
		warningDays: 30,
	});
	assert.deepEqual(runtimeSettingsPayload("certificates", { warningDays: 30 }, ["warning_days"], {}), {});
});

it("GROUP_KEYS match the backend response schemas", () => {
	const camel = (s) => s.replaceAll(/_(?<c>[a-z])/gu, (...m) => m.at(-1).c.toUpperCase());
	for (const group of Object.keys(GROUP_KEYS)) {
		const url = new URL(`../../../backend/schema/components/runtime-${group}-setting-object.json`, import.meta.url);
		const props = Object.keys(JSON.parse(readFileSync(url, "utf8")).properties).filter(
			(key) =>
				![
					"locked",
					"locked_by",
					"locked_reason",
					"shadowed",
					"applies",
					"restart_pending",
					"time_zones",
					"cpu_count",
					"cpus_allowed",
					"warnings",
					"retried",
					"http_disabled",
				].includes(key),
		);
		assert.deepEqual([...GROUP_KEYS[group]].sort(), props.map(camel).sort(), group);
	}
	assert.equal(Object.keys(GROUP_KEYS).length, 7);
});

it("appliesMessageId maps the applies values to their translation ids", () => {
	const applies = { keyType: "next-certificate", ocspStapling: "reload", renewalInterval: "immediately", x: "later" };
	assert.equal(appliesMessageId(applies, "keyType"), "settings.runtime.applies.next-certificate");
	assert.equal(appliesMessageId(applies, "ocspStapling"), "settings.runtime.applies.reload");
	assert.equal(appliesMessageId(applies, "renewalInterval"), "settings.runtime.applies.immediately");
	assert.equal(appliesMessageId(applies, "x"), null);
	assert.equal(appliesMessageId(applies, "missing"), null);
	assert.equal(appliesMessageId(undefined, "keyType"), null);
});

it("an error of cpu_affinity shows on the list field", () => {
	const field = fieldOfError("nginx", "cpu_affinity: CPUs 0-3 are not allowed in this container (allowed: 16-23)");
	assert.equal(field.key, "cpuAffinity");
	assert.equal(formFieldOf(field.key), "cpuAffinityList");
	assert.equal(formFieldOf("workerConnections"), "workerConnections");
});

it("fieldOfError finds the field of a prefixed backend error of the group", () => {
	assert.deepEqual(fieldOfError("forward-auth", "anubis_upstream: still used by proxy hosts: a.example"), {
		key: "anubisUpstream",
		message: "still used by proxy hosts: a.example",
	});
	assert.deepEqual(fieldOfError("certificates", "default_certificate_id: Certificate not found"), {
		key: "defaultCertificateId",
		message: "Certificate not found",
	});
	// another group's key, no prefix, nginx output
	assert.equal(fieldOfError("network", "anubis_upstream: x"), null);
	assert.equal(fieldOfError("network", "The ACME server does not offer this profile"), null);
	assert.equal(fieldOfError("logs", 'nginx: [emerg] unknown directive "x" in /a.conf:1'), null);
	assert.equal(fieldOfError("logs", undefined), null);
});

it("camelizes the keys of locked_by and keeps the env names", async () => {
	const { camelizeKeys } = await import("../api/backend/caseConvert.js");
	const data = camelizeKeys({
		locked: ["key_type"],
		locked_by: { key_type: "ACME_KEY_SIZE", write_log_files: "GOA" },
	});
	assert.deepEqual(data.lockedBy, { keyType: "ACME_KEY_SIZE", writeLogFiles: "GOA" });
	assert.deepEqual(data.locked, ["key_type"]);
});

it("isServableCertificate keeps certificates with files, without mTLS CAs", () => {
	assert.equal(isServableCertificate({ provider: "letsencrypt", domainNames: ["a.example"] }), true);
	assert.equal(isServableCertificate({ provider: "other", domainNames: ["a.example"] }), true);
	// a custom certificate before its upload
	assert.equal(isServableCertificate({ provider: "other", domainNames: [] }), false);
	assert.equal(isServableCertificate({ provider: "mtls", domainNames: ["ca"] }), false);
	assert.equal(isServableCertificate({ provider: "other" }), false);
	assert.equal(isServableCertificate(undefined), false);
});

it("maps the restart applies value and the restart pending keys", () => {
	// restart settings show a badge, not an applies line
	assert.equal(appliesMessageId({ timeZone: "restart" }, "timeZone"), null);
	assert.equal(isRestartField({ timeZone: "restart", gravatar: "immediately" }, "timeZone"), true);
	assert.equal(isRestartField({ timeZone: "restart", gravatar: "immediately" }, "gravatar"), false);
	assert.equal(isRestartField(undefined, "timeZone"), false);
	assert.deepEqual(restartPendingFields(["time_zone", "goaccess_keep_days", "future_key"]), [
		{ key: "timeZone", labelId: "settings.advanced.time-zone" },
		{ key: "goaccessKeepDays", labelId: "settings.logs.goaccess.keep-days" },
		{ key: "futureKey", labelId: null },
	]);
	assert.deepEqual(restartPendingFields(undefined), []);
	assert.equal(isRestartPending(["time_zone"], "timeZone"), true);
	assert.equal(isRestartPending(["time_zone"], "goaccess"), false);
	assert.equal(isRestartPending(undefined, "timeZone"), false);
});

it("timeZoneOptions keeps a current value the list does not have", () => {
	assert.deepEqual(timeZoneOptions(["UTC", "Europe/Berlin"], "UTC"), [
		{ value: "UTC", label: "UTC" },
		{ value: "Europe/Berlin", label: "Europe/Berlin" },
	]);
	assert.deepEqual(
		timeZoneOptions(["UTC"], "posix/Asia/Tokyo").map((option) => option.value),
		["posix/Asia/Tokyo", "UTC"],
	);
	assert.deepEqual(timeZoneOptions(undefined, ""), []);
});

it("sends the restart settings like the others", () => {
	const loaded = { timeZone: "UTC", configBeautifier: true, gravatar: true };
	assert.deepEqual(runtimeSettingsPayload("advanced", { ...loaded, timeZone: "Europe/Berlin" }, [], loaded), {
		timeZone: "Europe/Berlin",
	});
	assert.deepEqual(runtimeSettingsPayload("logs", { goaccess: true }, ["goaccess"]), {});
});

it("has a label for every restart setting of the backend, in en.json", async () => {
	const { RUNTIME_RULES } = await import("../../../backend/lib/runtime-rule-table.js");
	const camel = (s) => s.replaceAll(/_(?<c>[a-z])/gu, (...m) => m.at(-1).c.toUpperCase());
	const en = JSON.parse(readFileSync(new URL("../../translations/ui/en.json", import.meta.url), "utf8"));
	const restart = RUNTIME_RULES.filter((rule) => rule.applies === "restart").map((rule) => camel(rule.key));
	assert.ok(restart.length > 0);
	assert.deepEqual(Object.keys(RESTART_LABELS).sort(), [...restart].sort());
	for (const id of Object.values(RESTART_LABELS)) assert.ok(en[id], id);
	assert.ok(en["settings.runtime.restart-required"]);
	assert.ok(en["settings.runtime.restart-pending"].includes("{fields}"));
});

it("trustedIpLines keeps every non-blank line, valid or not, so typed text counts as a change", () => {
	assert.deepEqual(trustedIpLines(" 10.0.0.0/8 \n\nnope\r\nfd00::/8"), ["10.0.0.0/8", "nope", "fd00::/8"]);
	assert.deepEqual(trustedIpLines(""), []);
	const valid = "10.0.0.1\n192.168.0.0/16";
	assert.deepEqual(trustedIpLines(valid), parseTrustedIps(valid).list);
});

it("warningTexts gives the text of each known warning with its camelCase key", () => {
	const known = (id) => id === "warning.resolver-no-answer";
	const format = (id, values) => `${id} ${values.address}`;
	const answer = {
		warnings: [
			{ key: "resolver_addresses", address: "9.9.9.9", messageI18n: "warning.resolver-no-answer" },
			{ key: "resolver_addresses", address: "8.8.8.8", messageI18n: "warning.unknown" },
		],
	};
	assert.deepEqual(warningTexts(answer, known, format), [
		{ key: "resolverAddresses", text: "warning.resolver-no-answer 9.9.9.9" },
	]);
	assert.deepEqual(warningTexts({}, known, format), []);
	assert.deepEqual(warningTexts(undefined, known, format), []);
});

it("fieldOfApiError finds the field a blocked service names in its message values", () => {
	const apiError = { message_values: { key: "ipv4_services", url: "https://lan.test/" } };
	assert.deepEqual(fieldOfApiError("ddns", apiError, "https://lan.test/ points to an address"), {
		key: "ipv4Services",
		message: "https://lan.test/ points to an address",
	});
	// the prefix still wins, another group's key and a missing key give nothing
	assert.equal(fieldOfApiError("ddns", apiError, "period: bad").key, "period");
	assert.equal(fieldOfApiError("network", apiError, "text"), null);
	assert.equal(fieldOfApiError("ddns", undefined, "text"), null);
});
