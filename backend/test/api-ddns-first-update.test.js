import assert from "node:assert/strict";
import { after, afterEach, before, it } from "node:test";
import { startApi } from "./support/api.js";

const RECORDS = "/nginx/ddns-records";
const CF = "https://api.cloudflare.com";
const TOKEN = "cf-token-SECRET-first-1234567890";
const PUBLIC_IP = "81.2.69.160";
const OLD_IP = "81.2.69.100";
const PUBLIC_IPV6 = "2a00:1450:4001::1";
const OLD_IPV6 = "2a00:1450:4001::99";
const ZONE_LOOKUP = /^\/client\/v4\/zones\?name=/u;
const RECORD_LOOKUP = /^\/client\/v4\/zones\/zone1\/dns_records\?/u;
const json = { headers: { "content-type": "application/json" } };
const SLOW_MS = 200;

let api;
let admin;
let pauseDdns;
let resumeDdns;
let firstUpdates;
let credentials = 0;
const echo = { status: 200, body: `${PUBLIC_IP}\n` };
const cloudflare = { patches: [], posts: [], lookups: 0, failWith: null, exists: false, existsAaaa: false };

const makeCredential = async () => {
	credentials += 1;
	const made = await admin.post("/nginx/dns-credentials", {
		name: `First update credential ${credentials}`,
		provider: "cloudflare",
		fields: [{ key: "dns_cloudflare_api_token", value: TOKEN }],
	});
	await admin.post("/nginx/dns-domains", { dns_credential_id: made.body.id, names: ["example.com"] });
	return made.body;
};
const add = async (body) => {
	const done = await admin.post(RECORDS, body);
	if (done.status !== 201) throw new Error(`record create answered ${done.status}: ${done.text}`);
	return done.body;
};
const read = async (id) => (await admin.get(`${RECORDS}/${id}`)).body;
const until = async (check) => {
	for (let i = 0; i < 250; i += 1) {
		if (await check()) return;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error("the condition never came true");
};
const finished = async (id) => {
	await until(async () => (await read(id)).updating === false);
	return await read(id);
};

before(async () => {
	api = await startApi({
		env: {
			DDNS_IPV4_SERVICES: "https://ip1.test https://ip2.test",
			DDNS_IPV6_SERVICES: "https://ip6a.test https://ip6b.test",
			DDNS_COOLDOWN: "10m",
		},
	});
	({ pauseDdns, resumeDdns, firstUpdates } = await import("../internal/ddns.js"));
	admin = await api.admin();
	api.outside.dns.set("ip1.test", "198.51.100.50");
	api.outside.dns.set("ip2.test", "198.51.100.51");
	api.outside.dns.set("api.cloudflare.com", "198.51.100.20");
	for (const host of ["ip6a.test", "ip6b.test"]) {
		api.outside.dns.set(host, "198.51.100.52");
		api.outside.http
			.get(`https://${host}`)
			.intercept({ path: "/", method: "GET" })
			.reply(() => ({ statusCode: 200, data: `${PUBLIC_IPV6}\n` }))
			.persist();
	}
	for (const host of ["ip1.test", "ip2.test"]) {
		api.outside.http
			.get(`https://${host}`)
			.intercept({ path: "/", method: "GET" })
			.reply(() => ({ statusCode: echo.status, data: echo.body }))
			.persist();
	}
	const pool = api.outside.http.get(CF);
	pool.intercept({ path: ZONE_LOOKUP, method: "GET" })
		.reply(() => {
			cloudflare.lookups += 1;
			return cloudflare.failWith
				? { statusCode: 403, data: cloudflare.failWith, responseOptions: json }
				: { statusCode: 200, data: { success: true, result: [{ id: "zone1" }] }, responseOptions: json };
		})
		.delay(SLOW_MS)
		.persist();
	pool.intercept({ path: RECORD_LOOKUP, method: "GET" })
		.reply((options) => {
			const aaaa = new URL(options.path, CF).searchParams.get("type") === "AAAA";
			const there = aaaa ? cloudflare.existsAaaa : cloudflare.exists;
			const content = aaaa ? OLD_IPV6 : OLD_IP;
			return {
				statusCode: 200,
				data: { success: true, result: there ? [{ id: "rec1", content, ttl: 1, proxied: false }] : [] },
				responseOptions: json,
			};
		})
		.persist();
	pool.intercept({ path: "/client/v4/zones/zone1/dns_records", method: "POST" })
		.reply((options) => {
			cloudflare.posts.push(JSON.parse(options.body));
			return { statusCode: 200, data: { success: true, result: { id: "rec1" } }, responseOptions: json };
		})
		.persist();
	pool.intercept({ path: "/client/v4/zones/zone1/dns_records/rec1", method: "PATCH" })
		.reply((options) => {
			cloudflare.patches.push(JSON.parse(options.body));
			return { statusCode: 200, data: { success: true, result: { id: "rec1" } }, responseOptions: json };
		})
		.persist();
});
afterEach(async () => {
	await firstUpdates.settled();
	cloudflare.patches.length = 0;
	cloudflare.posts.length = 0;
	cloudflare.exists = false;
	cloudflare.existsAaaa = false;
	cloudflare.lookups = 0;
	cloudflare.failWith = null;
	echo.status = 200;
	echo.body = `${PUBLIC_IP}\n`;
	await api.db("npmpro_ddns_history").del();
	await api.db("npmpro_ddns_record").del();
	await api.db("npmpro_dns_domain").del();
});
after(() => api?.stop());

it("a create answers 201 updating before the provider is called, then the row ends ok and created", async () => {
	const made = await makeCredential();
	const record = await add({ name: "home.example.com", dns_credential_id: made.id });
	assert.equal(record.updating, true);
	assert.equal(record.state, "pending");
	assert.equal(cloudflare.posts.length, 0);
	assert.equal((await read(record.id)).updating, true);
	const done = await finished(record.id);
	assert.equal(done.state, "ok");
	assert.equal(done.last_ipv4, PUBLIC_IP);
	assert.equal(done.origin, "created");
	assert.equal(done.updating, false);
	assert.equal(cloudflare.posts.length, 1);
	assert.equal(cloudflare.posts[0].content, PUBLIC_IP);
	const history = await admin.get(`${RECORDS}/${record.id}/history`);
	assert.equal(history.body.length, 1);
	assert.equal(history.body[0].kind, "created");
});

it("a provider refusal leaves the create at 201 and ends the row failed with a scrubbed message", async () => {
	const made = await makeCredential();
	cloudflare.failWith = { success: false, errors: [{ code: 9109, message: `Invalid token ${TOKEN}` }] };
	const record = await add({ name: "refused.example.com", dns_credential_id: made.id });
	const done = await finished(record.id);
	assert.equal(done.state, "failed");
	assert.equal(JSON.stringify(done).includes(TOKEN), false);
	assert.equal(cloudflare.patches.length, 0);
});

it("a paused Dynamic DNS leaves the row pending and calls no provider", async () => {
	const made = await makeCredential();
	await pauseDdns({ timeoutMs: 5000 });
	try {
		const record = await add({ name: "paused.example.com", dns_credential_id: made.id });
		const done = await finished(record.id);
		assert.equal(done.state, "pending");
		assert.equal(done.updating, false);
		assert.equal(cloudflare.lookups, 0);
		assert.equal(cloudflare.patches.length, 0);
	} finally {
		resumeDdns();
	}
});

it("an unknown public address leaves the row pending", async () => {
	const made = await makeCredential();
	echo.status = 500;
	const record = await add({ name: "noip.example.com", dns_credential_id: made.id });
	const done = await finished(record.id);
	assert.equal(done.state, "pending");
	assert.equal(cloudflare.patches.length, 0);
});

it("a disabled create starts no update", async () => {
	const made = await makeCredential();
	const record = await add({ name: "off.example.com", dns_credential_id: made.id, enabled: false });
	assert.equal(record.updating, false);
	assert.equal(record.state, "disabled");
	await firstUpdates.settled();
	assert.equal(cloudflare.lookups, 0);
});

it("a rename writes at once inside the cooldown, a TTL change waits for it, enabling starts a run", async () => {
	const made = await makeCredential();
	const record = await add({ name: "old.example.com", dns_credential_id: made.id });
	await finished(record.id);
	cloudflare.posts.length = 0;
	const recent = new Date(Date.now() - 60_000);
	await api.db("npmpro_ddns_record").where({ id: record.id }).update({ last_changed_on: recent });

	// the new name holds another value at the provider: an overwrite, which the cooldown would hold back
	cloudflare.exists = true;
	const renamed = await admin.put(`${RECORDS}/${record.id}`, { name: "new.example.com" });
	assert.equal(renamed.status, 200, renamed.text);
	assert.equal(renamed.body.origin, null);
	const afterRename = await finished(record.id);
	assert.equal(afterRename.state, "ok");
	assert.equal(afterRename.origin, "adopted");
	assert.deepEqual(
		cloudflare.patches.map((body) => body.content),
		[PUBLIC_IP],
	);
	cloudflare.patches.length = 0;

	await api
		.db("npmpro_ddns_record")
		.where({ id: record.id })
		.update({ last_changed_on: new Date(Date.now() - 60_000) });
	cloudflare.posts.length = 0;
	cloudflare.exists = true;
	const ttl = await admin.put(`${RECORDS}/${record.id}`, { ttl: 600 });
	assert.equal(ttl.status, 200, ttl.text);
	const afterTtl = await finished(record.id);
	assert.equal(afterTtl.state, "pending");
	assert.notEqual(afterTtl.next_try_on, null);
	assert.equal(cloudflare.posts.length + cloudflare.patches.length, 0);

	await admin.put(`${RECORDS}/${record.id}`, { enabled: false });
	await api.db("npmpro_ddns_record").where({ id: record.id }).update({ last_changed_on: null });
	cloudflare.posts.length = 0;
	const on = await admin.put(`${RECORDS}/${record.id}`, { enabled: true });
	assert.equal(on.status, 200, on.text);
	assert.equal((await finished(record.id)).state, "ok");
	assert.equal(cloudflare.patches.length, 1);
});

it("a change of the credential or of the zone sets the marker and writes without the cooldown", async () => {
	const first = await makeCredential();
	const second = await makeCredential();
	const record = await add({ name: "move.example.com", dns_credential_id: first.id });
	await finished(record.id);
	await api
		.db("npmpro_ddns_record")
		.where({ id: record.id })
		.update({ last_changed_on: new Date(Date.now() - 60_000) });
	cloudflare.posts.length = 0;
	// what the new credential finds holds another value: an overwrite the cooldown would hold back
	cloudflare.exists = true;
	const moved = await admin.put(`${RECORDS}/${record.id}`, { dns_credential_id: second.id, zone: "example.com" });
	assert.equal(moved.status, 200, moved.text);
	assert.equal(moved.body.origin, null);
	assert.equal(moved.body.updating, true);
	const afterMove = await finished(record.id);
	assert.equal(afterMove.state, "ok");
	assert.equal(afterMove.origin, "adopted");
	assert.equal(cloudflare.patches.length, 1);
	cloudflare.patches.length = 0;
	cloudflare.exists = false;

	const bare = await admin.post("/nginx/dns-credentials", {
		name: "Bare credential",
		provider: "cloudflare",
		fields: [{ key: "dns_cloudflare_api_token", value: TOKEN }],
	});
	const zoned = await add({ name: "a.b.example.org", dns_credential_id: bare.body.id, zone: "example.org" });
	await finished(zoned.id);
	await api
		.db("npmpro_ddns_record")
		.where({ id: zoned.id })
		.update({ last_changed_on: new Date(Date.now() - 60_000) });
	cloudflare.posts.length = 0;
	cloudflare.exists = true;
	const rezoned = await admin.put(`${RECORDS}/${zoned.id}`, { zone: "b.example.org" });
	assert.equal(rezoned.status, 200, rezoned.text);
	assert.equal(rezoned.body.origin, null);
	const afterZone = await finished(zoned.id);
	assert.equal(afterZone.state, "ok");
	assert.equal(afterZone.origin, "adopted");
	assert.equal(cloudflare.patches.length, 1);
});

it("a change of the record types starts the origin again: an AAAA found at the provider is never counted created", async () => {
	const made = await makeCredential();
	const record = await add({ name: "both.example.com", dns_credential_id: made.id, ip_version: "ipv4" });
	assert.equal((await finished(record.id)).origin, "created");
	// the A is NPMpro's now; the user's own AAAA is already at the provider (outside the cooldown: it is written now)
	await api.db("npmpro_ddns_record").where({ id: record.id }).update({ last_changed_on: null });
	cloudflare.exists = true;
	cloudflare.existsAaaa = true;
	const both = await admin.put(`${RECORDS}/${record.id}`, { ip_version: "both" });
	assert.equal(both.status, 200, both.text);
	assert.equal(both.body.origin, null);
	assert.equal(both.body.origin_on, null);
	const done = await finished(record.id);
	assert.equal(done.state, "ok", JSON.stringify(done));
	assert.equal(done.last_ipv6, PUBLIC_IPV6);
	assert.notEqual(done.origin, "created");
	assert.equal(done.origin, "adopted");
	const row = await api.db("npmpro_ddns_record").where({ id: record.id }).first();
	assert.equal(JSON.parse(row.meta).origin_pending, undefined);

	// the same for a record saved disabled: the next run learns the origin again
	const off = await add({ name: "kind.example.com", dns_credential_id: made.id, ip_version: "ipv4" });
	await finished(off.id);
	await api.db("npmpro_ddns_record").where({ id: off.id }).update({ origin: "created" });
	const disabled = await admin.put(`${RECORDS}/${off.id}`, { enabled: false, ip_version: "ipv6" });
	assert.equal(disabled.status, 200, disabled.text);
	assert.equal(disabled.body.origin, null);
	const stored = await api.db("npmpro_ddns_record").where({ id: off.id }).first();
	assert.equal(JSON.parse(stored.meta).origin_pending, true);
});
