import assert from "node:assert/strict";
import { after, afterEach, before, it } from "node:test";
import { generateApiToken } from "../lib/api-token.js";
import { startApi } from "./support/api.js";

// The host record option through the API: a host's ticked names get their record at the provider (Cloudflare through
// the MockAgent, a stateful fake with every call counted), the host always saves and answers at once, and a host
// without the option never reaches the provider.

const CF = "https://api.cloudflare.com";
const TOKEN = "cf-token-host-records-SECRET-1234567890";
const PUBLIC_IP = "81.2.69.160";
const ZONE_ID = "0000000000000000000000000000a1d1";
const ZONE_PATH = `/client/v4/zones/${ZONE_ID}/dns_records`;
const SKIP = "(?:slow|read500)-";
const READ = new RegExp(`^${ZONE_PATH}\\?(?!.*name\\.exact=${SKIP})`, "u");
const SLOW_READ = new RegExp(`^${ZONE_PATH}\\?.*name\\.exact=slow-`, "u");
const FAILING_READ = new RegExp(`^${ZONE_PATH}\\?.*name\\.exact=read500-`, "u");
const json = { headers: { "content-type": "application/json" } };

let api;
let admin;
let idle;
let hosts = 0;
let credentials = 0;
let nextId = 0;
let ipHits = 0;
// the fake Cloudflare: records by "name|type", and every call after the zone lookup
const cf = { records: new Map(), calls: [], zoneLookups: 0, failDeletes: true, multi: new Set() };

const callsOf = (method, name) =>
	cf.calls.filter((call) => call.method === method && (name === undefined || call.name === name));
const setRecord = (name, type, content) => {
	nextId += 1;
	const id = nextId.toString(16).padStart(32, "0");
	cf.records.set(`${name}|${type}`, { id, type, name, content, ttl: 120, proxied: false });
	return id;
};
const answer = (result) => ({ statusCode: 200, data: { success: true, result }, responseOptions: json });
const failure = (statusCode) => ({
	statusCode,
	data: { success: false, errors: [{ code: 7003, message: `HTTP ${statusCode} ${TOKEN}` }] },
	responseOptions: json,
});
const TIMEOUT_CREATE = /"name":"timeout-/u;
const ZONE_LOOKUP = /^\/client\/v4\/zones\?name=/u;
const recordOfId = (id) => [...cf.records.values()].find((found) => found.id === id);

const mockCloudflare = () => {
	const pool = api.outside.http.get(CF);
	pool.intercept({ path: ZONE_LOOKUP, method: "GET" })
		.reply(() => {
			cf.zoneLookups += 1;
			return answer([{ id: ZONE_ID }]);
		})
		.persist();
	const reader = () => (options) => {
		const query = new URL(options.path, CF).searchParams;
		const name = decodeURIComponent(query.get("name.exact"));
		const type = query.get("type");
		cf.calls.push({ method: "GET", name, type });
		const found = cf.records.get(`${name}|${type}`);
		if (found && type === "A" && cf.multi.has(name)) {
			return answer([found, { ...found, id: "f".repeat(32), content: "192.0.2.11" }]);
		}
		return answer(found ? [found] : []);
	};
	pool.intercept({ path: FAILING_READ, method: "GET" })
		.reply((options) => {
			cf.calls.push({
				method: "GET",
				name: decodeURIComponent(new URL(options.path, CF).searchParams.get("name.exact")),
			});
			return failure(500);
		})
		.persist();
	pool.intercept({ path: SLOW_READ, method: "GET" }).reply(reader()).delay(500).persist();
	pool.intercept({ path: READ, method: "GET" }).reply(reader()).persist();
	// a create for a name starting timeout- never answers in time (the provider call's own error)
	pool.intercept({ path: ZONE_PATH, method: "POST", body: TIMEOUT_CREATE })
		.replyWithError(Object.assign(new Error("timed out"), { name: "TimeoutError" }))
		.persist();
	pool.intercept({ path: ZONE_PATH, method: "POST" })
		.reply((options) => {
			const body = JSON.parse(options.body);
			cf.calls.push({ method: "POST", name: body.name, body });
			if (body.name.startsWith("post500-")) return failure(500);
			if (body.name.startsWith("post429-")) return failure(429);
			const id = setRecord(body.name, body.type, body.content);
			cf.records.get(`${body.name}|${body.type}`).ttl = body.ttl;
			return answer({ id });
		})
		.persist();
	pool.intercept({ path: new RegExp(`^${ZONE_PATH}/[0-9a-f]{32}$`, "u"), method: "PATCH" })
		.reply((options) => {
			const id = options.path.split("/").pop();
			const record = recordOfId(id);
			cf.calls.push({ method: "PATCH", name: record?.name, body: JSON.parse(options.body) });
			if (record) record.content = JSON.parse(options.body).content;
			return answer({ id });
		})
		.persist();
	pool.intercept({ path: new RegExp(`^${ZONE_PATH}/[0-9a-f]{32}$`, "u"), method: "DELETE" })
		.reply((options) => {
			const id = options.path.split("/").pop();
			const record = recordOfId(id);
			cf.calls.push({ method: "DELETE", name: record?.name, id });
			if (cf.failDeletes && record?.name.startsWith("del500-")) return failure(500);
			if (record) cf.records.delete(`${record.name}|${record.type}`);
			return answer({ id });
		})
		.persist();
};

const proxyHost = (names, { session = admin, records, extra = {} } = {}) => {
	hosts += 1;
	return session.post("/nginx/proxy-hosts", {
		domain_names: names,
		forward_scheme: "http",
		forward_host: `10.0.8.${hosts}`,
		forward_port: 8080,
		...(records === undefined ? {} : { npmpro_dns_records: records }),
		...extra,
	});
};
const created = async (names, options) => {
	const done = await proxyHost(names, options);
	if (done.status !== 201) throw new Error(`host create answered ${done.status}: ${done.text}`);
	return done.body;
};
const tick = (name, extra = {}) => ({ name, reach_confirmed: true, ...extra });
const settle = async (type, id) => {
	await idle(type, id);
};
const stateOf = (states, name) => states?.find((one) => one.name === name);
const withCredential = async (domain, session = admin) => {
	credentials += 1;
	const made = await session.post("/nginx/dns-credentials", {
		name: `Host record credential ${credentials}`,
		provider: "cloudflare",
		fields: [{ key: "dns_cloudflare_api_token", value: TOKEN }],
	});
	if (made.status !== 201) throw new Error(`credential create answered ${made.status}: ${made.text}`);
	const added = await session.post("/nginx/dns-domains", { dns_credential_id: made.body.id, names: [domain] });
	if (added.status !== 201) throw new Error(`domain create answered ${added.status}: ${added.text}`);
	return made.body;
};
const manager = (overrides = {}) =>
	api.limited({
		visibility: "all",
		proxy_hosts: "manage",
		redirection_hosts: "manage",
		dead_hosts: "manage",
		access_lists: "view",
		certificates: "manage",
		...overrides,
	});
const rowOf = (name) => api.db("npmpro_ddns_record").where({ name }).first();
const auditRows = (action) => api.db("audit_log").where({ object_type: "ddns-record", action }).orderBy("id");
const meta = (row) => JSON.parse(row.meta);
const hostUrl = (id) => `/nginx/proxy-hosts/${id}`;
const everyAnswer = [];
const record = (res) => {
	everyAnswer.push(res.text);
	return res;
};

