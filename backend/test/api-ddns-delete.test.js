import assert from "node:assert/strict";
import { after, afterEach, before, it } from "node:test";
import { startApi } from "./support/api.js";

const RECORDS = "/nginx/ddns-records";
const CF = "https://api.cloudflare.com";
const TOKEN = "cf-token-SECRET-delete-1234567890";
const PUBLIC_IP = "81.2.69.160";
const OTHER_IP = "81.2.69.100";
const IPV6 = "2001:db8::1";
const ID_OF = { A: "a".repeat(32), AAAA: "b".repeat(32) };
const ZONE_LOOKUP = /^\/client\/v4\/zones\?name=/u;
const RECORD_LOOKUP = /^\/client\/v4\/zones\/zone1\/dns_records\?/u;
const json = { headers: { "content-type": "application/json" } };
const SLOW_MS = 150;

let api;
let admin;
let firstUpdates;
let recordLock;
let ddnsStore;
let dnsCredentialModel;
let credentials = 0;
let shared = null;
const calls = [];
const cloudflare = { remote: { A: null, AAAA: null }, failDelete: new Set() };

const makeCredential = async () => {
	credentials += 1;
	const made = await admin.post("/nginx/dns-credentials", {
		name: `Delete credential ${credentials}`,
		provider: "cloudflare",
		fields: [{ key: "dns_cloudflare_api_token", value: TOKEN }],
	});
	await admin.post("/nginx/dns-domains", { dns_credential_id: made.body.id, names: ["example.com"] });
	return made.body;
};
const read = async (id) => (await admin.get(`${RECORDS}/${id}`)).body;
const until = async (check) => {
	for (let i = 0; i < 250; i += 1) {
		if (await check()) return;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error("the condition never came true");
};
// a record whose first update ran: the A at the provider is the one NPMpro wrote
const ready = async (name = "home.example.com") => {
	shared ??= await makeCredential();
	const made = shared;
	const done = await admin.post(RECORDS, { name, dns_credential_id: made.id });
	if (done.status !== 201) throw new Error(`record create answered ${done.status}: ${done.text}`);
	await until(async () => (await read(done.body.id)).updating === false);
	const record = await read(done.body.id);
	if (record.last_ipv4 !== PUBLIC_IP) throw new Error(`the first update did not write: ${JSON.stringify(record)}`);
	calls.length = 0;
	return record;
};
const del = (id, query = "?at_provider=true", session = admin) => session.delete(`${RECORDS}/${id}${query}`);
const rowOf = (id) => api.db("npmpro_ddns_record").where({ id }).first();
const historyOf = (id) => api.db("npmpro_ddns_history").where({ ddns_record_id: id });
const audits = (action) => api.db("audit_log").where({ object_type: "ddns-record", action }).orderBy("id", "desc");

before(async () => {
	api = await startApi({
		env: { DDNS_IPV4_SERVICES: "https://ip1.test https://ip2.test", DDNS_COOLDOWN: "10m" },
	});
	({ firstUpdates } = await import("../internal/ddns.js"));
	({ recordLock, ddnsStore } = await import("../internal/ddns-record.js"));
	({ default: dnsCredentialModel } = await import("../models/dns_credential.js"));
	admin = await api.admin();
	api.outside.dns.set("ip1.test", "198.51.100.50");
	api.outside.dns.set("ip2.test", "198.51.100.51");
	api.outside.dns.set("api.cloudflare.com", "198.51.100.20");
	for (const host of ["ip1.test", "ip2.test"]) {
		api.outside.http
			.get(`https://${host}`)
			.intercept({ path: "/", method: "GET" })
			.reply(() => ({ statusCode: 200, data: `${PUBLIC_IP}\n` }))
			.persist();
	}
	const pool = api.outside.http.get(CF);
	pool.intercept({ path: ZONE_LOOKUP, method: "GET" })
		.reply(() => ({ statusCode: 200, data: { success: true, result: [{ id: "zone1" }] }, responseOptions: json }))
		.delay(SLOW_MS)
		.persist();
	pool.intercept({ path: RECORD_LOOKUP, method: "GET" })
		.reply((options) => {
			const query = new URL(options.path, CF).searchParams;
			const type = query.get("type");
			const name = query.get("name.exact") ?? "home.example.com";
			calls.push(`GET ${type}`);
			const value = cloudflare.remote[type] ?? null;
			const result =
				value === null ? [] : [{ id: ID_OF[type], type, name, content: value, ttl: 1, proxied: false }];
			return { statusCode: 200, data: { success: true, result }, responseOptions: json };
		})
		.persist();
	pool.intercept({ path: "/client/v4/zones/zone1/dns_records", method: "POST" })
		.reply((options) => {
			const body = JSON.parse(options.body);
			calls.push(`POST ${body.type}`);
			cloudflare.remote[body.type] = body.content;
			return {
				statusCode: 200,
				data: { success: true, result: { id: ID_OF[body.type] } },
				responseOptions: json,
			};
		})
		.persist();
	for (const [type, id] of Object.entries(ID_OF)) {
		pool.intercept({ path: `/client/v4/zones/zone1/dns_records/${id}`, method: "PATCH" })
			.reply((options) => {
				calls.push(`PATCH ${type}`);
				cloudflare.remote[type] = JSON.parse(options.body).content;
				return { statusCode: 200, data: { success: true, result: { id } }, responseOptions: json };
			})
			.persist();
		pool.intercept({ path: `/client/v4/zones/zone1/dns_records/${id}`, method: "DELETE" })
			.reply(() => {
				calls.push(`DELETE ${type}`);
				if (cloudflare.failDelete.has(type)) {
					return {
						statusCode: 500,
						data: { success: false, errors: [{ code: 1, message: `broken ${TOKEN}` }] },
						responseOptions: json,
					};
				}
				cloudflare.remote[type] = null;
				return { statusCode: 200, data: { success: true, result: { id } }, responseOptions: json };
			})
			.persist();
	}
});
afterEach(async () => {
	await firstUpdates.settled();
	calls.length = 0;
	cloudflare.remote = { A: null, AAAA: null };
	cloudflare.failDelete.clear();
	await api.db("npmpro_ddns_history").del();
	await api.db("npmpro_ddns_record").del();
	await api.db("npmpro_dns_domain").del();
	shared = null;
	await api.db("audit_log").where({ object_type: "ddns-record" }).del();
});
after(() => api?.stop());

it("deletes the A at the provider, then the row and its history, audited without a value", async () => {
	const record = await ready();
	// the delete question reads who made the record and when
	assert.equal(record.origin, "created");
	assert.equal(Number.isNaN(Date.parse(record.origin_on)), false);
	assert.equal((await historyOf(record.id)).length > 0, true);
	const done = await del(record.id);
	assert.equal(done.status, 200, done.text);
	assert.deepEqual(done.body.at_provider, { results: [{ type: "A", outcome: "gone" }] });
	assert.deepEqual(calls, ["GET A", "DELETE A"]);
	assert.equal(cloudflare.remote.A, null);
	assert.equal(await rowOf(record.id), undefined);
	assert.equal((await historyOf(record.id)).length, 0);
	const [entry] = await audits("deleted");
	const meta = JSON.parse(entry.meta);
	assert.deepEqual(meta.at_provider, { asked: true, results: [{ type: "A", outcome: "gone" }] });
	assert.equal(entry.meta.includes(PUBLIC_IP), false);
	assert.equal(entry.meta.includes(TOKEN), false);
});

it("treats a record already gone at the provider as deleted", async () => {
	const record = await ready();
	cloudflare.remote.A = null;
	const done = await del(record.id);
	assert.equal(done.status, 200, done.text);
	assert.deepEqual(calls, ["GET A"]);
	assert.equal(await rowOf(record.id), undefined);
});

it("a plain delete is today's: no provider call, at_provider asked false", async () => {
	const record = await ready();
	const done = await del(record.id, "");
	assert.equal(done.status, 200, done.text);
	assert.equal("at_provider" in done.body, false);
	assert.deepEqual(calls, []);
	assert.equal(cloudflare.remote.A, PUBLIC_IP);
	assert.equal(await rowOf(record.id), undefined);
	const [entry] = await audits("deleted");
	assert.deepEqual(JSON.parse(entry.meta).at_provider, { asked: false });
	const plain = await ready("plain.example.com");
	assert.equal((await del(plain.id, "?at_provider=false")).status, 200);
	assert.deepEqual(calls, []);
});

it("keeps the row disabled and failed when the provider holds another value, never deleting it", async () => {
	const record = await ready();
	cloudflare.remote.A = OTHER_IP;
	const done = await del(record.id);
	assert.equal(done.status, 400, done.text);
	assert.equal(done.body.error.message_i18n, "error.ddns-delete-changed");
	assert.deepEqual(calls, ["GET A"]);
	assert.equal(cloudflare.remote.A, OTHER_IP);
	const kept = await read(record.id);
	assert.equal(kept.enabled, false);
	assert.equal(kept.state, "failed");
	assert.equal(kept.error.includes("another value"), true);
	assert.equal(kept.last_ipv4, PUBLIC_IP);
	// the list shows the kept row as a failed delete with its message, not only as Disabled
	assert.equal(kept.delete_failed, "changed");
	assert.equal(kept.error_i18n, "error.ddns-delete-changed");
	assert.deepEqual(done.body.error.message_values, {
		message: "The record at the provider holds another value now; NPMpro left it there",
		provider: "Cloudflare",
	});
	const [entry] = await audits("delete-failed");
	const meta = JSON.parse(entry.meta);
	assert.equal(meta.at_provider.asked, true);
	assert.deepEqual(meta.at_provider.results, [{ type: "A", outcome: "changed" }]);
	assert.equal(entry.meta.includes(OTHER_IP), false);
	assert.equal((await audits("deleted")).length, 0);
});

it("a failed AAAA delete keeps the row with the A cleared; the next try only does the AAAA", async () => {
	const record = await ready();
	await api.db("npmpro_ddns_record").where({ id: record.id }).update({ last_ipv6: IPV6 });
	cloudflare.remote.AAAA = IPV6;
	cloudflare.failDelete.add("AAAA");
	calls.length = 0;
	const failed = await del(record.id);
	assert.equal(failed.status, 400, failed.text);
	assert.equal(failed.body.error.message_i18n, "error.ddns-delete-failed");
	assert.equal(JSON.stringify(failed.body).includes(TOKEN), false);
	assert.equal(calls.includes("DELETE A"), true);
	assert.equal(cloudflare.remote.A, null);
	const kept = await read(record.id);
	assert.equal(kept.enabled, false);
	assert.equal(kept.state, "failed");
	assert.equal(kept.last_ipv4, null);
	assert.equal(kept.last_ipv6, IPV6);
	assert.equal(JSON.stringify(kept).includes(TOKEN), false);
	assert.equal(kept.delete_failed, "failed");
	assert.equal(kept.error_i18n, "error.ddns-delete-failed");
	assert.equal(typeof kept.error_values.message, "string");
	assert.equal(failed.body.error.message_values.provider, "Cloudflare");
	assert.equal(failed.body.error.message_values.message, kept.error_values.message);
	const [entry] = await audits("delete-failed");
	const meta = JSON.parse(entry.meta);
	assert.deepEqual(meta.at_provider.results, [
		{ type: "A", outcome: "gone" },
		{ type: "AAAA", outcome: "failed" },
	]);
	assert.equal(typeof meta.at_provider.error, "string");
	assert.equal(entry.meta.includes(TOKEN), false);
	assert.equal(entry.meta.includes(IPV6), false);
	cloudflare.failDelete.clear();
	calls.length = 0;
	const again = await del(record.id);
	assert.equal(again.status, 200, again.text);
	assert.deepEqual(calls, ["GET AAAA", "DELETE AAAA"]);
	assert.equal(await rowOf(record.id), undefined);
});

it("a plain delete of a kept row removes it with no provider call", async () => {
	const record = await ready();
	cloudflare.remote.A = OTHER_IP;
	assert.equal((await del(record.id)).status, 400);
	calls.length = 0;
	const forgot = await del(record.id, "");
	assert.equal(forgot.status, 200, forgot.text);
	assert.deepEqual(calls, []);
	assert.equal(await rowOf(record.id), undefined);
});

it("refuses a record of a host, an alias and a provider without delete by the API, calling nothing", async () => {
	const record = await ready();
	await api.db("npmpro_ddns_record").where({ id: record.id }).update({ host_type: "proxy_host", host_id: 1 });
	calls.length = 0;
	const host = await del(record.id);
	assert.equal(host.status, 400, host.text);
	assert.equal(host.body.error.message_i18n, "error.ddns-delete-host-row");
	await api.db("npmpro_ddns_record").where({ id: record.id }).update({ host_type: null, host_id: null });
	await api.db("npmpro_ddns_record").where({ id: record.id }).update({ kind: "alias", target: "lb.example.net" });
	const alias = await del(record.id);
	assert.equal(alias.status, 400, alias.text);
	assert.equal(alias.body.error.message_i18n, "error.ddns-delete-alias");
	await api.db("npmpro_ddns_record").where({ id: record.id }).update({ kind: "address", target: null });
	assert.deepEqual(calls, []);
	assert.equal((await rowOf(record.id)).last_ipv4, PUBLIC_IP);
	assert.equal((await rowOf(record.id)).enabled, 1);
});

it("refuses a preset and a custom HTTP record, calling nothing", async () => {
	const preset = await admin.post(RECORDS, {
		provider: "noip",
		name: "preset.example.com",
		username: "someuser",
		password: "somepassword",
	});
	assert.equal(preset.status, 201, preset.text);
	await firstUpdates.settled();
	const custom = await admin.post(RECORDS, {
		provider: "custom",
		name: "custom.example.com",
		url: "https://dyn.test/u/secret-token-123456",
	});
	assert.equal(custom.status, 201, custom.text);
	await firstUpdates.settled();
	await api.db("npmpro_ddns_record").update({ last_ipv4: PUBLIC_IP });
	for (const row of [preset.body, custom.body]) {
		const refused = await del(row.id);
		assert.equal(refused.status, 400, refused.text);
		assert.equal(refused.body.error.message_i18n, "error.ddns-delete-not-supported");
		assert.equal((await rowOf(row.id)).last_ipv4, PUBLIC_IP);
	}
	assert.deepEqual(calls, []);
});

it("waits for a running update of the record and never lets the engine rewrite after the delete", async () => {
	const record = await ready();
	await api
		.db("npmpro_ddns_record")
		.where({ id: record.id })
		.update({ last_ipv4: OTHER_IP, last_checked_on: null, last_changed_on: null });
	cloudflare.remote.A = OTHER_IP;
	calls.length = 0;
	const update = admin.post(`${RECORDS}/${record.id}/update`);
	// the engine holds the record lock once it reads the record at the provider
	await until(() => calls.includes("GET A"));
	const [deleted, updated] = await Promise.all([del(record.id), update]);
	assert.equal(updated.status, 200, updated.text);
	assert.equal(deleted.status, 200, deleted.text);
	const at = calls.indexOf("DELETE A");
	assert.equal(at > 0, true, calls.join(", "));
	assert.equal(calls.indexOf("PATCH A") >= 0 && calls.indexOf("PATCH A") < at, true, calls.join(", "));
	assert.deepEqual(
		calls.slice(at + 1).filter((call) => call.startsWith("PATCH") || call.startsWith("POST")),
		[],
	);
	assert.equal(cloudflare.remote.A, null);
	assert.equal(await rowOf(record.id), undefined);
});

it("answers 400 for a value that is not true or false, and 403 for a view-only user", async () => {
	const record = await ready();
	const bad = await del(record.id, "?at_provider=yes");
	assert.equal(bad.status, 400, bad.text);
	const viewer = await api.limited({ visibility: "all", certificates: "view" });
	const refused = await del(record.id, "?at_provider=true", viewer);
	assert.equal(refused.status, 403, refused.text);
	assert.deepEqual(calls, []);
	assert.notEqual(await rowOf(record.id), undefined);
});

it("judges the row the lock sees: a row that became an alias while the delete waited is refused, calling nothing", async () => {
	const record = await ready();
	// the delete looks up the credential only after its checks before the lock passed: from then on it waits
	const knex = dnsCredentialModel.knex();
	let passed;
	const checked = new Promise((resolve) => {
		passed = (query) => {
			if (query.sql.startsWith("select") && query.sql.includes("from `npmpro_dns_credential`")) resolve();
		};
	});
	knex.on("query", passed);
	let sent;
	try {
		await recordLock(record.id, async () => {
			sent = del(record.id);
			await checked;
			await api
				.db("npmpro_ddns_record")
				.where({ id: record.id })
				.update({ kind: "alias", target: "lb.example.net" });
		});
	} finally {
		knex.off("query", passed);
	}
	const refused = await sent;
	assert.equal(refused.status, 400, refused.text);
	assert.equal(refused.body.error.message_i18n, "error.ddns-delete-alias");
	assert.deepEqual(calls, []);
	assert.equal((await rowOf(record.id)).last_ipv4, PUBLIC_IP);
});

it("keeps the results and the row, disabled, when saving a cleared address fails after the provider deleted it", async () => {
	const record = await ready();
	const save = ddnsStore.saveRecord;
	ddnsStore.saveRecord = (id, patch) =>
		"last_ipv4" in patch && patch.last_ipv4 === null ? Promise.reject(new Error("disk full")) : save(id, patch);
	let failed;
	try {
		failed = await del(record.id);
	} finally {
		ddnsStore.saveRecord = save;
	}
	assert.equal(failed.status, 400, failed.text);
	assert.equal(failed.body.error.message_i18n, "error.ddns-delete-not-finished");
	assert.equal(failed.body.error.message.includes("credential"), false);
	assert.deepEqual(calls, ["GET A", "DELETE A"]);
	const kept = await read(record.id);
	assert.equal(kept.enabled, false);
	assert.equal(kept.state, "failed");
	const [entry] = await audits("delete-failed");
	assert.deepEqual(JSON.parse(entry.meta).at_provider.results, [{ type: "A", outcome: "gone" }]);
});

it("a kept row drops the old error keys and shows the delete's; enabling it again ends the failed delete", async () => {
	const record = await ready();
	const stale = { error_i18n: "error.ddns-cooldown", error_values: { next_write_on: "2026-11-30T10:00:00.000Z" } };
	await api
		.db("npmpro_ddns_record")
		.where({ id: record.id })
		.update({ meta: JSON.stringify({ ...stale, note_i18n: "ddns.note.proxied" }) });
	cloudflare.remote.A = OTHER_IP;
	assert.equal((await del(record.id)).status, 400);
	const kept = await read(record.id);
	assert.equal(kept.error_i18n, "error.ddns-delete-changed");
	assert.equal(kept.error_values, null);
	assert.equal(kept.note_i18n, null);
	const on = await admin.put(`${RECORDS}/${record.id}`, { enabled: true });
	assert.equal(on.status, 200, on.text);
	assert.equal(on.body.delete_failed, null);
	await firstUpdates.settled();
});

it("deletes an adopted record and one of unknown origin at the provider: only the value NPMpro last wrote", async () => {
	for (const [name, origin] of [
		["adopted.example.com", "adopted"],
		["unknown.example.com", null],
	]) {
		const record = await ready(name);
		await api.db("npmpro_ddns_record").where({ id: record.id }).update({ origin });
		assert.equal((await read(record.id)).origin, origin);
		const done = await del(record.id);
		assert.equal(done.status, 200, done.text);
		assert.deepEqual(done.body.at_provider, { results: [{ type: "A", outcome: "gone" }] });
		assert.deepEqual(calls, ["GET A", "DELETE A"], name);
		assert.equal(await rowOf(record.id), undefined);
		calls.length = 0;
	}
});

it("a record that never wrote goes with no provider call and without opening the credential", async () => {
	shared ??= await makeCredential();
	const made = await admin.post(RECORDS, { name: "never.example.com", dns_credential_id: shared.id, enabled: false });
	assert.equal(made.status, 201, made.text);
	const open = ddnsStore.openCredential;
	let opened = 0;
	ddnsStore.openCredential = (row) => {
		opened += 1;
		return open(row);
	};
	let done;
	try {
		done = await del(made.body.id);
	} finally {
		ddnsStore.openCredential = open;
	}
	assert.equal(done.status, 200, done.text);
	assert.deepEqual(done.body.at_provider, { results: [] });
	assert.equal(opened, 0);
	assert.deepEqual(calls, []);
	assert.equal(await rowOf(made.body.id), undefined);
});

it("a credential that cannot be opened keeps the row, disabled, with its own message and no provider call", async () => {
	const record = await ready();
	const open = ddnsStore.openCredential;
	ddnsStore.openCredential = () => Promise.reject(new Error(`sealed box broken ${TOKEN}`));
	let failed;
	try {
		failed = await del(record.id);
	} finally {
		ddnsStore.openCredential = open;
	}
	assert.equal(failed.status, 400, failed.text);
	assert.equal(failed.body.error.message_i18n, "error.ddns-delete-credential");
	assert.equal(failed.text.includes(TOKEN), false);
	assert.deepEqual(calls, []);
	const kept = await read(record.id);
	assert.equal(kept.enabled, false);
	assert.equal(kept.state, "failed");
	assert.equal(kept.delete_failed, "failed");
	assert.equal(kept.error_i18n, "error.ddns-delete-credential");
	assert.equal(kept.last_ipv4, PUBLIC_IP);
	const [entry] = await audits("delete-failed");
	assert.equal(JSON.parse(entry.meta).at_provider.error, "error.ddns-delete-credential");
});
