import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

const URL = "/nginx/ddns/suggestions";
const RECORDS = "/nginx/ddns-records";
const STAMP = "2026-01-01 00:00:00";
const HOST_COLUMNS = {
	proxy_host: { forward_host: "10.0.0.1", forward_port: 80, forward_scheme: "http" },
	redirection_host: { forward_domain_name: "t.example.org" },
	dead_host: {},
};

let api;
let admin;
let credentials = 0;

const credential = async (session, domains, body = {}) => {
	credentials += 1;
	const done = await session.post("/nginx/dns-credentials", {
		name: `Credential ${credentials}`,
		provider: "cloudflare",
		fields: [{ key: "dns_cloudflare_api_token", value: "cf-token-suggestions-1234567890" }],
		...body,
	});
	if (done.status !== 201) throw new Error(`credential create answered ${done.status}: ${done.text}`);
	if (domains.length > 0) {
		const added = await session.post("/nginx/dns-domains", { dns_credential_id: done.body.id, names: domains });
		if (added.status !== 201) throw new Error(`domains create answered ${added.status}: ${added.text}`);
	}
	return done.body;
};
const host = (table, owner, names) =>
	api.db(table).insert({
		owner_user_id: owner,
		created_on: STAMP,
		modified_on: STAMP,
		domain_names: JSON.stringify(names),
		meta: "{}",
		...HOST_COLUMNS[table],
	});
const clear = async () => {
	for (const table of ["npmpro_ddns_record", "npmpro_dns_domain", "npmpro_dns_credential"]) await api.db(table).del();
	for (const table of Object.keys(HOST_COLUMNS)) await api.db(table).del();
};
const namesOf = (done) => done.body.map((entry) => entry.name);

before(async () => {
	api = await startApi();
	admin = await api.admin();
});
after(() => api?.stop());

it("suggests the host names under a zone with the credential and the longest zone, none for other names", async () => {
	await clear();
	const wide = await credential(admin, ["example.com"]);
	const narrow = await credential(admin, ["lab.example.com"]);
	await host("proxy_host", 1, ["App.Example.com", "x.lab.example.com", "*.example.com", "~^re.*$", "other.org"]);
	await host("redirection_host", 1, ["old.example.com", "EXAMPLE.com"]);
	await host("dead_host", 1, ["gone.example.com"]);
	const done = await admin.get(URL);
	assert.equal(done.status, 200, done.text);
	assert.deepEqual(done.body, [
		{ name: "app.example.com", zone: "example.com", dns_credential_id: wide.id, credential_name: wide.name },
		{ name: "example.com", zone: "example.com", dns_credential_id: wide.id, credential_name: wide.name },
		{ name: "gone.example.com", zone: "example.com", dns_credential_id: wide.id, credential_name: wide.name },
		{ name: "old.example.com", zone: "example.com", dns_credential_id: wide.id, credential_name: wide.name },
		{
			name: "x.lab.example.com",
			zone: "lab.example.com",
			dns_credential_id: narrow.id,
			credential_name: narrow.name,
		},
	]);
});

it("leaves out a name a record already has, whatever its type", async () => {
	await clear();
	const made = await credential(admin, ["example.com"]);
	await host("proxy_host", 1, ["kept.example.com", "free.example.com", "alias.example.com"]);
	const first = await admin.post(RECORDS, { name: "kept.example.com", dns_credential_id: made.id });
	assert.equal(first.status, 201, first.text);
	const second = await admin.post(RECORDS, {
		name: "alias.example.com",
		dns_credential_id: made.id,
		kind: "alias",
		target: "home.example.net",
	});
	assert.equal(second.status, 201, second.text);
	assert.deepEqual(namesOf(await admin.get(URL)), ["free.example.com"]);
});

it("answers nothing without a credential with zones, and none for a zoneless or DNS-only provider", async () => {
	await clear();
	await host("proxy_host", 1, ["a.example.com"]);
	assert.deepEqual((await admin.get(URL)).body, []);
	const duck = await credential(admin, [], {
		provider: "duckdns",
		fields: [{ key: "dns_duckdns_token", value: "duck-token-suggestions" }],
	});
	await api.db("npmpro_dns_domain").insert({
		dns_credential_id: duck.id,
		name: "example.com",
		source: "manual",
		created_on: STAMP,
		modified_on: STAMP,
	});
	assert.deepEqual((await admin.get(URL)).body, []);
});