before(async () => {
	api = await startApi({ env: { DDNS_IPV4_SERVICES: "https://ip1.test https://ip2.test" } });
	admin = await api.admin();
	({
		default: { idle },
	} = await import("../internal/host-dns-record.js"));
	const countHit = () => {
		ipHits += 1;
		return { statusCode: 200, data: `${PUBLIC_IP}\n` };
	};
	for (const [index, name] of ["ip1.test", "ip2.test"].entries()) {
		api.outside.dns.set(name, `198.51.100.${50 + index}`);
		api.outside.http.get(`https://${name}`).intercept({ path: "/", method: "GET" }).reply(countHit).persist();
	}
	api.outside.dns.set("api.cloudflare.com", "198.51.100.20");
	mockCloudflare();
	await withCredential("host-dns.example");
});
afterEach(async () => {
	cf.records.clear();
	cf.calls.length = 0;
	cf.failDeletes = true;
	cf.multi = new Set();
	ipHits = 0;
	await api.db("npmpro_ddns_history").del();
	await api.db("npmpro_ddns_record").del();
});
after(() => api?.stop());

it("creates a ticked name's record after the save, answers at once and audits it", async () => {
	const name = "app.host-dns.example";
	const done = record(await proxyHost([name], { records: [tick(name)] }));
	assert.equal(done.status, 201, done.text);
	// the save did not wait for the provider: its state is pending and nothing was written yet
	assert.equal(stateOf(done.body.npmpro_dns_records, name).state, "pending");
	await settle("proxy_host", done.body.id);
	const posts = callsOf("POST", name);
	assert.equal(posts.length, 1);
	assert.equal(posts[0].body.type, "A");
	assert.equal(posts[0].body.content, PUBLIC_IP);
	assert.equal(posts[0].body.ttl, 300);
	assert.equal(posts[0].body.proxied, false);

	const read = record(await admin.get(hostUrl(done.body.id)));
	const state = stateOf(read.body.npmpro_dns_records, name);
	assert.equal(state.state, "ok");
	assert.equal(state.origin, "created");
	const listed = record(await admin.get("/nginx/proxy-hosts?expand=dns_records"));
	assert.equal(stateOf(listed.body.find((host) => host.id === done.body.id).npmpro_dns_records, name).state, "ok");

	const [firstAudit] = await auditRows("created");
	assert.deepEqual(
		{
			name: meta(firstAudit).name,
			type: meta(firstAudit).host_type,
			id: meta(firstAudit).host_id,
			origin: meta(firstAudit).origin,
		},
		{ name, type: "proxy_host", id: done.body.id, origin: "created" },
	);
});

it("a host with the option off never reaches the provider or the address services", async () => {
	const name = "off.host-dns.example";
	const done = await created([name]);
	assert.equal(done.npmpro_dns_records, undefined);
	const edit = await admin.put(hostUrl(done.id), { domain_names: [name, "off2.host-dns.example"] });
	assert.equal(edit.status, 200, edit.text);
	assert.equal(edit.body.npmpro_dns_records, undefined);
	assert.equal((await admin.post(`${hostUrl(done.id)}/disable`)).status, 200);
	assert.equal((await admin.post(`${hostUrl(done.id)}/enable`)).status, 200);
	assert.equal((await admin.get(hostUrl(done.id))).body.npmpro_dns_records, undefined);
	assert.equal((await admin.delete(hostUrl(done.id))).status, 200);
	for (const type of ["redirection", "dead"]) {
		const base = type === "dead" ? "/nginx/dead-hosts" : "/nginx/redirection-hosts";
		const body =
			type === "dead"
				? { domain_names: [`${type}.host-dns.example`] }
				: {
						domain_names: [`${type}.host-dns.example`],
						forward_scheme: "http",
						forward_domain_name: "x.example",
						forward_http_code: 301,
					};
		const made = await admin.post(base, body);
		assert.equal(made.status, 201, made.text);
		assert.equal((await admin.post(`${base}/${made.body.id}/disable`)).status, 200);
		assert.equal((await admin.post(`${base}/${made.body.id}/enable`)).status, 200);
		assert.equal((await admin.delete(`${base}/${made.body.id}`)).status, 200);
	}
	await idle("proxy_host", done.id);
	assert.deepEqual(cf.calls, []);
	assert.equal(ipHits, 0);
	assert.equal(await api.db("npmpro_ddns_record").whereNotNull("host_type").first(), undefined);
});

it("a name the user did not tick gets no read, write or row", async () => {
	const ticked = "ticked.host-dns.example";
	const left = "left.host-dns.example";
	const done = await created([ticked, left], { records: [tick(ticked)] });
	await settle("proxy_host", done.id);
	assert.equal(callsOf("POST").length, 1);
	assert.deepEqual(
		cf.calls.filter((call) => call.name === left),
		[],
	);
	assert.equal(await rowOf(left), undefined);
	assert.equal(stateOf(done.npmpro_dns_records, left)?.state ?? "off", "off");
	// a later save that leaves the field out changes nothing for the other name either
	const edit = await admin.put(hostUrl(done.id), { npmpro_description: "again" });
	assert.equal(edit.status, 200, edit.text);
	await settle("proxy_host", done.id);
	assert.equal(await rowOf(left), undefined);
	assert.equal(callsOf("POST").length, 1);
});

it("works for redirection and 404 hosts too", async () => {
	for (const [base, body] of [
		[
			"/nginx/redirection-hosts",
			{ forward_scheme: "http", forward_domain_name: "x.example", forward_http_code: 301 },
		],
		["/nginx/dead-hosts", {}],
	]) {
		const name = `${base.includes("dead") ? "dead" : "redir"}.host-dns.example`;
		const made = await admin.post(base, { domain_names: [name], ...body, npmpro_dns_records: [tick(name)] });
		assert.equal(made.status, 201, made.text);
		assert.equal(stateOf(made.body.npmpro_dns_records, name).state, "pending");
		await settle(base.includes("dead") ? "dead_host" : "redirection_host", made.body.id);
		assert.equal(callsOf("POST", name).length, 1);
		const row = await rowOf(name);
		assert.equal(row.host_type, base.includes("dead") ? "dead_host" : "redirection_host");
		const read = await admin.get(`${base}/${made.body.id}`);
		assert.equal(stateOf(read.body.npmpro_dns_records, name).state, "ok");
	}
});

it("a host manager without certificates:manage saves the host, the tick is unavailable and nothing is called", async () => {
	const name = "noright.host-dns.example";
	const user = await manager({ certificates: "view" });
	const done = record(await proxyHost([name], { session: user, records: [tick(name)] }));
	assert.equal(done.status, 201, done.text);
	const state = stateOf(done.body.npmpro_dns_records, name);
	assert.equal(state.state, "unavailable");
	assert.equal(state.reason, "error.host-dns-no-right");
	await settle("proxy_host", done.body.id);
	assert.deepEqual(cf.calls, []);
	assert.equal(await rowOf(name), undefined);
	// the same tick with no certificates section at all
	const hidden = await manager({ certificates: "view" });
	const second = await proxyHost(["noright2.host-dns.example"], {
		session: hidden,
		records: [tick("noright2.host-dns.example")],
	});
	assert.equal(second.status, 201, second.text);
	assert.equal(second.body.npmpro_dns_records[0].reason, "error.host-dns-no-right");
});

it("another owner's credential is never used for the tick, and the host still saves", async () => {
	const name = "other.host-dns.example";
	const user = await api.limited({
		visibility: "user",
		proxy_hosts: "manage",
		access_lists: "view",
		certificates: "manage",
	});
	const done = await proxyHost([name], { session: user, records: [tick(name)] });
	assert.equal(done.status, 201, done.text);
	// the provider side of the check runs in the host's job: the state is read after it
	await settle("proxy_host", done.body.id);
	const read = await user.get(hostUrl(done.body.id));
	assert.equal(stateOf(read.body.npmpro_dns_records, name).state, "unavailable");
	assert.equal(stateOf(read.body.npmpro_dns_records, name).reason, "error.host-dns-no-credential");
	assert.deepEqual(cf.calls, []);
	assert.equal(await rowOf(name), undefined);
	// the user cannot probe the reach of another user's host: 404
	const adminHost = await created(["adminhost.host-dns.example"]);
	const probe = await user.post("/nginx/dns-check/reach", {
		host_type: "proxy_host",
		host_id: adminHost.id,
		name: "adminhost.host-dns.example",
	});
	assert.equal(probe.status, 404, probe.text);
});

