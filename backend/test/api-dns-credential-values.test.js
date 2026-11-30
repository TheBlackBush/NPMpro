import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";
import { countRows } from "./support/hosts.js";

const TOKEN = "cf-token-window-values-1234567890";
const TYPED = "cf-token-typed-in-the-window-0987654321";
const HOST = "https://api.cloudflare.com";
const ZONES = "/client/v4/zones?page=1&per_page=50";
const json = { headers: { "content-type": "application/json" } };
const FIELD = "dns_cloudflare_api_token";
const DO_DOMAINS = /^\/v2\/domains/u;
const realLog = console.log;

let api;
let admin;
let credentials = 0;
let logs = [];

const credential = async (session, domains = [], { provider = "cloudflare", ...body } = {}) => {
	credentials += 1;
	const fields = provider === "cloudflare" ? [{ key: FIELD, value: TOKEN }] : undefined;
	const done = await session.post("/nginx/dns-credentials", {
		name: `Credential ${credentials}`,
		provider,
		...(fields ? { fields } : {}),
		...body,
	});
	if (done.status !== 201) throw new Error(`credential create answered ${done.status}: ${done.text}`);
	if (domains.length > 0) {
		const added = await session.post("/nginx/dns-domains", { dns_credential_id: done.body.id, names: domains });
		if (added.status !== 201) throw new Error(`domains create answered ${added.status}: ${added.text}`);
	}
	return done.body;
};
const intercept = (path, status, body, headers) =>
	api.outside.http
		.get(HOST)
		.intercept({ path, method: "GET", ...(headers ? { headers } : {}) })
		.reply(status, body, json);
const zones = (names, headers) =>
	intercept(
		ZONES,
		200,
		{ success: true, result: names.map((name) => ({ name })), result_info: { page: 1, total_pages: 1 } },
		headers,
	);
const typed = (value = TYPED) => [{ key: FIELD, value }];
const TEST = "/nginx/dns-credentials/test";
const DOMAINS = "/nginx/dns-credentials/provider-domains";
const untouched = async () => {
	const pending = api.outside.http.pendingInterceptors().some((interceptor) => interceptor.path === ZONES);
	await fetch(`${HOST}${ZONES}`);
	return pending;
};
// every row of every table as one text
const dump = async () => {
	const tables = await api.db.raw("select name from sqlite_master where type = 'table'");
	const parts = [];
	for (const { name } of tables) parts.push(JSON.stringify(await api.db(name).select()));
	return parts.join("\n");
};
const fail = (message) => {
	throw new Error(message);
};
const guarded = async (path, body) => {
	const audits = await countRows(api, "audit_log");
	const stored = await countRows(api, "npmpro_dns_credential");
	logs = [];
	const res = await admin.post(path, body);
	if ((await countRows(api, "audit_log")) !== audits) fail("an audit row was written");
	if ((await countRows(api, "npmpro_dns_credential")) !== stored) fail("a credential row was added");
	if ((await dump()).includes(TYPED)) fail("the typed token was stored");
	if (logs.join("\n").includes(TYPED)) fail("the typed token was logged");
	if (res.text.includes(TYPED)) fail("the answer holds the typed token");
	return res;
};

before(async () => {
	api = await startApi();
	admin = await api.admin();
	console.log = (...args) => {
		logs.push(args.join(" "));
	};
	api.outside.dns.set("api.cloudflare.com", "198.51.100.20");
});
after(async () => {
	console.log = realLog;
	await api?.stop();
});

it("tests a new Cloudflare token without saving it", async () => {
	zones(["a.example", "b.example"], { authorization: `Bearer ${TYPED}` });
	const res = await guarded(TEST, { provider: "cloudflare", fields: typed() });
	assert.equal(res.status, 200, res.text);
	assert.equal(res.body.supported, true);
	assert.equal(res.body.state, "works");
	assert.equal(res.body.zones_seen, 2);
	assert.ok(!Number.isNaN(Date.parse(res.body.checked_on)));
});

it("reads one A record at the first domain that is a zone", async () => {
	zones(["a.example"]);
	intercept("/client/v4/zones?name=a.example", 200, { success: true, result: [{ id: "z1", name: "a.example" }] });
	intercept(["/client/v4/zones/z1/dns_records", "?type=A&name.exact=a.example"].join(""), 200, {
		success: true,
		result: [],
	});
	const res = await admin.post(TEST, { provider: "cloudflare", fields: typed(), domains: ["nope!", "A.example."] });
	assert.equal(res.status, 200, res.text);
	assert.equal(res.body.state, "works");
	assert.equal(api.outside.http.pendingInterceptors().length, 0, "the zone page and the record read were made");
});

