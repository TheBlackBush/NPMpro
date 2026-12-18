import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

// A backup without secrets blanks the passwords of an access list; the host must stay closed (DB-5).

const BASE = "/backups";
const TYPES = ["proxy_hosts", "access_lists"];
const LOCKED_LINE = /^dan:\$2[aby]\$05\$/u;
let api;
let admin;
let counter = 0;
before(async () => {
	api = await startApi({});
	admin = await api.admin();
});
after(() => api?.stop());

const makeList = async (extra = {}) => {
	counter += 1;
	const list = await admin.post("/nginx/access-lists", {
		name: `pw only ${counter}`,
		items: [{ username: "dan", password: "secret-pass-1" }],
		...extra,
	});
	assert.equal(list.status, 201, list.text);
	return list.body;
};
const makeHost = async (domain, body) => {
	const host = await admin.post("/nginx/proxy-hosts", {
		domain_names: [domain],
		forward_scheme: "http",
		forward_host: "10.0.0.9",
		forward_port: 8080,
		...body,
	});
	assert.equal(host.status, 201, host.text);
	return host.body;
};
const hostConf = async (domain) => {
	const hosts = (await admin.get("/nginx/proxy-hosts")).body;
	const found = hosts.find((h) => h.domain_names.includes(domain));
	return readFile(path.join(api.root, `data/nginx/proxy_host/${found.id}.conf`), "utf8");
};
const authFileLines = async (text) => {
	const files = [...text.matchAll(/auth_basic_user_file\s+(\S+);/gu)].map((m) => m[1]);
	assert.ok(files.length > 0, "host is open after the restore");
	const lines = [];
	for (const file of files) {
		const content = await readFile(file, "utf8");
		lines.push(...content.split("\n").filter(Boolean));
	}
	return lines;
};
const assertLocked = async (text) => {
	for (const line of await authFileLines(text)) assert.match(line, LOCKED_LINE);
};
const backup = async () => {
	const made = await admin.post(BASE, { types: TYPES, secrets: false, keep: true });
	assert.equal(made.status, 200, made.text);
	const insp = await admin.post(`${BASE}/${made.body.entry.name}/inspect`, {});
	assert.equal(insp.status, 200, insp.text);
	return insp.body.token;
};
const replace = async (token) => {
	const done = await admin.post(`${BASE}/restore/${token}`, { types: TYPES, confirm: true });
	assert.equal(done.status, 200, done.text);
};
const merge = async (token) => {
	const plan = await admin.post(`${BASE}/restore/${token}/plan`, { mode: "merge", types: TYPES });
	assert.equal(plan.status, 200, plan.text);
	const done = await admin.post(`${BASE}/restore/${token}`, {
		mode: "merge",
		types: TYPES,
		plan_hash: plan.body.hash,
	});
	assert.equal(done.status, 200, done.text);
};
const removeAll = async (host, list) => {
	assert.equal((await admin.delete(`/nginx/proxy-hosts/${host.id}`)).status, 200);
	assert.equal((await admin.delete(`/nginx/access-lists/${list.id}`)).status, 200);
};

it("DB-5: a Replace restore of a backup without secrets keeps a password-only host closed", async () => {
	const list = await makeList();
	await makeHost("closed.example.com", { npmpro_access_list_type: "custom", npmpro_access_list_ids: [list.id] });
	const token = await backup();
	await replace(token);
	await assertLocked(await hostConf("closed.example.com"));
});

it("DB-5: a merge of a list without secrets keeps the host closed", async () => {
	const list = await makeList();
	const host = await makeHost("merged.example.com", {
		npmpro_access_list_type: "custom",
		npmpro_access_list_ids: [list.id],
	});
	const token = await backup();
	await removeAll(host, list);
	await merge(token);
	await assertLocked(await hostConf("merged.example.com"));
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
	const token = await backup();
	await replace(token);
	const text = await hostConf("loc.example.com");
	assert.match(text, /location "\/inner" \{[^}]*auth_basic /u);
	await assertLocked(text);
});

it("DB-5: satisfy any with an allow rule keeps auth_basic and the rule", async () => {
	const list = await makeList({ satisfy_any: true, clients: [{ address: "10.0.0.0/8", directive: "allow" }] });
	await makeHost("any.example.com", { npmpro_access_list_type: "custom", npmpro_access_list_ids: [list.id] });
	const token = await backup();
	await replace(token);
	const text = await hostConf("any.example.com");
	assert.match(text, /auth_basic /u);
	assert.match(text, /allow 10\.0\.0\.0\/8;/u);
	assert.match(text, /satisfy any;/u);
	await assertLocked(text);
});