it("untick needs the host's manage right only and deletes one record at the provider", async () => {
	const name = "untick.host-dns.example";
	const done = await created([name], { records: [tick(name)] });
	await settle("proxy_host", done.id);
	assert.equal(callsOf("POST").length, 1);
	const hostOnly = await manager({ certificates: "view" });
	const edit = record(await hostOnly.put(hostUrl(done.id), { npmpro_dns_records: [] }));
	assert.equal(edit.status, 200, edit.text);
	await settle("proxy_host", done.id);
	assert.equal(callsOf("DELETE").length, 1);
	assert.equal(callsOf("DELETE")[0].name, name);
	assert.equal(await rowOf(name), undefined);
	const [removed] = await auditRows("removed");
	assert.equal(meta(removed).name, name);
	assert.equal(meta(removed).host_id, done.id);
});

it("disable pauses the row, enable resumes it, delete removes the created record; none of it fails the host", async () => {
	const name = "life.host-dns.example";
	const done = await created([name], { records: [tick(name)] });
	await settle("proxy_host", done.id);
	cf.calls.length = 0;

	const off = record(await admin.post(`${hostUrl(done.id)}/disable`));
	assert.equal(off.status, 200, off.text);
	assert.equal(stateOf(off.body.npmpro_dns_records, name).state, "paused");
	assert.deepEqual(cf.calls, []);
	const paused = await rowOf(name);
	assert.equal(Boolean(paused.enabled), false);
	assert.equal(meta(paused).paused_by_host, true);

	const on = record(await admin.post(`${hostUrl(done.id)}/enable`));
	assert.equal(on.status, 200, on.text);
	assert.equal(stateOf(on.body.npmpro_dns_records, name).state, "pending");
	assert.deepEqual(cf.calls, []);

	const gone = record(await admin.delete(hostUrl(done.id)));
	assert.equal(gone.status, 200, gone.text);
	await settle("proxy_host", done.id);
	assert.equal(callsOf("DELETE").length, 1);
	assert.equal(await rowOf(name), undefined);
});

it("deleting a host keeps an adopted record at the provider", async () => {
	const name = "adopted.host-dns.example";
	setRecord(name, "A", PUBLIC_IP);
	const done = await created([name], { records: [tick(name)] });
	await settle("proxy_host", done.id);
	assert.equal(callsOf("POST").length, 0);
	assert.equal((await rowOf(name)).origin, "adopted");
	assert.equal((await admin.delete(hostUrl(done.id))).status, 200);
	await settle("proxy_host", done.id);
	assert.equal(callsOf("DELETE").length, 0);
	assert.equal(await rowOf(name), undefined);
	assert.ok(cf.records.has(`${name}|A`));
});

it("adopt and leave: a name holding another address waits for the user's choice", async () => {
	const adoptName = "adopt.host-dns.example";
	const leaveName = "leave.host-dns.example";
	setRecord(adoptName, "A", "192.0.2.5");
	setRecord(leaveName, "A", "192.0.2.6");
	const done = await created([adoptName, leaveName], { records: [tick(adoptName), tick(leaveName)] });
	await settle("proxy_host", done.id);
	assert.equal(callsOf("POST").length + callsOf("PATCH").length, 0);
	const read = await admin.get(hostUrl(done.id));
	const exists = stateOf(read.body.npmpro_dns_records, adoptName);
	assert.equal(exists.state, "exists");
	assert.equal(exists.adopt_allowed, true);

	// adopting needs certificates:manage
	const noRight = await manager({ certificates: "view" });
	assert.equal((await noRight.post(`/nginx/ddns-records/${exists.record_id}/adopt`)).status, 403);
	const adopted = record(await admin.post(`/nginx/ddns-records/${exists.record_id}/adopt`));
	assert.equal(adopted.status, 200, adopted.text);
	assert.equal(adopted.body.state, "ok");
	assert.equal(adopted.body.origin, "adopted");
	assert.equal(callsOf("PATCH", adoptName).length, 1);
	assert.equal(cf.records.get(`${adoptName}|A`).content, PUBLIC_IP);

	// leaving needs only the host's manage right, and writes nothing
	const leaveRow = stateOf(read.body.npmpro_dns_records, leaveName);
	const hostOnly = await manager({ certificates: "view" });
	const left = record(await hostOnly.post(`/nginx/ddns-records/${leaveRow.record_id}/leave`));
	assert.equal(left.status, 200, left.text);
	assert.equal(left.body.state, "off");
	assert.equal(await rowOf(leaveName), undefined);
	assert.equal(callsOf("PATCH", leaveName).length, 0);
	assert.equal(cf.records.get(`${leaveName}|A`).content, "192.0.2.6");
	assert.equal((await auditRows("left")).length, 1);
	// a name that holds nothing else cannot be left alone
	const again = await admin.post(`/nginx/ddns-records/${exists.record_id}/leave`);
	assert.equal(again.status, 400, again.text);
});

it("adopt and leave need the host's section, and the row's host to be visible", async () => {
	const name = "section.host-dns.example";
	setRecord(name, "A", "192.0.2.7");
	const done = await created([name], { records: [tick(name)] });
	await settle("proxy_host", done.id);
	const row = await rowOf(name);
	const noHosts = await manager({ proxy_hosts: "view" });
	assert.equal((await noHosts.post(`/nginx/ddns-records/${row.id}/leave`)).status, 403);
	assert.equal((await noHosts.post(`/nginx/ddns-records/${row.id}/adopt`)).status, 403);
	assert.equal(callsOf("PATCH").length, 0);
});

it("an orphan: the delete at the provider fails, then the user deletes it again", async () => {
	const name = "del500-orphan.host-dns.example";
	const done = await created([name], { records: [tick(name)] });
	await settle("proxy_host", done.id);
	const edit = await admin.put(hostUrl(done.id), { npmpro_dns_records: [] });
	assert.equal(edit.status, 200, edit.text);
	await settle("proxy_host", done.id);
	assert.equal(callsOf("DELETE").length, 1);
	const read = await admin.get(hostUrl(done.id));
	const orphan = stateOf(read.body.npmpro_dns_records, name);
	assert.equal(orphan.state, "orphan");
	assert.ok(!JSON.stringify(read.body).includes(TOKEN));

	// not an orphan: refused; a user without certificates:manage: 403
	const noRight = await manager({ certificates: "view" });
	assert.equal((await noRight.post(`/nginx/ddns-records/${orphan.record_id}/remove-at-provider`)).status, 403);
	// the provider takes the delete now
	cf.failDeletes = false;
	const again = record(await admin.post(`/nginx/ddns-records/${orphan.record_id}/remove-at-provider`));
	assert.equal(again.status, 200, again.text);
	assert.equal(again.body.state, "off");
	assert.equal(await rowOf(name), undefined);
	assert.equal(callsOf("DELETE").length, 2);
});

it("remove-at-provider refuses a row that is not an orphan", async () => {
	const name = "plain.host-dns.example";
	const done = await created([name], { records: [tick(name)] });
	await settle("proxy_host", done.id);
	const row = await rowOf(name);
	const refused = await admin.post(`/nginx/ddns-records/${row.id}/remove-at-provider`);
	assert.equal(refused.status, 400, refused.text);
	assert.equal(callsOf("DELETE").length, 0);
});