it("scrubs the posted token from a provider message and keeps it out of storage and logs", async () => {
	intercept(ZONES, 403, { success: false, errors: [{ code: 10000, message: `bad token ${TYPED}` }] });
	intercept("/client/v4/user/tokens/verify", 401, {
		success: false,
		errors: [{ code: 10000, message: `bad token ${TYPED}` }],
	});
	const res = await guarded(TEST, { provider: "cloudflare", fields: typed() });
	assert.equal(res.status, 200, res.text);
	assert.ok(res.body.message.includes("***"));
});

it("scrubs the token of an ini body too", async () => {
	intercept(ZONES, 403, { success: false, errors: [{ code: 10000, message: `bad token ${TYPED}` }] });
	intercept("/client/v4/user/tokens/verify", 401, {
		success: false,
		errors: [{ code: 10000, message: `bad token ${TYPED}` }],
	});
	const res = await guarded(TEST, { provider: "cloudflare", ini: `${FIELD} = ${TYPED}\n` });
	assert.equal(res.status, 200, res.text);
	assert.ok(res.body.message.includes("***"));
});

it("scrubs the token from the 400 of provider-domains, fields and ini", async () => {
	for (const body of [
		{ provider: "cloudflare", fields: typed() },
		{ provider: "cloudflare", ini: `${FIELD} = ${TYPED}` },
	]) {
		intercept(ZONES, 403, { success: false, errors: [{ code: 10000, message: `bad token ${TYPED}` }] });
		const res = await guarded(DOMAINS, body);
		assert.equal(res.status, 400, res.text);
		assert.equal(res.body.error.message_i18n, "error.dns-zones-forbidden");
		assert.ok(res.body.error.message.includes("***"));
	}
});

it("fills a blank secret from the stored credential of the same provider", async () => {
	const mine = await credential(admin);
	zones(["a.example"], { authorization: `Bearer ${TOKEN}` });
	const res = await admin.post(TEST, { provider: "cloudflare", fields: typed(""), id: mine.id });
	assert.equal(res.status, 200, res.text);
	assert.equal(res.body.state, "works");
	assert.ok(!res.text.includes(TOKEN));
});

it("scrubs a stored secret filled in through id when the provider echoes it", async () => {
	const mine = await credential(admin);
	const audits = await countRows(api, "audit_log");
	logs = [];
	for (const path of [TEST, DOMAINS]) {
		intercept(ZONES, 403, { success: false, errors: [{ code: 10000, message: `bad token ${TOKEN}` }] });
		intercept("/client/v4/user/tokens/verify", 401, {
			success: false,
			errors: [{ code: 10000, message: `bad token ${TOKEN}` }],
		});
		const res = await admin.post(path, { provider: "cloudflare", fields: typed(""), id: mine.id });
		assert.ok(!res.text.includes(TOKEN), `${path} answered the stored token`);
		assert.ok(res.text.includes("***"), `${path} did not scrub`);
	}
	assert.equal(await countRows(api, "audit_log"), audits);
	assert.ok(!logs.join("\n").includes(TOKEN), "the stored token was logged");
	assert.ok(!(await dump()).includes(TOKEN), "the stored token is in clear in a table");
});

it("never carries the stored secret to another provider", async () => {
	const mine = await credential(admin);
	const res = await admin.post(TEST, {
		provider: "digitalocean",
		fields: [{ key: "dns_digitalocean_token", value: "" }],
		id: mine.id,
	});
	assert.equal(res.status, 400, res.text);
	assert.ok(res.body.error.message.includes("is required"));
});

it("hides another owner's credential id with 404 and refuses a view session with 403", async () => {
	const mine = await credential(admin);
	zones(["x.example"]);
	const own = await api.limited({ visibility: "user", certificates: "manage" });
	const body = { provider: "cloudflare", fields: typed(""), id: mine.id };
	assert.equal((await own.post(TEST, body)).status, 404);
	assert.equal((await own.post(DOMAINS, body)).status, 404);
	assert.ok(await untouched(), "the provider was asked");
	const viewer = await api.limited({ visibility: "user", certificates: "view" });
	assert.equal((await viewer.post(TEST, { provider: "cloudflare", fields: typed() })).status, 403);
	assert.equal((await viewer.post(DOMAINS, { provider: "cloudflare", fields: typed() })).status, 403);
	assert.equal((await api.client().post(TEST, { provider: "cloudflare", fields: typed() })).status, 401);
});

