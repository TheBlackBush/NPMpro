import assert from "node:assert/strict";
import { it } from "node:test";
import {
	arrangeRows,
	categoriesOf,
	categoryState,
	contentLabels,
	DEFAULT_SELECTED,
	keyBadgeId,
	passphraseErrors,
	restoreBlockReason,
	toggleCategory,
	toggleType,
	withErrorDetails,
} from "./BackupTypes.js";

const hosts = { id: "hosts", types: ["proxy_hosts", "streams", "dead_hosts"] };
const settings = { id: "settings", types: ["settings_runtime", "settings_oidc"] };

it("categoryState is all, some or none", () => {
	assert.equal(categoryState(hosts, []), "none");
	assert.equal(categoryState(hosts, ["settings_oidc"]), "none");
	assert.equal(categoryState(hosts, ["streams"]), "some");
	assert.equal(categoryState(hosts, ["streams", "proxy_hosts", "dead_hosts", "settings_oidc"]), "all");
});

it("toggleCategory selects the rest of a partial category and clears a full one", () => {
	assert.deepEqual(toggleCategory(hosts, []), ["proxy_hosts", "streams", "dead_hosts"]);
	assert.deepEqual(toggleCategory(hosts, ["streams", "settings_oidc"]), [
		"streams",
		"settings_oidc",
		"proxy_hosts",
		"dead_hosts",
	]);
	assert.deepEqual(toggleCategory(hosts, ["proxy_hosts", "streams", "dead_hosts", "settings_oidc"]), [
		"settings_oidc",
	]);
});

it("toggleType adds or removes one type and does not mutate the input", () => {
	const selected = ["streams"];
	assert.deepEqual(toggleType("proxy_hosts", selected), ["streams", "proxy_hosts"]);
	assert.deepEqual(toggleType("streams", selected), []);
	assert.deepEqual(selected, ["streams"]);
});

it("DEFAULT_SELECTED lists every type", () => {
	assert.deepEqual(DEFAULT_SELECTED([hosts, settings]), [
		"proxy_hosts",
		"streams",
		"dead_hosts",
		"settings_runtime",
		"settings_oidc",
	]);
	assert.deepEqual(DEFAULT_SELECTED([]), []);
});

it("the notifications type is a plain part of the settings category", () => {
	const category = { id: "settings", types: ["settings_oidc", "settings_notifications"] };
	assert.equal(categoryState(category, ["settings_notifications"]), "some");
	assert.deepEqual(toggleType("settings_notifications", ["settings_oidc"]), [
		"settings_oidc",
		"settings_notifications",
	]);
	assert.deepEqual(categoriesOf([category], ["settings_notifications"]), [
		{ id: "settings", types: ["settings_notifications"] },
	]);
});

it("categoriesOf keeps only the given types and drops empty categories", () => {
	assert.deepEqual(categoriesOf([hosts, settings], ["streams", "proxy_hosts"]), [
		{ id: "hosts", types: ["proxy_hosts", "streams"] },
	]);
	assert.deepEqual(categoriesOf([hosts, settings], []), []);
	assert.deepEqual(hosts.types, ["proxy_hosts", "streams", "dead_hosts"]);
});

it("passphraseErrors checks length and repeat only with secrets", () => {
	assert.deepEqual(passphraseErrors({ secrets: false, passphrase: "", passphraseRepeat: "x" }), {});
	assert.deepEqual(passphraseErrors({ secrets: true, passphrase: "", passphraseRepeat: "" }), {
		passphrase: "settings.backup.passphrase.too-short",
	});
	assert.deepEqual(passphraseErrors({ secrets: true, passphrase: "short", passphraseRepeat: "short" }), {
		passphrase: "settings.backup.passphrase.too-short",
	});
	assert.deepEqual(
		passphraseErrors({ secrets: true, passphrase: "twelve chars", passphraseRepeat: "twelve chars!" }),
		{ passphraseRepeat: "settings.backup.passphrase.mismatch" },
	);
	assert.deepEqual(
		passphraseErrors({ secrets: true, passphrase: "twelve chars", passphraseRepeat: "twelve chars" }),
		{},
	);
});

