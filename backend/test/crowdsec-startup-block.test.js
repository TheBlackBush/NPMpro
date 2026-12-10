import assert from "node:assert/strict";
import { it } from "node:test";
import { CROWDSEC_DEFAULTS } from "../lib/crowdsec/settings.js";
import { renderStartupBlock, startupWarnings } from "../lib/crowdsec/startup-block.js";

const LINE = "-------------------------------------";
const on = (extra = {}) => ({
	...CROWDSEC_DEFAULTS,
	enabled: true,
	appsec_url: "http://127.0.0.1:7422",
	api_key: "secret-key-123",
	captcha_secret_key: "captcha-secret-456",
	captcha_provider: "turnstile",
	...extra,
});
const ok = [
	{ name: "lapi", result: "ok", message: "" },
	{ name: "appsec", result: "ok", message: "" },
];

it("prints one line while the bouncer is off", () => {
	assert.equal(renderStartupBlock({ values: CROWDSEC_DEFAULTS }), "CrowdSec: off (Settings, CrowdSec)");
});

it("prints the block of the spec, never a secret", () => {
	const values = on({ admin_ui: "checked" });
	const text = renderStartupBlock({
		values,
		lockedBy: { api_key: "CROWDSEC_API_KEY" },
		checks: ok,
		warnings: startupWarnings({ values, checks: ok }),
	});
	assert.equal(
		text,
		[
			LINE,
			"CrowdSec: on, live mode",
			"LAPI:     http://127.0.0.1:8080, reachable, key accepted",
			"AppSec:   http://127.0.0.1:7422, deny when unreachable",
			"Captcha:  turnstile",
			"Admin UI: checked by CrowdSec",
			"Locked:   CROWDSEC_API_KEY",
			"Warning:  AppSec deny also blocks the admin UI while AppSec is down (Settings, CrowdSec: Admin UI and CrowdSec, Bans only or Left out)",
			LINE,
		].join("\n"),
	);
	assert.equal(text.includes("secret-key-123"), false);
	assert.equal(text.includes("captcha-secret-456"), false);
});

it("never prints a secret, whatever the checks say", () => {
	const values = on({ appsec_failure_action: "passthrough" });
	const checks = [
		{ name: "lapi", result: "key_refused", message: "HTTP 403" },
		{ name: "appsec", result: "refused", message: "HTTP 401" },
	];
	const warnings = startupWarnings({ values, checks, nginxError: "boom", missingFiles: ["/x"], localOverride: true });
	const text = renderStartupBlock({ values, lockedBy: { api_key: "CROWDSEC_API_KEY" }, checks, warnings });
	assert.equal(text.includes("secret-key-123"), false);
	assert.equal(text.includes("captcha-secret-456"), false);
});

it("shows failed checks and only the warnings that apply", () => {
	const values = on({ admin_ui: "out", mode: "stream", captcha_provider: "" });
	const checks = [
		{ name: "lapi", result: "key_refused", message: "HTTP 403" },
		{ name: "appsec", result: "unreachable", message: "ECONNREFUSED" },
	];
	const warnings = startupWarnings({
		values,
		checks,
		missingFiles: ["/data/crowdsec/client.key"],
		missingPages: ["/data/crowdsec/ban.html"],
		localOverride: true,
	});
	assert.deepEqual(warnings, [
		"the LAPI check failed, decisions are not applied until it passes",
		"AppSec cannot be reached: requests are blocked while AppSec is down",
		"/data/crowdsec/client.key is not set, does not exist, cannot be read or is not valid PEM",
		"/data/crowdsec/ban.html does not exist or cannot be read, the bouncer runs without this page",
		"/data/crowdsec/crowdsec.conf.local overrides these settings, remove it",
	]);
	const text = renderStartupBlock({ values, checks, warnings });
	assert.match(text, /^CrowdSec: on, stream mode$/mu);
	assert.match(text, /^LAPI: {5}http:\/\/127\.0\.0\.1:8080, reachable, key refused$/mu);
	assert.match(text, /^AppSec: {3}http:\/\/127\.0\.0\.1:7422, not reachable \(ECONNREFUSED\)$/mu);
	assert.match(text, /^Captcha: {2}none$/mu);
	assert.match(text, /^Admin UI: left out of CrowdSec$/mu);
	assert.doesNotMatch(text, /^Locked:/mu);
});

it("says AppSec is off and names a config nginx refused", () => {
	const values = on({ appsec_url: "", appsec_failure_action: "passthrough" });
	const warnings = startupWarnings({ values, checks: ok.slice(0, 1), nginxError: "nginx: [emerg] lua error\nmore" });
	assert.deepEqual(warnings, [
		"the bouncer config did not pass nginx -t, the bouncer is off: nginx: [emerg] lua error",
	]);
	assert.match(renderStartupBlock({ values, warnings }), /^AppSec: {3}off$/mu);
	assert.deepEqual(
		startupWarnings({
			values: on({ appsec_failure_action: "passthrough" }),
			checks: [ok[0], { name: "appsec", result: "unreachable", message: "x" }],
		}),
		["AppSec cannot be reached: requests pass unchecked while AppSec is down"],
	);
});