it("a provider failure never fails the host: a create 500, a read 500, a timeout and a 429 are name states", async () => {
	const cases = [
		["post500-a.host-dns.example", "failed", true],
		["timeout-a.host-dns.example", "failed", true],
		["post429-a.host-dns.example", "failed", true],
		["read500-a.host-dns.example", "failed", false],
	];
	for (const [name, expected, hasRow] of cases) {
		const done = record(await proxyHost([name], { records: [tick(name)] }));
		assert.equal(done.status, 201, `${name}: ${done.text}`);
		await settle("proxy_host", done.body.id);
		const read = record(await admin.get(hostUrl(done.body.id)));
		assert.equal(read.status, 200);
		assert.equal(stateOf(read.body.npmpro_dns_records, name).state, expected, name);
		const row = await rowOf(name);
		assert.equal(row !== undefined, hasRow, name);
		// the engine retries it on its next cycle (a save is an update now: no failure is counted yet)
		assert.deepEqual(row ? [row.state, Boolean(row.error)] : null, hasRow ? ["failed", true] : null, name);
	}
});

it("a save answers before the provider is done", async () => {
	const name = "slow-a.host-dns.example";
	const started = Date.now();
	const done = record(await proxyHost([name], { records: [tick(name)] }));
	assert.equal(done.status, 201, done.text);
	assert.ok(Date.now() - started < 450, "the save did not wait for the 500 ms read");
	assert.equal(stateOf(done.body.npmpro_dns_records, name).state, "pending");
	assert.equal(callsOf("POST").length, 0);
	await settle("proxy_host", done.body.id);
	assert.equal(callsOf("POST", name).length, 1);
	assert.equal(stateOf((await admin.get(hostUrl(done.body.id))).body.npmpro_dns_records, name).state, "ok");
});

it("a managed row is read-only through the record routes", async () => {
	const name = "managed.host-dns.example";
	const done = await created([name], { records: [tick(name)] });
	await settle("proxy_host", done.id);
	const row = await rowOf(name);
	const put = await admin.put(`/nginx/ddns-records/${row.id}`, { enabled: false });
	assert.equal(put.status, 400, put.text);
	assert.equal(put.body.error.message_i18n, "error.ddns-managed-by-host");
	const del = await admin.delete(`/nginx/ddns-records/${row.id}`);
	assert.equal(del.status, 400, del.text);
	const shown = await admin.get(`/nginx/ddns-records/${row.id}`);
	assert.equal(shown.body.host_type, "proxy_host");
	assert.equal(shown.body.host_id, done.id);
	assert.equal(shown.body.origin, "created");
	assert.equal(shown.body.host_label, name);
	// a user who may not view proxy hosts sees the row without the host's name
	const noHosts = await manager({ proxy_hosts: "hidden" });
	const seen = await noHosts.get(`/nginx/ddns-records/${row.id}`);
	assert.equal(seen.status, 200, seen.text);
	assert.equal(seen.body.host_label, null);
});

it("the reach route needs the host type's manage right, a name of the host and a plain name", async () => {
	const name = "reach.host-dns.example";
	const done = await created([name], {
		extra: {
			locations: [
				{
					path: "/.well-known/acme-challenge/",
					forward_scheme: "http",
					forward_host: "10.9.9.9",
					forward_port: 80,
				},
			],
		},
	});
	const probe = (session, body) => session.post("/nginx/dns-check/reach", body);
	const viewer = await manager({ proxy_hosts: "view" });
	assert.equal((await probe(viewer, { host_type: "proxy_host", host_id: done.id, name })).status, 403);
	assert.equal((await probe(admin, { host_type: "proxy_host", host_id: 99_999, name })).status, 404);
	assert.equal(
		(await probe(admin, { host_type: "proxy_host", host_id: done.id, name: "other.host-dns.example" })).status,
		400,
	);
	assert.equal((await probe(admin, { host_type: "proxy_host", name: "*.host-dns.example" })).status, 400);
	assert.equal((await probe(admin, { host_type: "stream", name })).status, 400);
	// a host that overrides the challenge path is not probed
	const overridden = await probe(admin, { host_type: "proxy_host", host_id: done.id, name });
	assert.equal(overridden.status, 200, overridden.text);
	assert.equal(overridden.body.result, "overridden");
});

it("the plan route answers per name, for an unsaved host too, and never names another owner's credential", async () => {
	const plan = (session, body) => record(session.post("/nginx/dns-check/plan", body));
	const free = "free.host-dns.example";
	const taken = "exists.host-dns.example";
	setRecord(taken, "A", "192.0.2.5");
	const answered = await plan(admin, {
		host_type: "proxy_host",
		names: [free, "FREE.host-dns.example", taken, "*.host-dns.example", "nowhere.invalid-zone.test"],
	});
	assert.equal(answered.status, 200, answered.text);
	assert.equal(answered.body.address, PUBLIC_IP);
	assert.equal(answered.body.host_disabled, false);
	assert.deepEqual(
		answered.body.names.map((entry) => entry.name),
		[free, taken, "*.host-dns.example", "nowhere.invalid-zone.test"],
	);
	const [one, existing, wildcard, none] = answered.body.names;
	assert.equal(one.available, true);
	assert.equal(one.zone, "host-dns.example");
	assert.equal(one.ttl, 300);
	assert.equal(one.proxied_allowed, true);
	assert.equal(one.credential.name.startsWith("Host record credential"), true);
	assert.deepEqual(existing.existing, [{ type: "A", values: ["192.0.2.5"] }]);
	assert.equal(wildcard.reason, "error.host-dns-wildcard");
	assert.equal(none.reason, "error.host-dns-no-credential");
	assert.ok(!answered.text.includes(TOKEN));
	// a saved disabled host is reported, an unknown host is a 404
	const host = await created(["off.host-dns.example"]);
	assert.equal((await admin.post(`${hostUrl(host.id)}/disable`)).status, 200);
	const disabled = await plan(admin, { host_type: "proxy_host", host_id: host.id, names: ["off.host-dns.example"] });
	assert.equal(disabled.body.host_disabled, true);
	assert.equal((await plan(admin, { host_type: "proxy_host", host_id: 99_999, names: [free] })).status, 404);
	// the view right of the host type decides, Certificates manage decides the provider side
	const hidden = await manager({ proxy_hosts: "hidden" });
	assert.equal((await plan(hidden, { host_type: "proxy_host", names: [free] })).status, 403);
	const viewer = await manager({ certificates: "view" });
	const noRight = await plan(viewer, { host_type: "proxy_host", names: [free] });
	assert.equal(noRight.status, 200, noRight.text);
	assert.equal(noRight.body.names[0].reason, "error.host-dns-no-right");
	assert.equal(noRight.body.names[0].credential, null);
	// the server's public addresses only for a user who may manage certificates
	assert.equal(noRight.body.address, null);
	assert.equal(noRight.body.ipv6_address, null);
	// another owner's credential is not named to a user who cannot see it
	const user = await api.limited({
		visibility: "user",
		proxy_hosts: "manage",
		access_lists: "view",
		certificates: "manage",
	});
	const other = await plan(user, { host_type: "proxy_host", names: [free] });
	assert.equal(other.status, 200, other.text);
	assert.equal(other.body.names[0].credential, null);
	assert.equal(other.body.names[0].reason, "error.host-dns-no-credential");
	assert.ok(!other.text.includes("Host record credential"));
	// another user's host is a 404
	const adminHost = await created(["plan-adminhost.host-dns.example"]);
	assert.equal((await plan(user, { host_type: "proxy_host", host_id: adminHost.id, names: [free] })).status, 404);
	// nothing was written
	assert.deepEqual(callsOf("POST"), []);
	assert.deepEqual(callsOf("DELETE"), []);
});