it("applies the visibility of credentials and hosts and the host type permissions", async () => {
	await clear();
	const own = await api.limited({
		visibility: "user",
		certificates: "manage",
		proxy_hosts: "view",
		access_lists: "view",
		dead_hosts: "view",
	});
	await credential(admin, ["admin.example"]);
	const mine = await credential(own, ["mine.example"]);
	await host("proxy_host", 1, ["a.admin.example", "a.mine.example"]);
	await host("proxy_host", own.user.id, ["b.mine.example", "b.admin.example"]);
	await host("dead_host", own.user.id, ["c.mine.example"]);
	await host("redirection_host", own.user.id, ["d.mine.example"]);
	const done = await own.get(URL);
	assert.equal(done.status, 200, done.text);
	// own hosts only, own zones only; redirection hosts are not viewable
	assert.deepEqual(done.body, [
		{ name: "b.mine.example", zone: "mine.example", dns_credential_id: mine.id, credential_name: mine.name },
		{ name: "c.mine.example", zone: "mine.example", dns_credential_id: mine.id, credential_name: mine.name },
	]);
	const all = await admin.get(URL);
	assert.deepEqual(namesOf(all), [
		"a.admin.example",
		"a.mine.example",
		"b.admin.example",
		"b.mine.example",
		"c.mine.example",
		"d.mine.example",
	]);
});

it("needs the view permission of certificates and stops at 100 names", async () => {
	await clear();
	const hidden = await api.limited({ visibility: "all", certificates: "hidden" });
	assert.equal((await hidden.get(URL)).status, 403);
	await credential(admin, ["many.example"]);
	const names = Array.from({ length: 120 }, (_, i) => `h${String(i).padStart(3, "0")}.many.example`);
	await host("proxy_host", 1, names);
	const done = await admin.get(URL);
	assert.equal(done.body.length, 100);
	assert.equal(done.body[99].name, "h099.many.example");
});

it("reads a trailing-dot host name as the name without the dot", async () => {
	await clear();
	const made = await credential(admin, ["example.com"]);
	await host("proxy_host", 1, ["dotted.example.com."]);
	assert.deepEqual((await admin.get(URL)).body, [
		{ name: "dotted.example.com", zone: "example.com", dns_credential_id: made.id, credential_name: made.name },
	]);
});

it("takes the first credential (lowest zone row) when two credentials hold the same zone", async () => {
	await clear();
	const own = await api.limited({
		visibility: "user",
		certificates: "manage",
		proxy_hosts: "view",
		access_lists: "view",
	});
	const first = await credential(admin, ["tie.example"]);
	await credential(own, ["tie.example"]);
	await host("proxy_host", 1, ["a.tie.example"]);
	const done = await admin.get(URL);
	assert.deepEqual(done.body, [
		{ name: "a.tie.example", zone: "tie.example", dns_credential_id: first.id, credential_name: first.name },
	]);
});

const SECRET_TEXT = /cf-token-suggestions/u;
const EXISTS_TEXT = /already exists/u;
const APPLY = "/nginx/ddns/suggestions/apply";
const auditCreated = () => api.db("audit_log").where({ object_type: "ddns-record", action: "created" });

it("applies the suggested names in one request with the chosen IP version, audited per record", async () => {
	await clear();
	const made = await credential(admin, ["example.com"]);
	await host("proxy_host", 1, ["a.example.com", "b.example.com"]);
	const audited = (await auditCreated()).length;
	const done = await admin.post(APPLY, { names: ["a.example.com", "b.example.com"], ip_version: "both" });
	assert.equal(done.status, 200, done.text);
	assert.deepEqual(done.body.failed, []);
	assert.deepEqual(done.body.skipped, []);
	assert.deepEqual(done.body.created.map((entry) => entry.name).sort(), ["a.example.com", "b.example.com"]);
	const listed = (await admin.get(RECORDS)).body;
	assert.deepEqual(listed.map((record) => record.name).sort(), ["a.example.com", "b.example.com"]);
	for (const record of listed) {
		assert.equal(record.ip_version, "both");
		assert.equal(record.kind, "address");
		assert.equal(record.enabled, true);
		assert.equal(record.ttl, null);
		assert.equal(record.dns_credential_id, made.id);
		assert.equal(record.zone, "example.com");
	}
	assert.equal((await auditCreated()).length - audited, 2);
	// the answer holds no secret
	assert.doesNotMatch(done.text, SECRET_TEXT);
	assert.deepEqual((await admin.get(URL)).body, []);
});

