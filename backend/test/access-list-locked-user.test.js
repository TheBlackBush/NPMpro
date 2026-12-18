import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";
import { created } from "./support/hosts.js";

// A backup without secrets blanks the passwords of an access list; the host must stay closed (DB-5).

const BASE = "/backups";
const TYPES = ["proxy_hosts", "access_lists"];
const LOCKED_LINE = /^dan:\$2[aby]\$05\$/u;
const AUTH_FILE = /auth_basic_user_file\s+(?<file>\S+);/gu;
const AUTH_BASIC = /auth_basic /u;
const ALLOW_RULE = /allow 10\.0\.0\.0\/8;/u;
const SATISFY_ANY = /satisfy any;/u;
let api;
let admin;
let counter = 0;
before(async () => {
	api = await startApi({});
	admin = await api.admin();
});
after(() => api?.stop());

const need = (response, status) => {
	if (response.status !== status) throw new Error(`HTTP ${response.status}: ${response.text}`);
	return response.body;
};
const makeList = async (extra = {}) => {
	counter += 1;
	return created(
		await admin.post("/nginx/access-lists", {
			name: `pw only ${counter}`,
			items: [{ username: "dan", password: "secret-pass-1" }],
			...extra,
		}),
		"list",
	);
};
const makeHost = async (domain, body) =>
	created(
		await admin.post("/nginx/proxy-hosts", {
			domain_names: [domain],
			forward_scheme: "http",
			forward_host: "10.0.0.9",
			forward_port: 8080,
			...body,
		}),
		"host",
	);
const hostConf = async (domain) => {
	const hosts = (await admin.get("/nginx/proxy-hosts")).body;
	const found = hosts.find((h) => h.domain_names.includes(domain));
	return readFile(path.join(api.root, `data/nginx/proxy_host/${found.id}.conf`), "utf8");
};
// every line of every access file the config names
const authFileLines = async (text) => {
	const lines = [];
	for (const match of text.matchAll(AUTH_FILE)) {
		lines.push(...(await readFile(match.groups.file, "utf8")).split("\n").filter(Boolean));
	}
	return lines;
};
const backup = async (secrets = false) => {
	const extra = secrets ? { passphrase: "a long passphrase 1" } : {};
	const made = need(await admin.post(BASE, { types: TYPES, secrets, keep: true, ...extra }), 200);
	return need(await admin.post(`${BASE}/${made.entry.name}/inspect`, extra), 200).token;
};
const replace = async (token, extra = {}) =>
	need(await admin.post(`${BASE}/restore/${token}`, { types: TYPES, confirm: true, ...extra }), 200);
const merge = async (token) => {
	const plan = need(await admin.post(`${BASE}/restore/${token}/plan`, { mode: "merge", types: TYPES }), 200);
	return need(
		await admin.post(`${BASE}/restore/${token}`, { mode: "merge", types: TYPES, plan_hash: plan.hash }),
		200,
	);
};

it("DB-5: a Replace restore of a backup without secrets keeps a password-only host closed", async () => {
	const list = await makeList();
	await makeHost("closed.example.com", { npmpro_access_list_type: "custom", npmpro_access_list_ids: [list.id] });
	const done = await replace(await backup());
	const lines = await authFileLines(await hostConf("closed.example.com"));
	assert.equal(lines.length, 1, "host is open after the restore");
	assert.match(lines[0], LOCKED_LINE);
	assert.deepEqual(done.lockedAccessLists, [{ id: list.id, name: list.name, users: ["dan"] }]);
});

it("DB-5: a restore with secrets names no locked list", async () => {
	// the earlier tests left locked lists: they stay locked in a backup with secrets
	for (const host of (await admin.get("/nginx/proxy-hosts")).body)
		need(await admin.delete(`/nginx/proxy-hosts/${host.id}`), 200);
	for (const list of (await admin.get("/nginx/access-lists")).body)
		need(await admin.delete(`/nginx/access-lists/${list.id}`), 200);
	await makeList();
	const done = await replace(await backup(true));
	assert.deepEqual(done.lockedAccessLists, []);
});

it("DB-5: a restore without the access lists part names no locked list", async () => {
	await makeList();
	const token = await backup();
	const done = need(await admin.post(`${BASE}/restore/${token}`, { types: ["proxy_hosts"], confirm: true }), 200);
	assert.deepEqual(done.lockedAccessLists, []);
});

it("DB-5: a merge of a list without secrets keeps the host closed", async () => {
	const list = await makeList();
	const host = await makeHost("merged.example.com", {
		npmpro_access_list_type: "custom",
		npmpro_access_list_ids: [list.id],
	});
	const token = await backup();
	need(await admin.delete(`/nginx/proxy-hosts/${host.id}`), 200);
	need(await admin.delete(`/nginx/access-lists/${list.id}`), 200);
	const done = await merge(token);
	const lines = await authFileLines(await hostConf("merged.example.com"));
	assert.equal(lines.length, 1, "host is open after the merge");
	assert.match(lines[0], LOCKED_LINE);
	const [added] = done.lockedAccessLists;
	assert.equal(done.lockedAccessLists.length, 1);
	assert.deepEqual(added, { id: added.id, name: list.name, users: ["dan"] });
});

it("DB-5: a list on a custom location only keeps that location closed", async () => {
	const list = await makeList();
	await makeHost("loc.example.com", {
		locations: [
			{
				path: "/inner",
				forward_scheme: "http",
				forward_host: "10.0.0.2",
				forward_port: 80,
				npmpro_access_list_type: "custom",
				npmpro_access_list_ids: [list.id],
			},
		],
	});
	await replace(await backup());
	const text = await hostConf("loc.example.com");
	// the block of the location: from its line to the next location (or the end)
	const start = text.indexOf('location "/inner" {');
	const next = text.indexOf("\n    location ", start + 1);
	const block = text.slice(start, next > 0 ? next : undefined);
	assert.ok(start > 0, "the custom location is rendered");
	assert.match(block, AUTH_BASIC);
	assert.equal(text.slice(0, start).includes("auth_basic_user_file"), false, "the root location stays open");
	const lines = await authFileLines(block);
	assert.equal(lines.length, 1);
	assert.match(lines[0], LOCKED_LINE);
});

it("DB-5: satisfy any with an allow rule keeps auth_basic and the rule", async () => {
	const list = await makeList({ satisfy_any: true, clients: [{ address: "10.0.0.0/8", directive: "allow" }] });
	await makeHost("any.example.com", { npmpro_access_list_type: "custom", npmpro_access_list_ids: [list.id] });
	await replace(await backup());
	const text = await hostConf("any.example.com");
	const lines = await authFileLines(text);
	assert.match(text, AUTH_BASIC);
	assert.match(text, ALLOW_RULE);
	assert.match(text, SATISFY_ANY);
	assert.equal(lines.length, 1);
	assert.match(lines[0], LOCKED_LINE);
});