it("asks for the key again when the PowerDNS endpoint changes", async () => {
	api.outside.dns.set("pdns.example", "198.51.100.30");
	const mine = await credential(admin, [], {
		provider: "powerdns",
		fields: [
			{ key: "dns_pdns_endpoint", value: "https://pdns.example/api" },
			{ key: "dns_pdns_api_key", value: "PDNS-KEY-123" },
		],
	});
	const res = await admin.post(DOMAINS, {
		provider: "powerdns",
		id: mine.id,
		fields: [
			{ key: "dns_pdns_endpoint", value: "https://other.example/api" },
			{ key: "dns_pdns_api_key", value: "" },
		],
	});
	assert.equal(res.status, 400, res.text);
	assert.ok(res.body.error.message.includes("requires entering"));
});

it("treats a stored value that cannot be decrypted as no stored secret", async () => {
	const mine = await credential(admin, [], {
		provider: "digitalocean",
		fields: [{ key: "dns_digitalocean_token", value: "do-stored-token" }],
	});
	await api.db("npmpro_dns_credential").where({ id: mine.id }).update({ values: "garbage" });
	api.outside.dns.set("api.digitalocean.com", "198.51.100.21");
	api.outside.http
		.get("https://api.digitalocean.com")
		.intercept({ path: DO_DOMAINS, method: "GET", headers: { authorization: `Bearer ${TYPED}` } })
		.reply(200, { domains: [], links: {}, meta: { total: 0 } }, json);
	const field = (value) => [{ key: "dns_digitalocean_token", value }];
	const worked = await admin.post(TEST, { provider: "digitalocean", fields: field(TYPED), id: mine.id });
	assert.equal(worked.status, 200, worked.text);
	assert.equal(worked.body.state, "works");
	const blank = await admin.post(TEST, { provider: "digitalocean", fields: field(""), id: mine.id });
	assert.equal(blank.status, 400, blank.text);
	assert.ok(blank.body.error.message.includes("is required"));
});

it("marks zones as other for the user's other credential, here for the credential's own, else new", async () => {
	const owner = await credential(admin, ["other.example"]);
	const own = await credential(admin, ["mine.example"]);
	zones(["other.example", "mine.example", "new.example"]);
	const fresh = await admin.post(DOMAINS, { provider: "cloudflare", fields: typed() });
	assert.equal(fresh.status, 200, fresh.text);
	assert.deepEqual(fresh.body.zones, [
		{ name: "mine.example", state: "other", credential_name: own.name },
		{ name: "new.example", state: "new" },
		{ name: "other.example", state: "other", credential_name: owner.name },
	]);
	zones(["other.example", "mine.example", "new.example"]);
	const saved = await admin.post(DOMAINS, { provider: "cloudflare", fields: typed(""), id: own.id });
	assert.equal(saved.status, 200, saved.text);
	assert.equal(saved.body.zones.find((zone) => zone.name === "mine.example").state, "here");
});

it("answers supported false for a provider without a zone list, without a call", async () => {
	zones(["x.example"]);
	const res = await admin.post(DOMAINS, {
		provider: "acmedns",
		ini: "dns_acmedns_api_url = https://auth.acme-dns.io\n",
	});
	assert.equal(res.status, 200, res.text);
	assert.deepEqual(res.body, { supported: false, truncated: false, zones: [] });
	assert.ok(await untouched(), "the provider was asked");
});

it("cuts a list of more than 1000 zones", async () => {
	const pages = 21;
	for (let page = 1; page <= pages; page++) {
		intercept(`/client/v4/zones?page=${page}&per_page=50`, 200, {
			success: true,
			result: Array.from({ length: 50 }, (_, n) => ({ name: `zone-${page}-${n}.example` })),
			result_info: { page, total_pages: pages },
		});
	}
	const res = await admin.post(DOMAINS, { provider: "cloudflare", fields: typed() });
	assert.equal(res.status, 200, res.text);
	assert.equal(res.body.truncated, true);
	assert.equal(res.body.zones.length, 1000);
});

it("refuses an unknown provider and fields together with ini", async () => {
	for (const path of [TEST, DOMAINS]) {
		const unknown = await admin.post(path, { provider: "nonesuch", fields: [] });
		assert.equal(unknown.status, 400, unknown.text);
		const both = await admin.post(path, { provider: "cloudflare", fields: typed(), ini: `${FIELD} = x` });
		assert.equal(both.status, 400, both.text);
		assert.ok(both.body.error.message.includes("Send either fields or ini, not both"));
	}
});