it("the plan names the wildcard choice, the take-over of an existing record and the wildcard above an own record", async () => {
	const plan = async (body) => {
		const res = record(await admin.post("/nginx/dns-check/plan", { host_type: "proxy_host", ...body }));
		assert.equal(res.status, 200, res.text);
		return new Map(res.body.names.map((one) => [one.name, one]));
	};
	setRecord("*.wild.host-dns.example", "A", "192.0.2.80");
	setRecord("taken.host-dns.example", "A", "192.0.2.9");
	setRecord("multi.host-dns.example", "A", "192.0.2.10");
	// a second value at the same name: the fake keeps one per name and type, so the multi read is mocked by name
	cf.multi = new Set(["multi.host-dns.example"]);
	const names = await plan({
		names: ["a.wild.host-dns.example", "taken.host-dns.example", "multi.host-dns.example", "free.host-dns.example"],
	});
	const covered = names.get("a.wild.host-dns.example");
	assert.equal(covered.available, false);
	assert.equal(covered.covered_by, "*.wild.host-dns.example");
	assert.equal(covered.own_allowed, true);
	assert.equal(covered.address, PUBLIC_IP);
	assert.equal(covered.on_tick, null);
	assert.deepEqual(
		[names.get("taken.host-dns.example").on_tick, names.get("taken.host-dns.example").adopt_allowed],
		["exists", true],
	);
	assert.deepEqual(
		[names.get("multi.host-dns.example").on_tick, names.get("multi.host-dns.example").adopt_allowed],
		["exists", false],
	);
	assert.deepEqual(
		[names.get("free.host-dns.example").on_tick, names.get("free.host-dns.example").adopt_allowed],
		["create", null],
	);
	for (const one of names.values()) assert.equal(one.wildcard_above, null);
	assert.deepEqual(callsOf("DELETE"), []);
});

it("a manual Dynamic DNS wildcard: visible it allows the choice, another owner's does not, a manual record at the name never does", async () => {
	const ddns = (session, body) => session.post("/nginx/ddns-records", body);
	const credential = (await admin.get("/nginx/dns-credentials")).body[0];
	const made = await ddns(admin, { name: "*.dd.host-dns.example", dns_credential_id: credential.id });
	assert.equal(made.status, 201, made.text);
	const kept = await ddns(admin, { name: "kept.host-dns.example", dns_credential_id: credential.id });
	assert.equal(kept.status, 201, kept.text);
	const answered = await admin.post("/nginx/dns-check/plan", {
		host_type: "proxy_host",
		names: ["a.dd.host-dns.example", "kept.host-dns.example"],
	});
	const [wild, manual] = answered.body.names;
	assert.equal(wild.covered_by, "*.dd.host-dns.example");
	assert.equal(wild.own_allowed, true);
	assert.equal(manual.reason, "host-dns.covered-by-record");
	assert.equal(manual.own_allowed, false);
	// a user who sees only their own records: the admin's wildcard is "another record", no choice
	const user = await api.limited({
		visibility: "user",
		proxy_hosts: "manage",
		access_lists: "view",
		certificates: "manage",
	});
	// the user's own credential for the zone, so the plan gets as far as the wildcard
	await withCredential("dd.host-dns.example", user);
	const other = await user.post("/nginx/dns-check/plan", {
		host_type: "proxy_host",
		names: ["a.dd.host-dns.example"],
	});
	assert.equal(other.body.names[0].reason, "host-dns.covered-by-other");
	assert.equal(other.body.names[0].covered_by, null);
	assert.equal(other.body.names[0].own_allowed, false);
});

it("no token in any answer, audit entry or history row", async () => {
	const joined = everyAnswer.join("\n");
	assert.ok(!joined.includes(TOKEN));
	const audits = await api.db("audit_log").select("meta");
	assert.ok(!audits.some((row) => String(row.meta).includes(TOKEN)));
	const history = await api.db("npmpro_ddns_history").select();
	assert.ok(!JSON.stringify(history).includes(TOKEN));
	const rows = await api.db("npmpro_ddns_record").select("error", "meta");
	assert.ok(!JSON.stringify(rows).includes(TOKEN));
});

it("a stream never reaches the host record service", async () => {
	const { default: service } = await import("../internal/host-dns-record.js");
	const methods = ["applyHost", "onDisable", "onEnable", "onDelete", "statesOf", "statesOfMany"];
	const originals = Object.fromEntries(methods.map((method) => [method, service[method]]));
	const seen = [];
	for (const method of methods) {
		service[method] = (...args) => {
			seen.push(method);
			return originals[method](...args);
		};
	}
	try {
		const made = await admin.post("/nginx/streams", {
			incoming_port: 9391,
			forwarding_host: "10.0.0.5",
			forwarding_port: 22,
			tcp_forwarding: true,
			udp_forwarding: false,
		});
		assert.equal(made.status, 201, made.text);
		const url = `/nginx/streams/${made.body.id}`;
		assert.equal((await admin.put(url, { forwarding_port: 23 })).status, 200);
		assert.equal((await admin.post(`${url}/disable`)).status, 200);
		assert.equal((await admin.post(`${url}/enable`)).status, 200);
		assert.equal((await admin.get(url)).status, 200);
		assert.equal((await admin.get("/nginx/streams")).status, 200);
		assert.equal((await admin.delete(url)).status, 200);
	} finally {
		Object.assign(service, originals);
	}
	assert.deepEqual(seen, []);
});

it("a tick for a name that is not the host's is a 400 and the host is not saved", async () => {
	const stranger = { name: "stranger.host-dns.example" };
	const made = await proxyHost(["real.host-dns.example"], { records: [tick(stranger.name)] });
	assert.equal(made.status, 400, made.text);
	assert.equal(made.body.error.message_i18n, "error.host-dns-name-not-host");
	assert.equal(made.body.error.message_values?.name ?? made.body.error.values?.name, stranger.name);
	const host = await created(["real2.host-dns.example"]);
	const edit = await admin.put(hostUrl(host.id), { npmpro_dns_records: [tick(stranger.name)] });
	assert.equal(edit.status, 400, edit.text);
	// a rename that drops the ticked name in the same request is refused too
	const ticked = await created(["keep.host-dns.example"], { records: [tick("keep.host-dns.example")] });
	await settle("proxy_host", ticked.id);
	const rename = await admin.put(hostUrl(ticked.id), {
		domain_names: ["renamed.host-dns.example"],
		npmpro_dns_records: [tick("keep.host-dns.example")],
	});
	assert.equal(rename.status, 400, rename.text);
	assert.equal((await admin.get(hostUrl(ticked.id))).body.domain_names[0], "keep.host-dns.example");
	assert.deepEqual(
		callsOf("POST").map((call) => call.name),
		["keep.host-dns.example"],
	);
});

it("the list's expand=dns_records reads the rows of all hosts in one query", async () => {
	const { managedRows } = await import("../internal/ddns-record.js");
	const names = ["list1", "list2", "list3"].map((label) => `${label}.host-dns.example`);
	const hostsMade = [];
	for (const name of names) hostsMade.push(await created([name], { records: [tick(name)] }));
	for (const host of hostsMade) await settle("proxy_host", host.id);
	const counts = { one: 0, many: 0 };
	const { ofHost, ofHosts } = managedRows;
	managedRows.ofHost = (...args) => {
		counts.one += 1;
		return ofHost(...args);
	};
	managedRows.ofHosts = (...args) => {
		counts.many += 1;
		return ofHosts(...args);
	};
	let listed;
	try {
		listed = await admin.get("/nginx/proxy-hosts?expand=dns_records");
	} finally {
		Object.assign(managedRows, { ofHost, ofHosts });
	}
	assert.equal(listed.status, 200, listed.text);
	assert.deepEqual(counts, { one: 0, many: 1 });
	for (const name of names) {
		const host = listed.body.find((entry) => entry.domain_names.includes(name));
		assert.equal(stateOf(host.npmpro_dns_records, name).state, "ok");
	}
});

