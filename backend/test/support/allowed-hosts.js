import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { it } from "node:test";
import { generateApiToken } from "../../lib/api-token.js";
import { newAdmin } from "./auth.js";
import { makeCertificate } from "./certbot.js";

// The allowed proxy hosts of a user (user_permission.meta) through the real API, on each database engine. Runs on
// SQLite (api-allowed-hosts.test.js), Postgres and MySQL (servers-*.test.js). Pass the live values through ctx.
const PROXY = "/nginx/proxy-hosts";
const LEVELS = { visibility: "user", proxy_hosts: "manage", access_lists: "manage", certificates: "manage" };
const CERTIFICATE_KEYS = "domain_names,expires_on,id,nice_name,npmpro_valid_from,provider";
const OWNERS_SECRETS = /secret-user|192\.0\.2\.77|secret-note|admin@example\.com/u;
const LIST_IN_ANSWER = /proxy_host_ids|"meta"/u;
const HOST_NAME = /closed|allowed\d/u;
let counter = 0;

const ok = (answer) => {
	// a helper, not a test: it throws instead of asserting
	if (answer.status >= 300) throw new Error(`answered ${answer.status}: ${answer.text}`);
	return answer.body;
};
const keysOf = (row) =>
	Object.keys(row)
		.sort((a, b) => a.localeCompare(b))
		.join();
const name = () => {
	counter += 1;
	return `allowed${counter}.example.com`;
};
const bodyOf = (overrides = {}) => ({
	domain_names: [name()],
	forward_scheme: "http",
	forward_host: "10.0.0.1",
	forward_port: 80,
	...overrides,
});
const listIds = (item) => (item.access_lists ?? []).map((list) => list.id);
const ids = (rows) => rows.map((row) => row.id).sort((a, b) => a - b);