it("contentLabels names full categories once and partial ones by type", () => {
	assert.deepEqual(
		contentLabels([hosts, settings], ["streams", "settings_runtime", "settings_oidc", "custom_nginx"]),
		[
			{ kind: "type", id: "streams" },
			{ kind: "category", id: "settings" },
			{ kind: "type", id: "custom_nginx" },
		],
	);
	assert.deepEqual(contentLabels([hosts], []), []);
});

it("withErrorDetails offers the message of detailed backup errors as output", () => {
	const apiError = (error) => Object.assign(new Error("x"), { payload: { error } });
	const nginx = apiError({ message_i18n: "backup.error.nginx-failed", message: "nginx rejected: emerg" });
	assert.equal(withErrorDetails(nginx).payload.error.output, "nginx rejected: emerg");
	assert.equal(nginx.payload.error.output, undefined);
	const busy = apiError({ message_i18n: "backup.error.busy", message: "running" });
	assert.equal(withErrorDetails(busy), busy);
	const item = apiError({
		message_i18n: "backup.error.invalid-item",
		message: "a.example.com (#1): advanced_config",
	});
	assert.equal(withErrorDetails(item).payload.error.output, "a.example.com (#1): advanced_config");
	const withOutput = apiError({ message_i18n: "backup.error.nginx-failed", message: "m", output: "o" });
	assert.equal(withErrorDetails(withOutput), withOutput);
	assert.equal(withErrorDetails(null), null);
});

it("restoreBlockReason blocks a restore of parts the tree does not show", () => {
	const ready = { selected: ["streams"], shown: ["streams", "users"], confirmed: true };
	assert.equal(restoreBlockReason(ready), null);
	assert.equal(restoreBlockReason({ ...ready, shown: null }), "settings.backup.reason.parts-loading");
	assert.equal(
		restoreBlockReason({ ...ready, shown: null, partsFailed: true }),
		"settings.backup.reason.parts-failed",
	);
	assert.equal(restoreBlockReason({ ...ready, shown: ["users"] }), "settings.backup.reason.parts-failed");
	assert.equal(restoreBlockReason({ ...ready, selected: [] }), "settings.backup.reason.no-restore-types");
	assert.equal(restoreBlockReason({ ...ready, checkFailed: true }), "settings.backup.reason.check-failed");
	assert.equal(restoreBlockReason({ ...ready, stale: true }), "settings.backup.reason.checking");
	assert.equal(restoreBlockReason({ ...ready, confirmed: false }), "settings.backup.reason.confirm");
});

it("arrangeRows pairs boxes of a similar size and leaves missing categories out", () => {
	const cat = (id) => ({ id, types: [id] });
	const all = ["hosts", "certificates", "access_lists", "dns_credentials", "users", "settings", "custom_files"].map(
		cat,
	);
	assert.deepEqual(
		arrangeRows(all).map((row) => row.map((category) => category.id)),
		[
			["hosts", "settings"],
			["custom_files", "certificates"],
			["access_lists", "dns_credentials", "users"],
		],
	);
	assert.deepEqual(
		arrangeRows([cat("users"), cat("hosts"), cat("other")]).map((row) => row.map((category) => category.id)),
		[["hosts"], ["users"], ["other"]],
	);
	assert.deepEqual(arrangeRows([]), []);
	// Dynamic DNS and Webhooks share the last row; a missing one leaves the other alone
	assert.deepEqual(
		arrangeRows([...all, cat("ddns"), cat("webhooks")]).map((row) => row.map((category) => category.id)),
		[
			["hosts", "settings"],
			["custom_files", "certificates"],
			["access_lists", "dns_credentials", "users"],
			["ddns", "webhooks"],
		],
	);
	assert.deepEqual(
		arrangeRows([...all, cat("webhooks")]).map((row) => row.map((category) => category.id)),
		[
			["hosts", "settings"],
			["custom_files", "certificates"],
			["access_lists", "dns_credentials", "users"],
			["webhooks"],
		],
	);
});

it("keyBadgeId names a badge only for a backup made with an earlier or unknown key", () => {
	assert.equal(keyBadgeId({ key: "retired" }), "backups.key.retired");
	assert.equal(keyBadgeId({ key: "unknown" }), "backups.key.unknown");
	assert.equal(keyBadgeId({ key: "current" }), null);
	assert.equal(keyBadgeId({ key: null }), null);
	assert.equal(keyBadgeId({}), null);
});