it("101 names: the request field and the plan route both refuse them, and nothing is saved", async () => {
	const names = Array.from({ length: 101 }, (_, index) => `many${index}.host-dns.example`);
	const hostsBefore = await api.db("proxy_host").count({ count: "*" });
	const made = await proxyHost(names.slice(0, 1), { records: names.map((name) => tick(name)) });
	assert.equal(made.status, 400, made.text);
	assert.deepEqual(await api.db("proxy_host").count({ count: "*" }), hostsBefore);
	const plan = await admin.post("/nginx/dns-check/plan", { host_type: "proxy_host", names });
	assert.equal(plan.status, 400, plan.text);
	assert.deepEqual(cf.calls, []);
});

it("the plan route writes nothing: no row, no audit entry, no history and no provider write", async () => {
	const name = "plan-only.host-dns.example";
	const audits = async () => Number((await api.db("audit_log").count({ count: "*" }))[0].count);
	const auditsBefore = await audits();
	const answered = await admin.post("/nginx/dns-check/plan", { host_type: "proxy_host", names: [name] });
	assert.equal(answered.status, 200, answered.text);
	assert.equal(answered.body.names[0].available, true);
	assert.equal(await api.db("npmpro_ddns_record").first(), undefined);
	assert.equal(await api.db("npmpro_ddns_history").first(), undefined);
	assert.equal(await audits(), auditsBefore);
	assert.deepEqual(
		cf.calls.filter((call) => call.method !== "GET"),
		[],
	);
});

it("a host delete with a credential that cannot be opened leaves an orphan the user can forget", async () => {
	const name = "sealed.host-dns.example";
	const host = await created([name], { records: [tick(name)] });
	await settle("proxy_host", host.id);
	assert.equal((await rowOf(name)).state, "ok");
	const row = await rowOf(name);
	const credential = await api.db("npmpro_dns_credential").where({ id: row.dns_credential_id }).first();
	// the stored values are sealed under another key now: they cannot be opened
	await api.db("npmpro_dns_credential").where({ id: credential.id }).update({ values: "not-a-sealed-value" });
	try {
		assert.equal((await admin.delete(hostUrl(host.id))).status, 200);
		await settle("proxy_host", host.id);
		const left = await rowOf(name);
		assert.equal(meta(left).orphan, true);
		assert.equal(left.enabled, 0);
		assert.deepEqual(callsOf("DELETE", name), []);
		// Forget: the row goes, the provider is not called
		const forgot = await admin.delete(`/nginx/ddns-records/${left.id}`);
		assert.equal(forgot.status, 200, forgot.text);
		assert.equal(await rowOf(name), undefined);
	} finally {
		await api.db("npmpro_dns_credential").where({ id: credential.id }).update({ values: credential.values });
	}
});

it("a new host: the wildcard by default makes no row, Own record makes a created row and leaves the wildcard", async () => {
	setRecord("*.nw.host-dns.example", "A", "192.0.2.80");
	const wildcardDefault = await created(["a.nw.host-dns.example"], { records: [] });
	await settle("proxy_host", wildcardDefault.id);
	assert.equal(await rowOf("a.nw.host-dns.example"), undefined);
	assert.deepEqual(callsOf("POST"), []);
	const own = await created(["b.nw.host-dns.example"], {
		records: [tick("b.nw.host-dns.example", { mode: "own_record" })],
	});
	await settle("proxy_host", own.id);
	const row = await rowOf("b.nw.host-dns.example");
	assert.equal(row.origin, "created");
	assert.equal(callsOf("POST", "b.nw.host-dns.example").length, 1);
	assert.equal(cf.records.get("*.nw.host-dns.example|A").content, "192.0.2.80");
	// without mode the same tick stays covered, as on develop
	const plain = await created(["c.nw.host-dns.example"], { records: [tick("c.nw.host-dns.example")] });
	assert.equal(stateOf(plain.npmpro_dns_records, "c.nw.host-dns.example").state, "pending");
	await settle("proxy_host", plain.id);
	const shown = await admin.get(`${hostUrl(plain.id)}?expand=dns_records`);
	assert.equal(stateOf(shown.body.npmpro_dns_records, "c.nw.host-dns.example").state, "covered");
	assert.equal(await rowOf("c.nw.host-dns.example"), undefined);
});

it("Convert to own record and back to the wildcard, under a provider wildcard and a Dynamic DNS wildcard", async () => {
	setRecord("*.pw.host-dns.example", "A", "192.0.2.80");
	const credential = (await admin.get("/nginx/dns-credentials")).body[0];
	const manual = await admin.post("/nginx/ddns-records", {
		name: "*.dw.host-dns.example",
		dns_credential_id: credential.id,
	});
	assert.equal(manual.status, 201, manual.text);
	for (const name of ["x.pw.host-dns.example", "x.dw.host-dns.example"]) {
		const host = await created([name]);
		const own = await admin.put(hostUrl(host.id), { npmpro_dns_records: [tick(name, { mode: "own_record" })] });
		assert.equal(own.status, 200, own.text);
		await settle("proxy_host", host.id);
		assert.equal((await rowOf(name)).origin, "created");
		assert.ok(cf.records.has(`${name}|A`));
		const back = await admin.put(hostUrl(host.id), { npmpro_dns_records: [{ name, mode: "wildcard" }] });
		assert.equal(back.status, 200, back.text);
		await settle("proxy_host", host.id);
		assert.equal(await rowOf(name), undefined);
		assert.ok(!cf.records.has(`${name}|A`));
	}
	// the wildcards were never deleted, and the provider wildcard never written (the Dynamic DNS wildcard's own
	// first update after its save may write *.dw: that is the record's engine, not the host)
	assert.deepEqual(
		cf.calls.filter((call) => call.method === "DELETE" && String(call.name).startsWith("*.")),
		[],
	);
	assert.deepEqual(
		cf.calls.filter((call) => call.method !== "GET" && call.name === "*.pw.host-dns.example"),
		[],
	);
	assert.equal(cf.records.get("*.pw.host-dns.example|A").content, "192.0.2.80");
});

it("a save whose record job changes a name forgets the host check, so Check again reads the provider anew", async () => {
	const name = "x.cc.host-dns.example";
	setRecord("*.cc.host-dns.example", "A", PUBLIC_IP);
	await api.outside.names.set(name, "A", [PUBLIC_IP]);
	const host = await created([name]);
	const checkOne = async () => {
		const res = await admin.post("/nginx/dns-check/hosts", { hosts: [{ type: "proxy", id: host.id }] });
		assert.equal(res.status, 200, res.text);
		return res.body[0];
	};
	const first = await checkOne();
	assert.equal(first.names[0].via, "wildcard");
	// another field only: the cached result stays
	const port = await admin.put(hostUrl(host.id), { forward_port: 8081 });
	assert.equal(port.status, 200, port.text);
	assert.equal((await checkOne()).checked_on, first.checked_on);
	// the same names, Convert to own record: the job creates the record, the next check is a new one
	const own = await admin.put(hostUrl(host.id), {
		domain_names: [name],
		npmpro_dns_records: [tick(name, { mode: "own_record" })],
	});
	assert.equal(own.status, 200, own.text);
	await settle("proxy_host", host.id);
	assert.ok(cf.records.has(`${name}|A`));
	const second = await checkOne();
	assert.notEqual(second.checked_on, first.checked_on);
	assert.equal(second.names[0].via, "record");
	// Convert to wildcard: the job deletes the record, the next check is a new one again
	const back = await admin.put(hostUrl(host.id), {
		domain_names: [name],
		npmpro_dns_records: [{ name, mode: "wildcard" }],
	});
	assert.equal(back.status, 200, back.text);
	await settle("proxy_host", host.id);
	const third = await checkOne();
	assert.notEqual(third.checked_on, second.checked_on);
	assert.equal(third.names[0].via, "wildcard");
	await api.outside.names.clear();
});

