import assert from "node:assert/strict";
import { it } from "node:test";
import {
	AUDIT_PERSONAL_KEYS,
	forReader,
	forReaderAudit,
	forReaderEnvironment,
	forReaderRows,
	nullPaths,
} from "../lib/token-filter.js";
import { envEntry, isTokenHidden, TOKEN_ANSWERS, tokenHiddenKeys } from "../lib/value-registry.js";

const session = { apiToken: null };
const token = { apiToken: { id: 1 } };

it("returns the answer itself for a session", () => {
	const answer = { client_id: "abc" };
	assert.equal(forReader(session, "settings/oidc", answer), answer);
});

it("nulls plain paths of a copy for a token and lists the ones that were present", () => {
	const answer = { client_id: "abc", issuer_url: "https://idp.example" };
	const filtered = forReader(token, "settings/oidc", answer);
	assert.deepEqual(filtered, { client_id: null, issuer_url: "https://idp.example", token_hidden: ["client_id"] });
	assert.equal(answer.client_id, "abc", "the input is not changed");
});

it("nulls nested and array paths and keeps the order of token_hidden sorted", () => {
	const answer = {
		email: "a@example.com",
		account: { id: 1, email: "b@example.com" },
		accounts: [
			{ id: 1, email: "b@example.com" },
			{ id: 2, email: "" },
		],
	};
	const filtered = forReader(token, "settings/acme", answer);
	assert.deepEqual(filtered.account, { id: 1, email: null });
	assert.deepEqual(filtered.accounts, [
		{ id: 1, email: null },
		{ id: 2, email: null },
	]);
	assert.equal(filtered.email, null);
	assert.deepEqual(filtered.token_hidden, ["account.email", "accounts[].email", "email"]);
	assert.equal(answer.accounts[0].email, "b@example.com");
});

it("does not list a path the answer does not have", () => {
	const filtered = forReader(token, "settings/acme", { email: "x", account: null, accounts: [] });
	assert.deepEqual(filtered, { email: null, account: null, accounts: [], token_hidden: ["email"] });
	assert.deepEqual(nullPaths({}, ["a.b", "c[].d"]).hidden, []);
});

it("returns an answer without token hidden paths as it is", () => {
	const answer = { a: 1 };
	assert.equal(forReader(token, "unknown", answer), answer);
});

it("filters the rows of GET /settings one by one", () => {
	const rows = [
		{ id: "default-site", meta: {} },
		{ id: "oidc", meta: { client_id: "abc", issuer_url: "x" } },
		{ id: "geoip", meta: { account_id: "12", editions: [] } },
	];
	const filtered = forReaderRows(token, rows);
	assert.equal(filtered[0], rows[0]);
	assert.deepEqual(filtered[1], {
		id: "oidc",
		meta: { client_id: null, issuer_url: "x" },
		token_hidden: ["meta.client_id"],
	});
	assert.deepEqual(filtered[2].meta, { account_id: null, editions: [] });
	assert.equal(rows[1].meta.client_id, "abc");
	assert.equal(forReaderRows(session, rows), rows);
});

it("TOKEN_ANSWERS ends in token hidden stored keys of the matching store", () => {
	const stores = {
		"settings/oidc": "setting:oidc",
		"settings/email": "setting:email",
		"settings/notifications": "setting:notifications",
		"settings/geoip": "setting:geoip",
		"settings/acme": "npmpro_acme_account",
		"settings-row:oidc": "setting:oidc",
		"settings-row:geoip": "setting:geoip",
	};
	assert.deepEqual(
		Object.keys(TOKEN_ANSWERS).sort((a, b) => a.localeCompare(b)),
		Object.keys(stores).sort((a, b) => a.localeCompare(b)),
	);
	for (const [id, paths] of Object.entries(TOKEN_ANSWERS)) {
		assert.notEqual(paths.length, 0, id);
		for (const path of paths) {
			const key = path.split(".").pop();
			assert.ok(tokenHiddenKeys(stores[id]).includes(key), `${id}: ${path}`);
		}
	}
	assert.deepEqual(TOKEN_ANSWERS["settings/acme"], ["email", "account.email", "accounts[].email"]);
	assert.deepEqual(TOKEN_ANSWERS["settings/email"], ["username", "from_address", "from_name", "reply_to"]);
});

const environment = (items) => ({ groups: [{ id: "database", items }], locked_runtime: [] });

it("shows a token hidden variable of the Environment page as set or not set only", () => {
	const plain = {
		name: "SOME_NAME",
		value: "a@example.com",
		default: "",
		is_default: false,
		secret: false,
		set: true,
	};
	const other = { name: "NPM_PORT", value: "81", default: "81", is_default: true, secret: false, set: false };
	const answer = environment([plain, other]);
	const lookup = (name) => (name === "SOME_NAME" ? { name, class: "personal" } : envEntry(name));
	assert.equal(isTokenHidden(lookup("SOME_NAME")), true);
	const filtered = forReaderEnvironment(token, answer, lookup);
	assert.deepEqual(filtered.groups[0].items, [
		{ name: "SOME_NAME", default: null, is_default: false, secret: true, set: true },
		other,
	]);
	assert.deepEqual(filtered.token_hidden, ["SOME_NAME"]);
	assert.equal(plain.value, "a@example.com");
	assert.equal(forReaderEnvironment(session, answer, lookup), answer);
});

it("pins the audit meta keys an API token reads as null", () => {
	assert.deepEqual(
		[...AUDIT_PERSONAL_KEYS],
		[
			"account_id",
			"alerts_addresses",
			"client_id",
			"email",
			"from_address",
			"from_name",
			"identity",
			"name",
			"nickname",
			"npmpro_username",
			"reply_to",
			"username",
		],
	);
});

it("nulls the personal keys of an audit row at any depth and its user, for a token only", () => {
	const row = {
		id: 4,
		user_id: 1,
		meta: { name: "N", roles: ["admin"], nested: { list: [{ email: "a@b.c" }, { other: 1 }], identity: "x" } },
		user: { id: 1, email: "a@b.c", name: "N", nickname: "n", npmpro_username: "u", avatar: "//x" },
	};
	assert.equal(forReaderAudit(session, row), row);
	const filtered = forReaderAudit(token, row);
	assert.deepEqual(filtered.meta, {
		name: null,
		roles: ["admin"],
		nested: { list: [{ email: null }, { other: 1 }], identity: null },
	});
	assert.deepEqual(filtered.user, {
		id: 1,
		email: null,
		name: null,
		nickname: null,
		npmpro_username: null,
		avatar: "//x",
	});
	assert.deepEqual(filtered.token_hidden, [
		"meta.name",
		"meta.nested.identity",
		"meta.nested.list[].email",
		"user.email",
		"user.name",
		"user.nickname",
		"user.npmpro_username",
	]);
	assert.equal(row.meta.name, "N");
	assert.deepEqual(forReaderAudit(token, { id: 5, meta: { domain_names: ["a.example.com"] } }).token_hidden, []);
});