it("defaults the IP version to IPv4 and refuses an unknown one", async () => {
	await clear();
	await credential(admin, ["example.com"]);
	await host("proxy_host", 1, ["a.example.com"]);
	const bad = await admin.post(APPLY, { names: ["a.example.com"], ip_version: "ipv5" });
	assert.equal(bad.status, 400, bad.text);
	const done = await admin.post(APPLY, { names: ["a.example.com"] });
	assert.equal(done.status, 200, done.text);
	assert.equal((await admin.get(RECORDS)).body[0].ip_version, "ipv4");
});

it("skips a name that is no longer suggested and creates the rest", async () => {
	await clear();
	const made = await credential(admin, ["example.com"]);
	await host("proxy_host", 1, ["a.example.com", "b.example.com"]);
	const taken = await admin.post(RECORDS, { name: "b.example.com", dns_credential_id: made.id });
	assert.equal(taken.status, 201, taken.text);
	const done = await admin.post(APPLY, {
		names: ["A.example.com ", "b.example.com", "nohost.example.com", "a.example.com"],
	});
	assert.equal(done.status, 200, done.text);
	assert.deepEqual(
		done.body.created.map((entry) => entry.name),
		["a.example.com"],
	);
	assert.deepEqual(done.body.skipped, ["b.example.com", "nohost.example.com"]);
	assert.deepEqual(done.body.failed, []);
});

it("skips a name the user may not see and refuses a view-only user", async () => {
	await clear();
	const own = await api.limited({
		visibility: "user",
		certificates: "manage",
		proxy_hosts: "view",
		access_lists: "view",
	});
	const viewer = await api.limited({
		visibility: "all",
		certificates: "view",
		proxy_hosts: "view",
		access_lists: "view",
	});
	await credential(admin, ["admin.example"]);
	await credential(own, ["mine.example"]);
	await host("proxy_host", 1, ["a.admin.example"]);
	await host("proxy_host", own.user.id, ["b.mine.example"]);
	const done = await own.post(APPLY, { names: ["a.admin.example", "b.mine.example"] });
	assert.equal(done.status, 200, done.text);
	assert.deepEqual(
		done.body.created.map((entry) => entry.name),
		["b.mine.example"],
	);
	assert.deepEqual(done.body.skipped, ["a.admin.example"]);
	const refused = await viewer.post(APPLY, { names: ["a.admin.example"] });
	assert.equal(refused.status, 403, refused.text);
	assert.equal((await admin.get(RECORDS)).body.length, 1);
});

it("reports a name whose create fails and still creates the others", async () => {
	await clear();
	const own = await api.limited({
		visibility: "user",
		certificates: "manage",
		proxy_hosts: "view",
		access_lists: "view",
	});
	const theirs = await credential(admin, ["mine.example"]);
	await credential(own, ["mine.example"]);
	await host("proxy_host", own.user.id, ["x.mine.example", "y.mine.example"]);
	// a record the user cannot see holds the name: the suggestion stays, the create is refused
	const hidden = await admin.post(RECORDS, { name: "x.mine.example", dns_credential_id: theirs.id });
	assert.equal(hidden.status, 201, hidden.text);
	const done = await own.post(APPLY, { names: ["x.mine.example", "y.mine.example"] });
	assert.equal(done.status, 200, done.text);
	assert.deepEqual(
		done.body.created.map((entry) => entry.name),
		["y.mine.example"],
	);
	assert.equal(done.body.failed.length, 1);
	assert.equal(done.body.failed[0].name, "x.mine.example");
	assert.match(done.body.failed[0].message, EXISTS_TEXT);
	assert.deepEqual(done.body.skipped, []);
});

it("refuses a request without names or with too many", async () => {
	const none = await admin.post(APPLY, { names: [] });
	assert.equal(none.status, 400, none.text);
	const many = await admin.post(APPLY, { names: Array.from({ length: 101 }, (_, i) => `n${i}.example.com`) });
	assert.equal(many.status, 400, many.text);
});