it("Convert to wildcard is refused before the save for an adopted row, an exists row, a name without a row and a new host", async () => {
	setRecord("adopted.host-dns.example", "A", PUBLIC_IP);
	const host = await created(["adopted.host-dns.example", "bare.host-dns.example"], {
		records: [tick("adopted.host-dns.example")],
	});
	await settle("proxy_host", host.id);
	assert.equal((await rowOf("adopted.host-dns.example")).origin, "adopted");
	for (const name of ["adopted.host-dns.example", "bare.host-dns.example"]) {
		const refused = await admin.put(hostUrl(host.id), {
			forward_port: 9090,
			npmpro_dns_records: [{ name, mode: "wildcard" }],
		});
		assert.equal(refused.status, 400, refused.text);
		assert.equal(refused.body.error.message_i18n, "error.host-dns-convert-refused");
	}
	assert.equal((await admin.get(hostUrl(host.id))).body.forward_port, 8080);
	const fresh = await proxyHost(["new.host-dns.example"], {
		records: [{ name: "new.host-dns.example", mode: "wildcard" }],
	});
	assert.equal(fresh.status, 400, fresh.text);
	assert.deepEqual(callsOf("DELETE"), []);
});

it("Convert to own record takes an existing record over in one save; several values are refused, before any write", async () => {
	setRecord("over.host-dns.example", "A", "198.51.100.9");
	const host = await created(["over.host-dns.example"], {
		records: [tick("over.host-dns.example", { mode: "adopt" })],
	});
	await settle("proxy_host", host.id);
	const row = await rowOf("over.host-dns.example");
	assert.equal(row.origin, "adopted");
	assert.equal(cf.records.get("over.host-dns.example|A").content, PUBLIC_IP);
	assert.equal((await auditRows("adopted")).length > 0, true);
	// several values: the job refuses the name, nothing is written and no row stays
	setRecord("many.host-dns.example", "A", "192.0.2.10");
	cf.multi.add("many.host-dns.example");
	const many = await created(["many.host-dns.example"], {
		records: [tick("many.host-dns.example", { mode: "adopt" })],
	});
	await settle("proxy_host", many.id);
	const shown = await admin.get(`${hostUrl(many.id)}?expand=dns_records`);
	assert.equal(
		stateOf(shown.body.npmpro_dns_records, "many.host-dns.example").reason,
		"error.host-dns-adopt-refused",
	);
	assert.equal(await rowOf("many.host-dns.example"), undefined);
	assert.deepEqual([...callsOf("PATCH", "many.host-dns.example"), ...callsOf("POST", "many.host-dns.example")], []);
	// a stored exists row that may not be adopted: 400 before the save
	setRecord("stored.host-dns.example", "A", "192.0.2.12");
	cf.multi.add("stored.host-dns.example");
	const plain = await created(["stored.host-dns.example"], { records: [tick("stored.host-dns.example")] });
	await settle("proxy_host", plain.id);
	assert.equal(meta(await rowOf("stored.host-dns.example")).exists.adopt_allowed, false);
	const refused = await admin.put(hostUrl(plain.id), {
		npmpro_dns_records: [tick("stored.host-dns.example", { mode: "adopt" })],
	});
	assert.equal(refused.status, 400, refused.text);
	assert.equal(refused.body.error.message_i18n, "error.host-dns-adopt-refused");
});

it("Convert to own record on a stored exists row that may be adopted takes it over in the save", async () => {
	setRecord("take.host-dns.example", "A", "198.51.100.9");
	const plain = await created(["take.host-dns.example"], { records: [tick("take.host-dns.example")] });
	await settle("proxy_host", plain.id);
	assert.equal(meta(await rowOf("take.host-dns.example")).exists.adopt_allowed, true);
	const done = await admin.put(hostUrl(plain.id), {
		npmpro_dns_records: [tick("take.host-dns.example", { mode: "adopt" })],
	});
	assert.equal(done.status, 200, done.text);
	await settle("proxy_host", plain.id);
	assert.equal((await rowOf("take.host-dns.example")).origin, "adopted");
	assert.equal(cf.records.get("take.host-dns.example|A").content, PUBLIC_IP);
});

it("mode needs certificates:manage: a 403 and nothing saved; a body without mode keeps working as before", async () => {
	const user = await manager({ certificates: "view" });
	for (const mode of ["own_record", "adopt", "wildcard"]) {
		const refused = await proxyHost([`rights-${mode}.host-dns.example`], {
			session: user,
			records: [tick(`rights-${mode}.host-dns.example`, { mode })],
		});
		assert.equal(refused.status, 403, refused.text);
	}
	assert.equal((await api.db("proxy_host").where("domain_names", "like", "%rights-%")).length, 0);
	// the same user's body without mode: saved, the tick unavailable as on develop
	const old = await proxyHost(["rights-old.host-dns.example"], {
		session: user,
		records: [tick("rights-old.host-dns.example")],
	});
	assert.equal(old.status, 201, old.text);
	assert.equal(stateOf(old.body.npmpro_dns_records, "rights-old.host-dns.example").reason, "error.host-dns-no-right");
});

it("the plan of a saved own record names the wildcard above it", async () => {
	setRecord("*.wild.host-dns.example", "A", "192.0.2.80");
	const plan = async (body) => {
		const res = record(await admin.post("/nginx/dns-check/plan", { host_type: "proxy_host", ...body }));
		assert.equal(res.status, 200, res.text);
		return new Map(res.body.names.map((one) => [one.name, one]));
	};
	const host = await created(["own.wild.host-dns.example"], {
		records: [tick("own.wild.host-dns.example", { mode: "own_record" })],
	});
	await settle("proxy_host", host.id);
	const saved = await plan({ host_id: host.id, names: ["own.wild.host-dns.example"] });
	assert.equal(saved.get("own.wild.host-dns.example").wildcard_above, "*.wild.host-dns.example");
	assert.equal(saved.get("own.wild.host-dns.example").own_allowed, false);
	assert.deepEqual(callsOf("DELETE"), []);
});

const wildcardCases = [
	["the delete fails at the provider", "del500-wf.host-dns.example", () => undefined],
	[
		"the record holds another value at the provider",
		"chg-wf.host-dns.example",
		(name) => setRecord(name, "A", "192.0.2.77"),
	],
];
const wildcardCase = (label, name, change) => {
	it(`Convert to wildcard when ${label}: the host saves, an orphan stays, the wildcard is untouched`, async () => {
		setRecord("*.host-dns.example", "A", "192.0.2.80");
		const host = await created([name], { records: [tick(name, { mode: "own_record" })] });
		await settle("proxy_host", host.id);
		assert.equal((await rowOf(name)).origin, "created");
		change(name);
		cf.calls.length = 0;
		const back = await admin.put(hostUrl(host.id), {
			forward_port: 9091,
			npmpro_dns_records: [{ name, mode: "wildcard" }],
		});
		assert.equal(back.status, 200, back.text);
		await settle("proxy_host", host.id);
		assert.equal((await admin.get(hostUrl(host.id))).body.forward_port, 9091);
		assert.equal(meta(await rowOf(name)).orphan, true);
		assert.deepEqual(
			cf.calls.filter((call) => call.method !== "GET" && call.name === "*.host-dns.example"),
			[],
		);
		assert.equal(cf.records.get("*.host-dns.example|A").content, "192.0.2.80");
		cf.failDeletes = true;
	});
};
for (const [label, name, change] of wildcardCases) wildcardCase(label, name, change);

