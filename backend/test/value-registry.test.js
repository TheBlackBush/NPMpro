import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
	CLASSES,
	displaysSet,
	ENV_VALUES,
	envEntry,
	fileFormNames,
	isTokenHidden,
	lockOf,
	pageNames,
	SESSION_ONLY,
	STORED_VALUES,
	sealedValues,
	secretEnvNames,
	sessionOnlyEntry,
	tokenHiddenKeys,
} from "../lib/value-registry.js";

const ENVS_SH = new URL("../../rootfs/usr/local/bin/envs.sh", import.meta.url);
const SECRET_LINE = /^NPMPRO_SECRET_ENVS="(?<names>[^"]*)"$/mu;
const ROTATE = /secret-key\.js rotate/u;

describe("value registry", () => {
	it("gives every entry a known class", () => {
		assert.deepEqual(CLASSES, ["secret", "personal", "plain"]);
		for (const entry of [...ENV_VALUES, ...STORED_VALUES]) {
			assert.ok(CLASSES.includes(entry.class), `${entry.name ?? `${entry.store} ${entry.key}`}`);
		}
	});

	it("has unique names and unique store and key pairs (a row filter makes a pair distinct)", () => {
		const names = ENV_VALUES.map((entry) => entry.name);
		assert.equal(new Set(names).size, names.length);
		const pairs = STORED_VALUES.map(
			(entry) => `${entry.store} ${entry.key} ${JSON.stringify(entry.rowFilter ?? null)}`,
		);
		assert.equal(new Set(pairs).size, pairs.length);
		const routes = SESSION_ONLY.map((entry) => entry.route);
		assert.equal(new Set(routes).size, routes.length);
	});

	it("allows credentialId only on plain entries and display set only where the spec says", () => {
		const all = [...ENV_VALUES, ...STORED_VALUES];
		const label = (entry) => entry.name ?? `${entry.store} ${entry.key}`;
		const credentialIds = all.filter((entry) => entry.credentialId);
		assert.deepEqual(credentialIds.filter((entry) => entry.class !== "plain").map(label), []);
		const shown = all.filter((entry) => entry.display === "set");
		assert.deepEqual(shown.filter((entry) => entry.credentialId !== true).map(label), []);
	});

	it("makes every secret env a file form and lists the 18 names of envs.sh", () => {
		for (const name of secretEnvNames()) assert.equal(envEntry(name).fileForm, true, name);
		const fromEnvsSh = readFileSync(ENVS_SH, "utf8").match(SECRET_LINE).groups.names.split(" ");
		assert.equal(fromEnvsSh.length, 18);
		assert.deepEqual(
			[...fileFormNames()].sort((a, b) => a.localeCompare(b)),
			[...fromEnvsSh].sort((a, b) => a.localeCompare(b)),
		);
	});

	it("hides exactly the personal values and the credential ids from a token", () => {
		for (const entry of [...ENV_VALUES, ...STORED_VALUES]) {
			const expected = entry.class === "personal" || entry.credentialId === true;
			assert.equal(isTokenHidden(entry), expected, entry.name ?? `${entry.store} ${entry.key}`);
		}
		assert.deepEqual(
			tokenHiddenKeys("setting:email").sort((a, b) => a.localeCompare(b)),
			["from_address", "from_name", "reply_to", "username"],
		);
		assert.deepEqual(tokenHiddenKeys("setting:notifications"), ["alerts_addresses"]);
	});

	it("shows a set mark for secrets and for entries marked set", () => {
		assert.equal(displaysSet(envEntry("CROWDSEC_API_KEY")), true);
		assert.equal(displaysSet(envEntry("DB_MYSQL_USER")), true);
		assert.equal(displaysSet(envEntry("HTTP_PORT")), false);
	});

	it("requires every sealed entry to name a backup type and an MCP key or a reason", () => {
		const sealed = sealedValues();
		assert.equal(new Set(sealed.map((entry) => entry.store)).size, 12);
		for (const entry of sealed) {
			const label = `${entry.store} ${entry.key}`;
			assert.equal(entry.class, "secret", label);
			assert.equal(typeof entry.backupType, "string", label);
			assert.ok("mcpKey" in entry, label);
			assert.ok(typeof entry.mcpKey === "string" || (entry.mcpKey === null && entry.why?.length > 0), label);
			assert.ok(entry.store.startsWith("file:") || (entry.table && entry.column), label);
		}
	});

	it("matches the spec example lines", () => {
		assert.deepEqual(envEntry("SMTP_USERNAME"), {
			name: "SMTP_USERNAME",
			class: "plain",
			credentialId: true,
			fileForm: true,
			locks: { group: "email", key: "username" },
		});
		assert.deepEqual(envEntry("ACME_EMAIL"), {
			name: "ACME_EMAIL",
			class: "personal",
			fileForm: true,
			copied: "npmpro_acme_account.email",
			locks: { group: "acme", key: "email" },
		});
		assert.deepEqual(envEntry("INITIAL_ADMIN_EMAIL"), {
			name: "INITIAL_ADMIN_EMAIL",
			class: "personal",
			fileForm: true,
			seed: "user.email",
			firstStartOnly: true,
			page: "database",
		});
		assert.deepEqual(envEntry("INITIAL_ADMIN_USERNAME"), {
			name: "INITIAL_ADMIN_USERNAME",
			class: "personal",
			seed: "user.npmpro_username",
			firstStartOnly: true,
			page: "database",
		});
		assert.deepEqual(envEntry("DB_MYSQL_USER"), {
			name: "DB_MYSQL_USER",
			class: "plain",
			credentialId: true,
			display: "set",
			fileForm: true,
			page: "database",
		});
		assert.deepEqual(envEntry("CROWDSEC_API_KEY"), {
			name: "CROWDSEC_API_KEY",
			class: "secret",
			fileForm: true,
			plainCopy: "npmpro/crowdsec.conf",
			locks: { group: "crowdsec", key: "api_key" },
		});
	});

	it("has the helpers answer from the lists", () => {
		assert.equal(envEntry("NOPE"), undefined);
		assert.deepEqual(lockOf("ACME_SERVER"), { group: "acme", key: "server" });
		assert.equal(lockOf("HTTP_PORT"), undefined);
		assert.equal(envEntry("SECRET_KEY").fileForm, true);
		assert.equal(envEntry("NPMPRO_SECRET_KEY_FILE").page, "database");
		assert.ok(pageNames().includes("HTTP_PORT"));
		assert.ok(pageNames().includes("COOKIE_SECRET"));
		assert.equal(sessionOnlyEntry("PUT /settings/oidc").file, "settings-oidc.js");
		assert.equal(sessionOnlyEntry("GET /nothing"), undefined);
		assert.deepEqual(sessionOnlyEntry("PUT /settings/runtime/:group").groups, ["forward-auth"]);
		assert.equal(SESSION_ONLY.length, 42);
	});

	it("names the key rotation in the database.json entry", () => {
		const entry = STORED_VALUES.find((one) => one.store === "file:database.json" && one.key === "password");
		assert.equal(entry.sealed, true);
		assert.match(entry.why, ROTATE);
	});

	it("lists the instance key and its check file as secret values that no backup holds", () => {
		for (const store of ["file:secret.key", "file:secret-key.check"]) {
			const entries = STORED_VALUES.filter((one) => one.store === store);
			assert.equal(entries.length, 1, store);
			const [entry] = entries;
			assert.equal(entry.class, "secret", store);
			assert.equal(entry.backupType, "never", store);
			assert.equal(entry.sealed, undefined, store);
			assert.equal(typeof entry.why, "string", store);
			assert.ok(entry.why.length > 0, store);
		}
	});

	it("freezes the lists and their entries", () => {
		for (const list of [ENV_VALUES, STORED_VALUES, SESSION_ONLY]) assert.ok(Object.isFrozen(list));
		assert.ok(Object.isFrozen(ENV_VALUES[0]));
		assert.ok(Object.isFrozen(STORED_VALUES[0]));
		assert.ok(Object.isFrozen(SESSION_ONLY[0]));
	});
});
