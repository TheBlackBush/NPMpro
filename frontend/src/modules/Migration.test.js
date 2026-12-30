import assert from "node:assert/strict";
import { test as it } from "node:test";
import {
	asksForDatabase,
	canRetryWithoutCustom,
	isExpired,
	KINDS,
	PROJECTS,
	reasonText,
	splitNotes,
	stepsFor,
	takenKinds,
} from "./Migration.js";

const failure = (id) => ({ payload: { error: { message_i18n: id } } });
const counts = Object.fromEntries(KINDS.map(([key]) => [key, 1]));
const preview = { counts: { ...counts, streams: 0 }, items: { proxyHosts: ["a.example.com"] } };

it("only an instance on its own SQLite file is asked for a database", () => {
	assert.equal(asksForDatabase({ source: "default" }), true);
	for (const source of ["env", "file"]) {
		assert.equal(asksForDatabase({ source }), false);
		assert.deepEqual(stepsFor({ source }), ["source", "preview", "result"]);
	}
	assert.equal(asksForDatabase(undefined), false);
});

it("the list follows the two switches and leaves empty kinds out", () => {
	const keys = (choices) => takenKinds(preview, choices).map(({ key }) => key);
	assert.equal(keys({ users: true, customNginx: true }).length, KINDS.length - 1);
	assert.deepEqual(
		["users", "customNginx", "streams"].filter((key) => keys({ users: false, customNginx: false }).includes(key)),
		[],
	);
	assert.deepEqual(takenKinds(preview, { users: true, customNginx: true })[0].names, ["a.example.com"]);
});

it("the default site has no names: its items are setting values", () => {
	const withSite = {
		counts: { ...counts, settingsDefaultSite: 1 },
		items: { settingsDefaultSite: ["404", "redirect"] },
	};
	const [site] = takenKinds(withSite, { users: false, customNginx: false }).filter(
		({ key }) => key === "settingsDefaultSite",
	);
	assert.equal(site.count, 1);
	assert.deepEqual(site.names, []);
});

it("notes that need something from the user are apart, an unknown one too", () => {
	const { changed, attention } = splitNotes([
		{ code: "cache-assets" },
		{ code: "provider-missing" },
		{ code: "new" },
	]);
	assert.deepEqual(
		changed.map(({ code }) => code),
		["cache-assets"],
	);
	assert.deepEqual(
		attention.map(({ code }) => code),
		["provider-missing", "new"],
	);
});

it("a retry without the custom files needs custom files and an nginx error", () => {
	const nginx = failure("backup.error.nginx-failed");
	assert.equal(canRetryWithoutCustom(nginx, { customNginx: true }, preview), true);
	assert.equal(canRetryWithoutCustom(nginx, { customNginx: false }, preview), false);
	assert.equal(canRetryWithoutCustom(failure("backup.error.busy"), { customNginx: true }, preview), false);
	assert.equal(isExpired(failure("backup.error.token-expired")), true);
	assert.equal(isExpired(failure("migration.error.session-expired")), true);
	assert.equal(isExpired(new Error("network")), false);
});

it("the reasons are joined by their labels", () => {
	assert.equal(
		reasonText(["streams", "users"], (id) => id.toUpperCase()),
		"STREAMS, USERS",
	);
});

it("the commands stop the container, read it read-only and keep the file private", () => {
	for (const { command, file } of Object.values(PROJECTS)) {
		assert.ok(command.startsWith("docker stop "));
		assert.ok(command.includes(":ro ") && command.includes("umask 077") && command.endsWith(`> ${file})`));
	}
});