it("shows a missing key as a clear line, not as refused", () => {
	const values = on({ api_key: "" });
	const checks = [
		{ name: "lapi", result: "no_key", message: "No API key is set" },
		{ name: "appsec", result: "no_key", message: "No API key is set" },
	];
	const text = renderStartupBlock({ values, checks });
	assert.match(text, /^LAPI: {5}http:\/\/127\.0\.0\.1:8080, no API key set$/mu);
	assert.match(text, /^AppSec: {3}http:\/\/127\.0\.0\.1:7422, no API key set$/mu);
	assert.doesNotMatch(text, /refused/u);
});

it("keeps the .local warning while the bouncer is off", () => {
	assert.deepEqual(startupWarnings({ values: CROWDSEC_DEFAULTS, localOverride: true }), [
		"/data/crowdsec/crowdsec.conf.local overrides these settings, remove it",
	]);
});

const NO_KEY_WARNING =
	"the bouncer is off: AppSec has no API key and would refuse every request, enter the key in Settings, CrowdSec, or clear the AppSec URL";

it("says the bouncer is off while AppSec has no API key, also with TLS authentication", () => {
	const noKey = on({ api_key: "", use_tls_auth: true, appsec_failure_action: "deny", admin_ui: "out" });
	const warnings = startupWarnings({ values: noKey });
	assert.deepEqual(warnings, [NO_KEY_WARNING]);
	assert.equal(
		renderStartupBlock({ values: noKey, warnings, bouncerOff: true }),
		`CrowdSec: off (AppSec has no API key, see the warning)\nWarning:  ${NO_KEY_WARNING}`,
	);
	assert.deepEqual(startupWarnings({ values: { ...noKey, appsec_failure_action: "passthrough" } }), [NO_KEY_WARNING]);
	// a key, no AppSec URL or the bouncer off: no such warning
	for (const values of [on(), { ...noKey, appsec_url: "" }, { ...noKey, enabled: false }]) {
		assert.equal(
			startupWarnings({ values, checks: ok }).some((line) => line.includes("no API key")),
			false,
		);
	}
	// a file that is not usable keeps its own reason
	assert.match(
		renderStartupBlock({ values: on(), bouncerOff: true }),
		/^CrowdSec: off \(a file it needs is not usable, see the warning\)$/u,
	);
});

const DECRYPT_WARNING =
	"a saved CrowdSec key cannot be decrypted (instance key changed or data restored?): enter it again in Settings, CrowdSec (api_key)";

it("does not warn about the admin UI while the bouncer is off", () => {
	const deny = on({ api_key: "", appsec_failure_action: "deny", admin_ui: "checked" });
	assert.deepEqual(startupWarnings({ values: deny }), [NO_KEY_WARNING]);
	const files = on({ appsec_failure_action: "deny", admin_ui: "checked" });
	assert.equal(
		startupWarnings({ values: files, missingFiles: ["tls_client_key"] }).some((line) => line.includes("admin UI")),
		false,
	);
	assert.equal(
		startupWarnings({ values: files, nginxError: "x" }).some((line) => line.includes("admin UI")),
		false,
	);
	// the bouncer on: the warning stays
	assert.ok(startupWarnings({ values: files, checks: [] }).some((line) => line.includes("admin UI")));
});

it("names an undecryptable saved key first, instead of the missing AppSec key", () => {
	const values = on({ api_key: "", appsec_failure_action: "passthrough" });
	const warnings = startupWarnings({ values, failedSecrets: ["api_key"] });
	assert.deepEqual(warnings, [DECRYPT_WARNING]);
	assert.equal(
		renderStartupBlock({ values, warnings, bouncerOff: true, failedSecrets: ["api_key"] }),
		`CrowdSec: off (a saved key cannot be decrypted, see the warning)\nWarning:  ${DECRYPT_WARNING}`,
	);
	// another key failed: the AppSec line stays
	assert.deepEqual(startupWarnings({ values, failedSecrets: ["captcha_secret_key"] }).at(-1), NO_KEY_WARNING);
});

it("names the admin UI choice in the startup block", () => {
	const line = (admin_ui) =>
		renderStartupBlock({ values: on({ admin_ui }), checks: ok })
			.split("\n")
			.find((text) => text.startsWith("Admin UI:"));
	assert.equal(line("checked"), "Admin UI: checked by CrowdSec");
	assert.equal(line("bans"), "Admin UI: bans only, AppSec skipped");
	assert.equal(line("out"), "Admin UI: left out of CrowdSec");
	assert.equal(line(undefined), "Admin UI: checked by CrowdSec");
});

it("does not warn about the admin UI when Bans only skips AppSec there", () => {
	const values = on({ appsec_failure_action: "deny", admin_ui: "bans" });
	assert.equal(
		startupWarnings({ values, checks: [] }).some((text) => text.includes("admin UI")),
		false,
	);
});