it("Convert to wildcard for a name whose row belongs to another host is a 400 and nothing is saved", async () => {
	const name = "other-owner.host-dns.example";
	const first = await created([name], { records: [tick(name)] });
	await settle("proxy_host", first.id);
	const second = await created(["second-wf.host-dns.example"]);
	const refused = await admin.put(hostUrl(second.id), {
		forward_port: 9092,
		npmpro_dns_records: [{ name, mode: "wildcard" }],
	});
	assert.equal(refused.status, 400, refused.text);
	assert.equal((await admin.get(hostUrl(second.id))).body.forward_port, 8080);
	assert.deepEqual(callsOf("DELETE"), []);
	assert.equal((await rowOf(name)).origin, "created");
});

// an allowed proxy host: the owner's rows are never changed by the allowed user, who cannot see their credential
const allowedUser = async (hostId, overrides = {}) => {
	const levels = {
		visibility: "user",
		proxy_hosts: "manage",
		access_lists: "view",
		certificates: "manage",
		...overrides,
	};
	const user = await api.limited(levels);
	const set = await admin.put(`/users/${user.user.id}/permissions`, {
		...levels,
		meta: { proxy_host_ids: [hostId] },
	});
	if (set.status !== 200) throw new Error(`permissions answered ${set.status}: ${set.text}`);
	return user;
};
const tokenOf = async (userId) => {
	const made = generateApiToken();
	await api.db("npmpro_api_token").insert({
		user_id: userId,
		name: `dns ${made.lookupId}`,
		lookup_id: made.lookupId,
		secret_hash: made.secretHash,
		created_on: Math.floor(Date.now() / 1000),
		expires_on: Math.floor(Date.now() / 1000) + 3600,
		visibility: "user",
		proxy_hosts: "manage",
		redirection_hosts: "hidden",
		dead_hosts: "hidden",
		streams: "hidden",
		access_lists: "view",
		certificates: "manage",
		is_admin: false,
		allow_delete: true,
	});
	const headers = { authorization: `Bearer ${made.token}` };
	const client = api.client();
	return {
		get: (url) => client.get(url, { headers }),
		put: (url, body) => client.put(url, body, { headers }),
		post: (url, body) => client.post(url, body, { headers }),
	};
};
const ownerHost = async (names, existing = []) => {
	for (const [name, content] of existing) setRecord(name, "A", content);
	const done = await created(names, { records: names.map((name) => tick(name)) });
	await settle("proxy_host", done.id);
	cf.calls.length = 0;
	return done;
};

it("an allowed user's untick, by an empty list or while ticking another own name, never touches the owner's rows", async () => {
	const [one, two] = ["keep-a.host-dns.example", "keep-b.host-dns.example"];
	const done = await ownerHost([one, two]);
	const user = await allowedUser(done.id);
	const emptied = await user.put(hostUrl(done.id), { npmpro_dns_records: [] });
	assert.equal(emptied.status, 200, emptied.text);
	await settle("proxy_host", done.id);
	assert.deepEqual(callsOf("DELETE"), []);
	assert.ok(await rowOf(one));
	assert.ok(await rowOf(two));
	// the user has a credential of their own for another zone and ticks one name of it
	await withCredential("mine.example", user);
	const mine = "x.mine.example";
	const ticked = await user.put(hostUrl(done.id), {
		domain_names: [one, two, mine],
		npmpro_dns_records: [tick(mine)],
	});
	assert.equal(ticked.status, 200, ticked.text);
	await settle("proxy_host", done.id);
	assert.deepEqual(callsOf("DELETE"), []);
	assert.ok(await rowOf(one));
	assert.ok(await rowOf(two));
	assert.ok(await rowOf(mine));
	// unticking the own name releases it, and still not the owner's
	const own = await user.put(hostUrl(done.id), { npmpro_dns_records: [] });
	assert.equal(own.status, 200, own.text);
	await settle("proxy_host", done.id);
	assert.deepEqual(
		callsOf("DELETE").map((call) => call.name),
		[mine],
	);
	assert.ok(await rowOf(one));
	assert.equal(await rowOf(mine), undefined);
});

it("an allowed user cannot leave alone, adopt or remove the owner's rows, by session or by token", async () => {
	const name = "stay.host-dns.example";
	const done = await ownerHost([name], [[name, "192.0.2.9"]]);
	const row = await rowOf(name);
	assert.equal(meta(row).exists !== undefined, true);
	const user = await allowedUser(done.id);
	const bearer = await tokenOf(user.user.id);
	for (const client of [user, bearer]) {
		for (const action of ["leave", "adopt"]) {
			assert.equal((await client.post(`/nginx/ddns-records/${row.id}/${action}`)).status, 404, action);
		}
	}
	assert.ok(await rowOf(name));
	assert.deepEqual(callsOf("DELETE"), []);
	assert.equal(cf.records.get(`${name}|A`).content, "192.0.2.9");
});

it("a lost name and a deleted host still release the records NPMpro created, whoever owns them", async () => {
	const [kept, lost] = ["gone-a.host-dns.example", "gone-b.host-dns.example"];
	const done = await ownerHost([kept, lost]);
	const user = await allowedUser(done.id);
	const dropped = await user.put(hostUrl(done.id), { domain_names: [kept] });
	assert.equal(dropped.status, 200, dropped.text);
	await settle("proxy_host", done.id);
	assert.deepEqual(
		callsOf("DELETE").map((call) => call.name),
		[lost],
	);
	assert.ok(await rowOf(kept));
	assert.equal(await rowOf(lost), undefined);
	assert.equal((await user.delete(hostUrl(done.id))).status, 200);
	await settle("proxy_host", done.id);
	assert.equal(callsOf("DELETE").length, 2);
	assert.equal(await rowOf(kept), undefined);
});

it("no answer to an allowed user names the owner's credential, records or provider text", async () => {
	const [ok, exists, failed] = ["see-a.host-dns.example", "see-b.host-dns.example", "del500-see.host-dns.example"];
	const done = await ownerHost([ok, exists], [[exists, "192.0.2.5"]]);
	const user = await allowedUser(done.id);
	const bearer = await tokenOf(user.user.id);
	const ownerCredential = (await api.db("npmpro_dns_credential").first("name")).name;
	const rows = await api.db("npmpro_ddns_record").select("id");
	for (const client of [user, bearer]) {
		const texts = [
			await client.get(hostUrl(done.id)),
			await client.get("/nginx/proxy-hosts?expand=dns_records"),
			await client.post("/nginx/dns-check/hosts", { hosts: [{ type: "proxy", id: done.id }] }),
			await client.get("/nginx/dns-check/hosts"),
			await client.post("/nginx/dns-check/plan", {
				host_type: "proxy_host",
				host_id: done.id,
				names: [ok, exists, failed],
			}),
			await client.get("/nginx/ddns-records?expand=credential,owner"),
			await client.get("/nginx/ddns/suggestions"),
			await client.get("/nginx/dns-domains"),
			await client.get("/nginx/dns-credentials"),
		];
		for (const text of texts) {
			assert.equal(text.status < 300, true, text.text);
			assert.equal(text.text.includes(ownerCredential), false);
			assert.equal(text.text.includes(TOKEN), false);
			assert.equal(text.text.includes("192.0.2.5"), false);
			assert.equal(text.text.includes("admin@example.com"), false);
		}
		assert.deepEqual(texts[5].body, []);
		assert.deepEqual(texts[8].body, []);
		const states = texts[0].body.npmpro_dns_records;
		assert.equal(states.length, 2);
		for (const state of states) {
			assert.equal(state.reason, "host-dns.other-owner");
			assert.equal(state.message, "Managed by another user");
		}
		for (const { id } of rows) assert.equal((await client.get(`/nginx/ddns-records/${id}`)).status, 404);
	}
});