const allowedHostTests = (ctx) => {
	const host = async (overrides) => ok(await ctx.admin.post(PROXY, bodyOf(overrides)));
	const allow = async (user, hostIds, extra = {}) =>
		ok(await ctx.admin.put(`/users/${user.user.id}/permissions`, { ...extra, meta: { proxy_host_ids: hostIds } }));
	const storedList = async (user) => {
		const row = await ctx.api.db("user_permission").where({ user_id: user.user.id }).first();
		return typeof row.meta === "string" ? JSON.parse(row.meta) : row.meta;
	};
	const idOfRow = async (table, where) => (await ctx.api.db(table).where(where).first("id")).id;
	const certificate = async (nice_name, owner_user_id = 1, provider = "other") => {
		const now = "2026-12-16 10:00:00";
		await ctx.api.db("certificate").insert({
			created_on: now,
			modified_on: now,
			owner_user_id,
			provider,
			nice_name,
			domain_names: "[]",
			expires_on: "2030-01-01 00:00:00",
			meta: JSON.stringify({ note: "secret-note" }),
		});
		const id = await idOfRow("certificate", { nice_name });
		const file = provider === "mtls" ? `mtls/npm-${id}.pem` : `custom/npm-${id}/fullchain.pem`;
		for (const one of provider === "mtls" ? [file] : [file, `custom/npm-${id}/privkey.pem`]) {
			const full = path.join(ctx.api.root, "data/tls", one);
			await mkdir(path.dirname(full), { recursive: true });
			await writeFile(full, "test");
		}
		return id;
	};
	const accessList = async (session, listName) =>
		ok(
			await session.post("/nginx/access-lists", {
				name: listName,
				items: [{ username: "secret-user", password: "x" }],
				clients: [{ address: "192.0.2.77", directive: "allow" }],
			}),
		).id;
	const token = async (userId, levels) => {
		const made = generateApiToken();
		await ctx.api.db("npmpro_api_token").insert({
			user_id: userId,
			name: `allowed ${made.lookupId}`,
			lookup_id: made.lookupId,
			secret_hash: made.secretHash,
			created_on: Math.floor(Date.now() / 1000),
			expires_on: Math.floor(Date.now() / 1000) + 3600,
			visibility: "user",
			proxy_hosts: "hidden",
			redirection_hosts: "hidden",
			dead_hosts: "hidden",
			streams: "hidden",
			access_lists: "hidden",
			certificates: "hidden",
			is_admin: false,
			allow_delete: true,
			...levels,
		});
		const headers = { authorization: `Bearer ${made.token}` };
		const client = ctx.api.client();
		return {
			get: (url) => client.get(url, { headers }),
			put: (url, body) => client.put(url, body, { headers }),
			post: (url, body) => client.post(url, body, { headers }),
			delete: (url) => client.delete(url, { headers }),
			send: (method, url, options) => client.send(method, url, { ...options, headers }),
		};
	};

	it("an allowed host is in the list, the window, the counts and every action; another stays 404", async () => {
		const user = await ctx.api.limited(LEVELS);
		const [one, two] = [await host(), await host()];
		assert.deepEqual((await user.get(PROXY)).body, []);
		assert.equal((await user.get(`${PROXY}/${one.id}`)).status, 404);
		await allow(user, [one.id]);
		assert.deepEqual(ids(ok(await user.get(PROXY))), [one.id]);
		assert.deepEqual(ids(ok(await user.get(`${PROXY}?query=${one.domain_names[0]}`))), [one.id]);
		assert.deepEqual(ok(await user.get(`${PROXY}?query=${two.domain_names[0]}`)), []);
		assert.equal(ok(await user.get("/reports/hosts")).proxy, 1);
		assert.equal(ok(await user.get(`${PROXY}/${one.id}`)).id, one.id);
		const saved = ok(await user.put(`${PROXY}/${one.id}`, { npmpro_description: "by the user" }));
		assert.equal(saved.npmpro_description, "by the user");
		assert.equal(saved.owner_user_id, 1);
		assert.equal(ok(await user.post(`${PROXY}/${one.id}/disable`)).enabled, false);
		assert.equal(ok(await user.post(`${PROXY}/${one.id}/enable`)).enabled, true);
		assert.equal(ok(await user.post(`${PROXY}/${one.id}/retry`)).id, one.id);
		for (const answer of [
			await user.get(`${PROXY}/${two.id}`),
			await user.put(`${PROXY}/${two.id}`, { npmpro_description: "x" }),
			await user.post(`${PROXY}/${two.id}/disable`),
			await user.post(`${PROXY}/${two.id}/retry`),
			await user.delete(`${PROXY}/${two.id}`),
		]) {
			assert.equal(answer.status, 404, answer.text);
		}
		await ctx.api.db("proxy_host").whereIn("id", [one.id, two.id]).update({ npmpro_nginx_online: 0 });
		assert.equal(ok(await user.get("/reports/hosts")).errors.proxy, 1);
		const retried = ok(await user.post("/nginx/retry-failed", {}));
		assert.deepEqual(
			[...retried.fixed, ...retried.failed].map((entry) => entry.id),
			[one.id],
		);
		assert.equal((await user.delete(`${PROXY}/${one.id}`)).status, 200);
		assert.deepEqual(await storedList(user), { proxy_host_ids: [] });
	});

	it("a deleted host leaves the list of every user, and nothing else does", async () => {
		const users = [await ctx.api.limited(LEVELS), await ctx.api.limited(LEVELS), await ctx.api.limited(LEVELS)];
		const [gone, stays] = [await host(), await host()];
		await allow(users[0], [gone.id, stays.id]);
		await allow(users[1], [stays.id]);
		await allow(users[2], [stays.id, gone.id]);
		ok(await ctx.admin.delete(`${PROXY}/${gone.id}`));
		for (const user of users) assert.deepEqual(await storedList(user), { proxy_host_ids: [stays.id] });
	});

	it("a removed host closes with the next request", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		await allow(user, [one.id]);
		assert.equal((await user.get(`${PROXY}/${one.id}`)).status, 200);
		await allow(user, []);
		assert.equal((await user.get(`${PROXY}/${one.id}`)).status, 404);
		assert.equal((await user.put(`${PROXY}/${one.id}`, { npmpro_description: "x" })).status, 404);
		assert.deepEqual((await user.get(PROXY)).body, []);
	});

	it("View Only looks and gets 403 on every write", async () => {
		const user = await ctx.api.limited({ ...LEVELS, proxy_hosts: "view" });
		const one = await host();
		await allow(user, [one.id]);
		assert.equal((await user.get(`${PROXY}/${one.id}`)).status, 200);
		for (const answer of [
			await user.put(`${PROXY}/${one.id}`, { npmpro_description: "x" }),
			await user.post(`${PROXY}/${one.id}/disable`),
			await user.post(`${PROXY}/${one.id}/retry`),
			await user.delete(`${PROXY}/${one.id}`),
		]) {
			assert.equal(answer.status, 403, answer.text);
		}
	});

	it("the list opens no other host type with the same id", async () => {
		const user = await ctx.api.limited({ ...LEVELS, dead_hosts: "manage" });
		const one = await host();
		const dead = ok(await ctx.admin.post("/nginx/dead-hosts", { domain_names: [name()] }));
		await allow(user, [one.id, dead.id]);
		// also a list that holds the id of a 404 host
		await ctx.api
			.db("user_permission")
			.where({ user_id: user.user.id })
			.update({ meta: JSON.stringify({ proxy_host_ids: [one.id, dead.id] }) });
		assert.equal((await user.get(`/nginx/dead-hosts/${dead.id}`)).status, 404);
		assert.deepEqual((await user.get("/nginx/dead-hosts")).body, []);
		assert.equal(ok(await user.get("/reports/hosts")).dead, 0);
	});

	it("saves with the owner's certificate, CA and access lists, and refuses any other foreign id", async () => {
		const user = await ctx.api.limited(LEVELS);
		const cert = await certificate(`cert ${name()}`);
		const ca = await certificate(`ca ${name()}`, 1, "mtls");
		const otherCert = await certificate(`other ${name()}`);
		const list = await accessList(ctx.admin, "owner list");
		const locationList = await accessList(ctx.admin, "owner location list");
		const otherList = await accessList(ctx.admin, "owner other list");
		const location = {
			path: "/a",
			forward_scheme: "http",
			forward_host: "10.0.0.2",
			forward_port: 81,
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [locationList],
		};
		const one = await host({
			certificate_id: cert,
			npmpro_mtls_certificate_id: ca,
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [list],
			locations: [location],
		});
		const save = (overrides) =>
			user.put(`${PROXY}/${one.id}`, {
				certificate_id: cert,
				npmpro_mtls_certificate_id: ca,
				npmpro_access_list_type: "custom",
				npmpro_access_list_ids: [list],
				locations: [location],
				...overrides,
			});
		// not on the list: the same 404 as today, whatever the body holds
		assert.equal((await save({})).status, 404);
		await allow(user, [one.id]);
		const saved = ok(await save({}));
		assert.equal(saved.certificate_id, cert);
		assert.equal(saved.npmpro_mtls_certificate_id, ca);
		assert.deepEqual(listIds(saved), [list]);
		assert.deepEqual(listIds(saved.locations[0]), [locationList]);
		const missing = await save({ certificate_id: 999_999 });
		const foreign = await save({ certificate_id: otherCert });
		assert.equal(foreign.status, missing.status);
		assert.equal(foreign.status, 404);
		assert.equal(
			foreign.body.error.message.replace(otherCert, "#"),
			missing.body.error.message.replace("999999", "#"),
		);
		// a CA is not a kept server certificate and the other way round
		assert.equal((await save({ certificate_id: ca })).status, 404);
		assert.equal((await save({ npmpro_mtls_certificate_id: cert })).status, 404);
		const missingList = await save({ npmpro_access_list_ids: [list, 999_999] });
		const foreignList = await save({ npmpro_access_list_ids: [list, otherList] });
		assert.equal(foreignList.status, 400);
		assert.equal(foreignList.body.error.message, missingList.body.error.message);
		// moved between the host and its location: the same host, so it may stay
		ok(
			await save({
				npmpro_access_list_ids: [locationList],
				locations: [{ ...location, npmpro_access_list_ids: [list] }],
			}),
		);
		// the ids do not work on an own host of the user
		const own = ok(await user.post(PROXY, bodyOf()));
		assert.equal((await user.put(`${PROXY}/${own.id}`, { certificate_id: cert })).status, 404);
		assert.equal((await user.post(PROXY, bodyOf({ certificate_id: cert }))).status, 404);
		// the user's own certificate and list stay possible
		const mine = await certificate(`mine ${name()}`, user.user.id);
		assert.equal(ok(await save({ certificate_id: mine })).certificate_id, mine);
	});

	it("shows of the owner only the named fields, in every answer", async () => {
		const user = await ctx.api.limited(LEVELS);
		const cert = await certificate(`shown ${name()}`);
		const ca = await certificate(`shown ca ${name()}`, 1, "mtls");
		const list = await accessList(ctx.admin, "shown list");
		const mine = await accessList(user, "my list");
		const location = {
			path: "/b",
			forward_scheme: "http",
			forward_host: "10.0.0.2",
			forward_port: 81,
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [list, mine],
		};
		const one = await host({
			certificate_id: cert,
			npmpro_mtls_certificate_id: ca,
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [list],
			locations: [location],
		});
		await allow(user, [one.id]);
		const check = (row, what) => {
			assert.equal(keysOf(row.access_lists[0]), "id,name", what);
			const [foreign, own] = row.locations[0].access_lists;
			assert.equal(keysOf(foreign), "id,name", what);
			assert.equal(own.owner_user_id, user.user.id, what);
			// an answer without the relation has no keys to check
			assert.equal(keysOf(row.owner ?? { avatar: 1, id: 1, name: 1 }), "avatar,id,name", what);
			assert.equal(row.certificate ? keysOf(row.certificate) : CERTIFICATE_KEYS, CERTIFICATE_KEYS, what);
			assert.equal(OWNERS_SECRETS.test(JSON.stringify(row)), false, what);
		};
		const bearer = await token(user.user.id, { proxy_hosts: "manage", access_lists: "view", certificates: "view" });
		for (const [who, client] of Object.entries({ user, bearer })) {
			const [row] = ok(await client.get(`${PROXY}?expand=owner,access_lists,certificate,dns_records`));
			check(row, `${who} list`);
			assert.ok(row.owner && row.certificate, who);
			const got = ok(await client.get(`${PROXY}/${one.id}`));
			check(got, `${who} get`);
			assert.deepEqual(
				got.npmpro_kept_certificates.map((item) => [item.id, keysOf(item)]),
				[
					[cert, CERTIFICATE_KEYS],
					[ca, CERTIFICATE_KEYS],
				],
			);
			check(
				ok(await client.put(`${PROXY}/${one.id}`, { npmpro_description: who, locations: [location] })),
				`${who} update`,
			);
			check(ok(await client.post(`${PROXY}/${one.id}/disable`)), `${who} disable`);
			check(ok(await client.post(`${PROXY}/${one.id}/enable`)), `${who} enable`);
			check(ok(await client.post(`${PROXY}/${one.id}/retry`)), `${who} retry`);
		}
		// the administrator and the owner see the whole rows, without the extra field
		const whole = ok(await ctx.admin.get(`${PROXY}/${one.id}`));
		assert.equal("npmpro_kept_certificates" in whole, false);
		assert.equal(whole.access_lists[0].owner_user_id, 1);
		// nothing of the owner joins the user's own lists
		assert.deepEqual(ids(ok(await user.get("/nginx/access-lists"))), [mine]);
		assert.deepEqual(ok(await user.get("/nginx/certificates")), []);
		check(ok(await user.delete(`${PROXY}/${one.id}`)), "delete");
	});

	it("the certificate list cuts the hosts the user cannot open to their names", async () => {
		const user = await ctx.api.limited(LEVELS);
		const bearer = await token(user.user.id, { proxy_hosts: "manage", certificates: "view" });
		const cert = await certificate(`in use ${name()}`, user.user.id);
		const ca = await certificate(`in use ca ${name()}`, user.user.id, "mtls");
		const reachable = await host();
		const closed = await host();
		const dead = ok(await ctx.admin.post("/nginx/dead-hosts", { domain_names: [name()] }));
		const redirection = ok(
			await ctx.admin.post("/nginx/redirection-hosts", {
				domain_names: [name()],
				forward_scheme: "http",
				forward_domain_name: "target.example.org",
				forward_http_code: 301,
			}),
		);
		const stream = ok(
			await ctx.admin.post("/nginx/streams", {
				incoming_port: 5400,
				forwarding_host: "10.0.9.9",
				forwarding_port: 5000,
				tcp_forwarding: true,
			}),
		);
		const own = ok(await user.post(PROXY, bodyOf()));
		for (const row of [reachable, closed, own]) {
			await ctx.api.db("proxy_host").where({ id: row.id }).update({ certificate_id: cert });
		}
		await ctx.api.db("proxy_host").where({ id: closed.id }).update({ npmpro_mtls_certificate_id: ca });
		await ctx.api.db("dead_host").where({ id: dead.id }).update({ certificate_id: cert });
		await ctx.api.db("redirection_host").where({ id: redirection.id }).update({ certificate_id: cert });
		await ctx.api.db("redirection_host").where({ id: redirection.id }).update({ npmpro_mtls_certificate_id: ca });
		await ctx.api.db("dead_host").where({ id: dead.id }).update({ npmpro_mtls_certificate_id: ca });
		await ctx.api.db("stream").where({ id: stream.id }).update({ certificate_id: cert });
		await ctx.api.db("stream").where({ id: stream.id }).update({ npmpro_mtls_certificate_id: ca });
		await allow(user, [reachable.id]);
		const EXPAND =
			"proxy_hosts,redirection_hosts,dead_hosts,streams,mtls_proxy_hosts,mtls_redirection_hosts,mtls_dead_hosts,mtls_streams";
		const rowOf = async (client, certificateId) =>
			ok(await client.get(`/nginx/certificates?expand=${EXPAND}`)).find((item) => item.id === certificateId);
		for (const [who, client] of Object.entries({ user, bearer })) {
			const row = await rowOf(client, cert);
			const byId = (list, id) => list.find((item) => item.id === id);
			// the allowed host and the own host stay whole; every host of another owner is cut
			assert.ok(keysOf(byId(row.proxy_hosts, reachable.id)).includes("forward_host"), who);
			assert.ok(keysOf(byId(row.proxy_hosts, own.id)).includes("forward_host"), who);
			assert.equal(keysOf(byId(row.proxy_hosts, closed.id)), "domain_names,id", who);
			assert.equal(keysOf(byId(row.dead_hosts, dead.id)), "domain_names,id", who);
			assert.equal(keysOf(byId(row.redirection_hosts, redirection.id)), "domain_names,id", who);
			assert.equal(keysOf(byId(row.streams, stream.id)), "id,incoming_port", who);
			assert.deepEqual(
				ids(row.proxy_hosts),
				[reachable.id, closed.id, own.id].sort((a, b) => a - b),
				who,
			);
			const caRow = await rowOf(client, ca);
			assert.equal(keysOf(caRow.mtls_proxy_hosts[0]), "domain_names,id", who);
			assert.equal(keysOf(caRow.mtls_dead_hosts[0]), "domain_names,id", who);
			assert.equal(keysOf(caRow.mtls_redirection_hosts[0]), "domain_names,id", who);
			assert.equal(keysOf(caRow.mtls_streams[0]), "id,incoming_port", who);
		}
		// the list is emptied: the formerly allowed host is cut too, the count stays
		await allow(user, []);
		const emptied = await rowOf(user, cert);
		assert.equal(keysOf(emptied.proxy_hosts.find((item) => item.id === reachable.id)), "domain_names,id");
		assert.equal(emptied.proxy_hosts.length, 3);
		assert.ok(keysOf(emptied.proxy_hosts.find((item) => item.id === own.id)).includes("forward_host"));
		// an administrator sees every row whole
		const whole = await rowOf(ctx.admin, cert);
		assert.ok(keysOf(whole.streams[0]).includes("forwarding_host"));
		assert.ok(keysOf(whole.dead_hosts[0]).includes("owner_user_id"));
	});

	it("the certificate list for All Items and client certificate CAs", async () => {
		const everything = await ctx.api.limited({ ...LEVELS, visibility: "all" });
		const cert = await certificate(`all items ${name()}`);
		const other = await host();
		await ctx.api.db("proxy_host").where({ id: other.id }).update({ certificate_id: cert });
		const row = ok(await everything.get("/nginx/certificates?expand=proxy_hosts")).find((item) => item.id === cert);
		assert.ok(keysOf(row.proxy_hosts.find((item) => item.id === other.id)).includes("forward_host"));
		// a host the user reaches stays whole under an mtls_ relation
		const user = await ctx.api.limited(LEVELS);
		const ca = await certificate(`reached ca ${name()}`, user.user.id, "mtls");
		const reached = await host();
		await ctx.api.db("proxy_host").where({ id: reached.id }).update({ npmpro_mtls_certificate_id: ca });
		await allow(user, [reached.id]);
		const caRow = ok(await user.get("/nginx/certificates?expand=mtls_proxy_hosts")).find((item) => item.id === ca);
		assert.ok(keysOf(caRow.mtls_proxy_hosts.find((item) => item.id === reached.id)).includes("forward_host"));
	});

	it("everything else of the owner stays closed", async () => {
		const user = await ctx.api.limited(LEVELS);
		const cert = await certificate("closed certificate");
		const list = await accessList(ctx.admin, "closed list");
		const lists = { npmpro_access_list_type: "custom", npmpro_access_list_ids: [list] };
		const one = await host({ certificate_id: cert, ...lists });
		await allow(user, [one.id]);
		for (const url of ["/nginx/certificates", "/nginx/access-lists", "/nginx/dns-credentials"]) {
			assert.deepEqual(ok(await user.get(url)), [], url);
		}
		assert.equal((await user.get(`/nginx/certificates/${cert}`)).status, 404);
		assert.equal((await user.get(`/nginx/access-lists/${list}`)).status, 404);
		assert.equal((await user.delete(`/nginx/certificates/${cert}`)).status, 404);
		for (const url of [
			"/audit-log",
			"/monitoring/traffic",
			"/monitoring/summary",
			"/monitoring/logs/sources",
			`/settings/landing-pages/preview/proxy-host/${one.id}/upstream_error`,
		]) {
			assert.equal((await user.get(url)).status, 403, url);
		}
	});

	it("an owner with Created Items Only keeps the objects an allowed user put on the host, and sees their names only", async () => {
		const owner = await ctx.api.limited(LEVELS);
		const guest = await ctx.api.limited(LEVELS);
		const one = ok(await owner.post(PROXY, bodyOf()));
		const second = ok(await owner.post(PROXY, bodyOf()));
		await allow(guest, [one.id]);
		const cert = await certificate(`guest cert ${name()}`, guest.user.id);
		const ca = await certificate(`guest ca ${name()}`, guest.user.id, "mtls");
		const spare = await certificate(`guest spare ${name()}`, guest.user.id);
		const list = await accessList(guest, "guest list");
		const locationList = await accessList(guest, "guest location list");
		const spareList = await accessList(guest, "guest spare list");
		const location = {
			path: "/g",
			forward_scheme: "http",
			forward_host: "10.0.0.2",
			forward_port: 81,
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [locationList],
		};
		const body = {
			certificate_id: cert,
			npmpro_mtls_certificate_id: ca,
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [list],
			locations: [location],
		};
		// an own host without objects of others: the answer holds no extra field
		assert.equal("npmpro_kept_certificates" in ok(await owner.get(`${PROXY}/${second.id}`)), false);
		ok(await guest.put(`${PROXY}/${one.id}`, body));
		const check = (item, what) => {
			assert.equal(keysOf(item.access_lists[0]), "id,name", what);
			assert.equal(keysOf(item.locations[0].access_lists[0]), "id,name", what);
			assert.equal(item.certificate ? keysOf(item.certificate) : CERTIFICATE_KEYS, CERTIFICATE_KEYS, what);
			assert.equal(OWNERS_SECRETS.test(JSON.stringify(item)), false, what);
		};
		const [row] = ok(await owner.get(`${PROXY}?expand=owner,access_lists,certificate`)).filter(
			(item) => item.id === one.id,
		);
		check(row, "list");
		// the owner object of an own host is not cut
		assert.equal(row.owner.id, owner.user.id);
		assert.ok("email" in row.owner);
		const got = ok(await owner.get(`${PROXY}/${one.id}`));
		check(got, "get");
		assert.deepEqual(
			got.npmpro_kept_certificates.map((item) => [item.id, keysOf(item)]),
			[
				[cert, CERTIFICATE_KEYS],
				[ca, CERTIFICATE_KEYS],
			],
		);
		// the same body with a new description: everything stays
		const saved = ok(await owner.put(`${PROXY}/${one.id}`, { ...body, npmpro_description: "by the owner" }));
		check(saved, "update");
		assert.equal(saved.certificate_id, cert);
		assert.equal(saved.npmpro_mtls_certificate_id, ca);
		assert.deepEqual(listIds(saved), [list]);
		assert.deepEqual(listIds(saved.locations[0]), [locationList]);
		check(ok(await owner.post(`${PROXY}/${one.id}/disable`)), "disable");
		check(ok(await owner.post(`${PROXY}/${one.id}/enable`)), "enable");
		check(ok(await owner.post(`${PROXY}/${one.id}/retry`)), "retry");
		// another id of the guest that is not on the host is refused like a missing one
		const missing = await owner.put(`${PROXY}/${one.id}`, { ...body, certificate_id: 999_999 });
		const foreign = await owner.put(`${PROXY}/${one.id}`, { ...body, certificate_id: spare });
		assert.equal(foreign.status, 404);
		assert.equal(foreign.status, missing.status);
		assert.equal(foreign.body.error.message.replace(spare, "#"), missing.body.error.message.replace("999999", "#"));
		// a CA and a location list of the guest that are not on the host: refused like a missing id
		const spareCa = await certificate(`guest spare ca ${name()}`, guest.user.id, "mtls");
		const spareLocationList = await accessList(guest, "guest spare location list");
		const missingCa = await owner.put(`${PROXY}/${one.id}`, { ...body, npmpro_mtls_certificate_id: 999_999 });
		const foreignCa = await owner.put(`${PROXY}/${one.id}`, { ...body, npmpro_mtls_certificate_id: spareCa });
		assert.equal(foreignCa.status, 404);
		assert.equal(foreignCa.status, missingCa.status);
		assert.equal(
			foreignCa.body.error.message.replace(spareCa, "#"),
			missingCa.body.error.message.replace("999999", "#"),
		);
		const locationOf = (listIdsOf) => [{ ...location, npmpro_access_list_ids: listIdsOf }];
		const missingLocation = await owner.put(`${PROXY}/${one.id}`, {
			...body,
			locations: locationOf([locationList, 999_999]),
		});
		const foreignLocation = await owner.put(`${PROXY}/${one.id}`, {
			...body,
			locations: locationOf([locationList, spareLocationList]),
		});
		assert.equal(foreignLocation.status, missingLocation.status);
		assert.equal(foreignLocation.body.error.message, missingLocation.body.error.message);
		const missingList = await owner.put(`${PROXY}/${one.id}`, {
			...body,
			npmpro_access_list_ids: [list, 999_999],
		});
		const foreignList = await owner.put(`${PROXY}/${one.id}`, {
			...body,
			npmpro_access_list_ids: [list, spareList],
		});
		assert.equal(foreignList.status, 400);
		assert.equal(foreignList.body.error.message, missingList.body.error.message);
		// the same ids are refused on another host of the owner
		assert.equal((await owner.put(`${PROXY}/${second.id}`, { certificate_id: cert })).status, 404);
		assert.equal((await owner.put(`${PROXY}/${second.id}`, { npmpro_mtls_certificate_id: ca })).status, 404);
		const onSecond = await owner.put(`${PROXY}/${second.id}`, {
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [list],
		});
		assert.equal(onSecond.status, 400);
		assert.equal("npmpro_kept_certificates" in ok(await owner.get(`${PROXY}/${second.id}`)), false);
		// the same save with an API token of the owner
		const ownerToken = await token(owner.user.id, {
			proxy_hosts: "manage",
			access_lists: "view",
			certificates: "view",
		});
		const byToken = ok(await ownerToken.put(`${PROXY}/${one.id}`, { ...body, npmpro_description: "by token" }));
		assert.equal(byToken.certificate_id, cert);
		assert.equal(byToken.npmpro_mtls_certificate_id, ca);
		assert.deepEqual(listIds(byToken), [list]);
		assert.deepEqual(listIds(byToken.locations[0]), [locationList]);
		assert.equal((await ownerToken.put(`${PROXY}/${one.id}`, { ...body, certificate_id: spare })).status, 404);
	});

	it("a token reaches the allowed hosts, never above its own level or with it hidden", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		const viewer = await token(user.user.id, { proxy_hosts: "view", access_lists: "view", certificates: "view" });
		const blind = await token(user.user.id, { dead_hosts: "manage", certificates: "view" });
		await allow(user, [one.id]);
		assert.deepEqual(ids(ok(await viewer.get(PROXY))), [one.id]);
		assert.equal((await viewer.put(`${PROXY}/${one.id}`, { npmpro_description: "x" })).status, 403);
		assert.equal((await blind.get(PROXY)).status, 403);
		assert.equal(ok(await blind.get("/reports/hosts")).proxy, 0);
		await allow(user, []);
		assert.equal((await viewer.get(`${PROXY}/${one.id}`)).status, 404);
	});

	it("page export stays with the own hosts", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		await allow(user, [one.id]);
		const exported = await user.post("/backups/export", {
			kind: "proxy_hosts",
			ids: [one.id],
			linked: {},
			secrets: false,
		});
		assert.notEqual(exported.status, 200, exported.text.slice(0, 200));
	});

	it("DNS check, host DNS plan and the name suggestions follow the list", async () => {
		const user = await ctx.api.limited(LEVELS);
		const [one, two] = [await host(), await host()];
		await allow(user, [one.id]);
		const body = (id) => ({ hosts: [{ type: "proxy", id }] });
		assert.equal((await user.post("/nginx/dns-check/hosts", body(one.id))).status, 200);
		assert.equal((await user.post("/nginx/dns-check/hosts", body(two.id))).status, 404);
		// a record of the user names the host it belongs to only when the user reaches that host
		const now = "2026-12-16 10:00:00";
		const times = { created_on: now, modified_on: now };
		await ctx.api.db("npmpro_dns_credential").insert({
			...times,
			owner_user_id: user.user.id,
			name: `allowed ${counter}`,
			provider: "cloudflare",
			values: "x",
		});
		const credentialId = await idOfRow("npmpro_dns_credential", { owner_user_id: user.user.id });
		await ctx.api.db("npmpro_ddns_record").insert(
			[one, two].map((row) => ({
				...times,
				owner_user_id: user.user.id,
				dns_credential_id: credentialId,
				provider: "cloudflare",
				name: row.domain_names[0],
				zone: "example.com",
				host_type: "proxy_host",
				host_id: row.id,
				origin: "created",
			})),
		);
		const records = ok(await user.get("/nginx/ddns-records"));
		assert.deepEqual(records.map((record) => record.host_label).filter(Boolean), one.domain_names);
		await ctx.api.db("npmpro_ddns_record").where({ dns_credential_id: credentialId }).del();
		await ctx.api
			.db("npmpro_dns_domain")
			.insert({ ...times, dns_credential_id: credentialId, name: "example.com", source: "typed" });
		const suggested = ok(await user.get("/nginx/ddns/suggestions")).map((entry) => entry.name);
		assert.deepEqual(suggested, one.domain_names);
		// a name that is not the host's: 400 for a host the user reaches, 404 for any other
		const reach = (row) =>
			user.post("/nginx/dns-check/reach", { host_type: "proxy_host", host_id: row.id, name: "no.example.com" });
		assert.equal((await reach(one)).status, 400);
		assert.equal((await reach(two)).status, 404);
		const plan = (row) =>
			user.post("/nginx/dns-check/plan", { host_type: "proxy_host", host_id: row.id, names: row.domain_names });
		assert.equal((await plan(one)).status, 200);
		assert.equal((await plan(two)).status, 404);
		const names = JSON.stringify(ok(await user.get("/nginx/dns-domains/suggestions")));
		assert.equal(names.includes(one.domain_names[0]), true);
		assert.equal(names.includes(two.domain_names[0]), false);
		// the kept results of a check go with the host
		assert.deepEqual(ids(ok(await user.get("/nginx/dns-check/hosts"))), [one.id]);
		await allow(user, []);
		assert.deepEqual(ok(await user.get("/nginx/dns-check/hosts")), []);
	});

	it("drops unknown ids and duplicates, keeps the list without meta, empties it with All Items or Hidden", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		await allow(user, [one.id, one.id, 2_000_000_000]);
		assert.deepEqual(await storedList(user), { proxy_host_ids: [one.id] });
		ok(await ctx.admin.put(`/users/${user.user.id}/permissions`, { streams: "view" }));
		assert.deepEqual(await storedList(user), { proxy_host_ids: [one.id] });
		ok(await ctx.admin.put(`/users/${user.user.id}/permissions`, { visibility: "all" }));
		assert.deepEqual(await storedList(user), { proxy_host_ids: [] });
		await allow(user, [one.id], { visibility: "user" });
		ok(await ctx.admin.put(`/users/${user.user.id}/permissions`, { proxy_hosts: "hidden" }));
		assert.deepEqual(await storedList(user), { proxy_host_ids: [] });
		await allow(user, [one.id]);
		assert.deepEqual(await storedList(user), { proxy_host_ids: [] });
		// five refusals per address: every body from an administrator of its own
		for (const meta of [
			{},
			{ proxy_host_ids: "1" },
			{ proxy_host_ids: [0] },
			{ proxy_host_ids: ["x"] },
			{ proxy_host_ids: [1], x: 1 },
			[1],
			null,
			{ proxy_host_ids: [2_147_483_648] },
		]) {
			const strict = await newAdmin(ctx.api, ctx.admin);
			assert.equal(
				(await strict.put(`/users/${user.user.id}/permissions`, { meta })).status,
				400,
				JSON.stringify(meta),
			);
		}
	});

	it("more than 10000 ids answer 400, and ids sent with All Items store an empty list", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		const tooMany = Array.from({ length: 10_001 }, (_, i) => i + 1);
		assert.equal(
			(await ctx.admin.put(`/users/${user.user.id}/permissions`, { meta: { proxy_host_ids: tooMany } })).status,
			400,
		);
		await allow(user, [one.id], { visibility: "all" });
		assert.deepEqual(await storedList(user), { proxy_host_ids: [] });
	});

	it("only administrators see the list", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		await allow(user, [one.id]);
		const seen = ok(await ctx.admin.get(`/users/${user.user.id}?expand=permissions`));
		assert.deepEqual(seen.permissions.meta, { proxy_host_ids: [one.id] });
		for (const answer of [
			await user.get("/users/me?expand=permissions"),
			await user.get(`/users/${user.user.id}?expand=permissions`),
			await (await token(user.user.id, { proxy_hosts: "view" })).get("/users/me?expand=permissions"),
		]) {
			ok(answer);
			assert.equal(LIST_IN_ANSWER.test(answer.text), false);
		}
		const entry = await ctx.api
			.db("audit_log")
			.where({ object_type: "user", object_id: user.user.id })
			.orderBy("id", "desc")
			.first();
		const meta = typeof entry.meta === "string" ? JSON.parse(entry.meta) : entry.meta;
		assert.deepEqual(meta.permissions.meta, { proxy_host_ids: [one.id] });
		assert.equal(
			(await user.put(`/users/${user.user.id}/permissions`, { meta: { proxy_host_ids: [one.id] } })).status,
			403,
		);
	});

	it("a damaged list counts as empty and locks nobody out", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		const own = ok(await user.post(PROXY, bodyOf()));
		const damaged = [
			null,
			"{}",
			'"abc"',
			"[1]",
			"7",
			JSON.stringify({ proxy_host_ids: `${one.id}` }),
			JSON.stringify({ proxy_host_ids: [one.id, "x"] }),
			JSON.stringify({ proxy_host_ids: [one.id, 3_000_000_000] }),
			JSON.stringify({ proxy_host_ids: Array.from({ length: 10_001 }, (_, i) => i + 1) }),
		];
		if (ctx.plainText) damaged.push("{broken", "");
		for (const meta of damaged) {
			await ctx.api.db("user_permission").where({ user_id: user.user.id }).update({ meta });
			assert.deepEqual(ids(ok(await user.get(PROXY))), [own.id], String(meta).slice(0, 40));
			assert.equal((await user.get(`${PROXY}/${one.id}`)).status, 404);
		}
		const many = Array.from({ length: 10_000 }, (_, i) => i + 1_000_000);
		many[0] = one.id;
		await ctx.api
			.db("user_permission")
			.where({ user_id: user.user.id })
			.update({ meta: JSON.stringify({ proxy_host_ids: many }) });
		assert.deepEqual(
			ids(ok(await user.get(PROXY))),
			[one.id, own.id].sort((a, b) => a - b),
		);
	});

	it("the list has no effect for an administrator and works again after the role goes", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		await allow(user, [one.id]);
		const bearer = await token(user.user.id, { proxy_hosts: "view" });
		await ctx.api
			.db("user")
			.where({ id: user.user.id })
			.update({ roles: JSON.stringify(["admin"]) });
		assert.deepEqual(ok(await bearer.get(PROXY)), []);
		assert.deepEqual(await storedList(user), { proxy_host_ids: [one.id] });
		await ctx.api.db("user").where({ id: user.user.id }).update({ roles: "[]" });
		assert.deepEqual(ids(ok(await bearer.get(PROXY))), [one.id]);
	});

	it("an own access list or CA stays as it is while it is on a host the user cannot open", async () => {
		const user = await ctx.api.limited(LEVELS);
		const list = await accessList(user, "closed own list");
		const locationList = await accessList(user, "closed own location list");
		const ca = await certificate(`closed ca ${name()}`, user.user.id, "mtls");
		const serverCert = await certificate(`closed server ${name()}`, user.user.id);
		const location = {
			path: "/l",
			forward_scheme: "http",
			forward_host: "10.0.0.2",
			forward_port: 81,
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [locationList],
		};
		const one = await host({
			certificate_id: serverCert,
			npmpro_mtls_certificate_id: ca,
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [list],
			locations: [location],
		});
		const ownerToken = await token(user.user.id, { access_lists: "manage", certificates: "manage" });
		const rows = async () => ({
			lists: await ctx.api.db("access_list").whereIn("id", [list, locationList]).orderBy("id"),
			clients: await ctx.api
				.db("access_list_client")
				.whereIn("access_list_id", [list, locationList])
				.orderBy("id"),
			links: await ctx.api
				.db("npmpro_proxy_host_access_list")
				.where({ proxy_host_id: one.id })
				.orderBy("access_list_id"),
			cert: await ctx.api.db("certificate").where({ id: ca }).first(),
		});
		const before = JSON.stringify(await rows());
		const caFile = path.join(ctx.api.root, "data/tls", `mtls/npm-${ca}.pem`);
		const pair = await makeCertificate(ctx.api.root, "closed.example.com");
		const upload = (session, id, withKey) => {
			const form = new FormData();
			form.append("certificate", new Blob([readFileSync(pair.certificate)]), "certificate.pem");
			if (withKey) form.append("certificate_key", new Blob([readFileSync(pair.key)]), "certificate_key.pem");
			return session.send("POST", `/nginx/certificates/${id}/upload`, { form });
		};
		const refused = (answer, key) => {
			assert.equal(answer.status, 400, answer.text);
			assert.equal(answer.body.error.message_i18n, key);
			assert.doesNotMatch(answer.body.error.message, HOST_NAME);
		};
		const LIST_KEY = "error.access-list-on-closed-host";
		const CA_KEY = "error.ca-on-closed-host";
		const changes = { clients: [{ address: "198.51.100.9", directive: "allow" }] };
		// the user has no list: the host is closed, on the host and on a location, by session and by token
		for (const id of [list, locationList]) {
			refused(await user.put(`/nginx/access-lists/${id}`, changes), LIST_KEY);
			refused(await user.put(`/nginx/access-lists/${id}`, { name: "only the name" }), LIST_KEY);
			refused(await ownerToken.put(`/nginx/access-lists/${id}`, changes), LIST_KEY);
			refused(await user.delete(`/nginx/access-lists/${id}`), LIST_KEY);
		}
		refused(await upload(user, ca, false), CA_KEY);
		refused(await upload(ownerToken, ca, false), CA_KEY);
		// a CA in use cannot be deleted either
		assert.equal((await user.delete(`/nginx/certificates/${ca}`)).status, 400);
		assert.equal(JSON.stringify(await rows()), before);
		assert.equal(readFileSync(caFile, "utf8"), "test");
		// a list that is on no host, a missing one and a server certificate are as before
		const free = await accessList(user, "free list");
		assert.equal((await user.put(`/nginx/access-lists/${free}`, { name: "free renamed" })).status, 200);
		assert.equal((await user.put("/nginx/access-lists/999999", { name: "x" })).status, 404);
		assert.equal((await upload(user, serverCert, true)).status, 200);
		// the host is allowed (View Only counts too): the owner of the list changes it again
		await allow(user, [one.id], { proxy_hosts: "view" });
		assert.equal((await user.put(`/nginx/access-lists/${list}`, changes)).status, 200);
		assert.equal((await user.put(`/nginx/access-lists/${locationList}`, changes)).status, 200);
		assert.equal((await upload(user, ca, false)).status, 200);
		await allow(user, [], { proxy_hosts: "manage" });
		refused(await user.put(`/nginx/access-lists/${list}`, changes), LIST_KEY);
		// an administrator changes it whatever the host, then takes the list off the host: the owner has it back
		assert.equal((await ctx.admin.put(`/nginx/access-lists/${list}`, { name: "by admin" })).status, 200);
		assert.equal((await upload(ctx.admin, ca, false)).status, 200);
		ok(
			await ctx.admin.put(`${PROXY}/${one.id}`, {
				npmpro_access_list_type: "public",
				npmpro_access_list_ids: [],
			}),
		);
		assert.equal((await user.put(`/nginx/access-lists/${list}`, { name: "back" })).status, 200);
		refused(await user.put(`/nginx/access-lists/${locationList}`, changes), LIST_KEY);
		ok(await ctx.admin.put(`${PROXY}/${one.id}`, { npmpro_mtls_certificate_id: 0, locations: [] }));
		assert.equal((await upload(user, ca, false)).status, 200);
		assert.equal((await user.delete(`/nginx/access-lists/${list}`)).status, 200);
		// an own host, and a user with All Items
		const own = ok(await user.post(PROXY, bodyOf()));
		const second = await accessList(user, "second own list");
		ok(
			await user.put(`${PROXY}/${own.id}`, {
				npmpro_access_list_type: "custom",
				npmpro_access_list_ids: [second],
			}),
		);
		assert.equal((await user.put(`/nginx/access-lists/${second}`, { name: "second renamed" })).status, 200);
		const wide = await ctx.api.limited({ ...LEVELS, visibility: "all" });
		const third = await accessList(ctx.admin, "third list");
		ok(
			await ctx.admin.put(`${PROXY}/${own.id}`, {
				npmpro_access_list_type: "custom",
				npmpro_access_list_ids: [third],
			}),
		);
		assert.equal((await wide.put(`/nginx/access-lists/${third}`, { name: "third renamed" })).status, 200);
	});

	it("a CA on a redirection host, a 404 host and a stream stays as it is", async () => {
		const user = await ctx.api.limited(LEVELS);
		const pair = await makeCertificate(ctx.api.root, "types.example.com");
		const bodies = {
			redirection_host: [
				"/nginx/redirection-hosts",
				{
					domain_names: [name()],
					forward_scheme: "http",
					forward_domain_name: "t.example.org",
					forward_http_code: 301,
				},
			],
			dead_host: ["/nginx/dead-hosts", { domain_names: [name()] }],
			stream: [
				"/nginx/streams",
				{ incoming_port: 5431, forwarding_host: "10.0.9.9", forwarding_port: 5000, tcp_forwarding: true },
			],
		};
		for (const [table, [url, body]] of Object.entries(bodies)) {
			const ca = await certificate(`type ca ${table} ${name()}`, user.user.id, "mtls");
			const made = ok(await ctx.admin.post(url, body));
			await ctx.api.db(table).where({ id: made.id }).update({ npmpro_mtls_certificate_id: ca });
			const caFile = path.join(ctx.api.root, "data/tls", `mtls/npm-${ca}.pem`);
			const rowBefore = JSON.stringify(await ctx.api.db("certificate").where({ id: ca }).first());
			const form = new FormData();
			form.append("certificate", new Blob([readFileSync(pair.certificate)]), "certificate.pem");
			const answer = await user.send("POST", `/nginx/certificates/${ca}/upload`, { form });
			assert.equal(answer.status, 400, `${table}: ${answer.text}`);
			assert.equal(answer.body.error.message_i18n, "error.ca-on-closed-host", table);
			assert.equal(readFileSync(caFile, "utf8"), "test", table);
			assert.equal(JSON.stringify(await ctx.api.db("certificate").where({ id: ca }).first()), rowBefore, table);
		}
	});
};

export { allowedHostTests };
