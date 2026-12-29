import assert from "node:assert/strict";
import { it } from "node:test";
import bcrypt from "bcryptjs";
import knexFactory from "knex";
import { mergeTypes } from "../lib/backup/merge-db.js";
import { planMerge, readInstanceRows } from "../lib/backup/merge-plan.js";
import { up as upOidcLink } from "../migrations/20261112120000_oidc_identity_link.js";
import { createSchema } from "./support/backup-schema.js";

// biome-ignore lint/security/noSecrets: a bcrypt hash sample
const HASH = "$2b$05$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234";
const BCRYPT = /^\$2[aby]\$05\$/u;
const box = { encrypt: (value) => `v1:${JSON.stringify(value)}`, decrypt: (value) => JSON.parse(value.slice(3)) };
const NOW = 1_800_000_000;
const STAMPS = { created_on: "2026-01-01 00:00:00", modified_on: "2026-01-01 00:00:00" };
const UNKNOWN_TYPE = /widgets/u;
const UNIQUE_FAILED = /UNIQUE constraint failed: npmpro_proxy_host_access_list/u;
const SCOPE = {
	adminUserId: 1,
	importerId: 1,
	page: false,
	canView: () => true,
	canManage: () => true,
	canEdit: () => true,
	visibleOwnerId: null,
};

const open = async () => {
	const knex = knexFactory({
		client: "better-sqlite3",
		connection: { filename: ":memory:" },
		useNullAsDefault: true,
	});
	await createSchema(knex);
	return knex;
};

// plans the merge against the database as it is, then applies it
const merge = async (knex, { data, types, items, choices, secrets = true, importerId = 1, page = false }) => {
	const instance = { ...(await readInstanceRows(knex)), files: {} };
	const scope = { ...SCOPE, importerId, page };
	const plan = planMerge({ data, instance, stageFiles: {}, types, items, choices, scope, secrets });
	const result = await mergeTypes({ knex, data, plan, adminUserId: 1, importerId, page, box, secrets, now: NOW });
	return { plan, result };
};

const proxyHosts = (hosts, locations = [], links = []) => ({
	proxy_host: hosts,
	npmpro_location: locations,
	npmpro_proxy_host_access_list: links,
});

const host = (id, domain, extra = {}) => ({
	id,
	owner_user_id: 1,
	domain_names: [domain],
	enabled: 1,
	certificate_id: 0,
	npmpro_mtls_certificate_id: 0,
	access_list_id: 0,
	meta: {},
	...extra,
});

const json = (value) => (typeof value === "string" ? JSON.parse(value) : value);

const hostServer = (id, hostId, position, name) => ({ id, proxy_host_id: hostId, position, host: name, port: 80 });
const locationServer = (id, locationId, position, name) => ({
	id,
	location_id: locationId,
	position,
	host: name,
	port: 81,
});
const serverRows = (knex, table, column) => knex(table).select(column, "position", "host").orderBy("id");

it("adds the extra servers of a proxy host and its locations under the new ids", async () => {
	const knex = await open();
	try {
		await knex("proxy_host").insert({ id: 1, domain_names: '["one.example.com"]' });
		await knex("npmpro_location").insert({ id: 1, proxy_host_id: 1, path: "/kept" });
		await knex("npmpro_proxy_host_server").insert(hostServer(1, 1, 0, "kept-a"));
		await knex("npmpro_location_server").insert(locationServer(1, 1, 0, "kept-b"));
		const data = {
			proxy_hosts: {
				...proxyHosts([host(1, "new.example.com")], [{ id: 1, proxy_host_id: 1, path: "/api" }]),
				npmpro_proxy_host_server: [hostServer(1, 1, 0, "s1"), hostServer(2, 1, 1, "s2")],
				npmpro_location_server: [locationServer(1, 1, 0, "l1"), locationServer(2, 99, 0, "orphan")],
			},
		};
		const { result } = await merge(knex, { data, types: ["proxy_hosts"] });
		const newId = result.maps.proxy_host.get("1");
		const newLocation = result.maps.npmpro_location.get("1");
		assert.deepEqual(await serverRows(knex, "npmpro_proxy_host_server", "proxy_host_id"), [
			{ proxy_host_id: 1, position: 0, host: "kept-a" },
			{ proxy_host_id: newId, position: 0, host: "s1" },
			{ proxy_host_id: newId, position: 1, host: "s2" },
		]);
		assert.deepEqual(await serverRows(knex, "npmpro_location_server", "location_id"), [
			{ location_id: 1, position: 0, host: "kept-b" },
			{ location_id: newLocation, position: 0, host: "l1" },
		]);
	} finally {
		await knex.destroy();
	}
});

it("a replaced proxy host keeps only the servers of the backup", async () => {
	const knex = await open();
	try {
		await knex("proxy_host").insert({ id: 7, domain_names: '["old.example.com"]', owner_user_id: 1 });
		await knex("npmpro_location").insert({ id: 4, proxy_host_id: 7, path: "/old" });
		await knex("npmpro_proxy_host_server").insert(hostServer(1, 7, 0, "old-a"));
		await knex("npmpro_location_server").insert(locationServer(1, 4, 0, "old-b"));
		const data = {
			proxy_hosts: {
				...proxyHosts([host(1, "old.example.com")], [{ id: 1, proxy_host_id: 1, path: "/new" }]),
				npmpro_proxy_host_server: [hostServer(1, 1, 0, "new-a")],
				npmpro_location_server: [locationServer(1, 1, 0, "new-b")],
			},
		};
		const { plan, result } = await merge(knex, {
			data,
			types: ["proxy_hosts"],
			choices: { "proxy_hosts:1": "replace" },
		});
		assert.equal(plan.items.find((item) => item.key === "proxy_hosts:1").action, "replace");
		const newLocation = result.maps.npmpro_location.get("1");
		assert.deepEqual(await serverRows(knex, "npmpro_proxy_host_server", "proxy_host_id"), [
			{ proxy_host_id: 7, position: 0, host: "new-a" },
		]);
		assert.deepEqual(await serverRows(knex, "npmpro_location_server", "location_id"), [
			{ location_id: newLocation, position: 0, host: "new-b" },
		]);
	} finally {
		await knex.destroy();
	}
});

const streamServer = (id, streamId, position, name) => ({ id, stream_id: streamId, position, host: name, port: 82 });
const streamRow = (id, port, extra = {}) => ({
	id,
	owner_user_id: 1,
	incoming_port: port,
	enabled: 1,
	tcp_forwarding: 1,
	meta: {},
	...extra,
});

it("adds the extra servers of a stream under its new id", async () => {
	const knex = await open();
	try {
		await knex("stream").insert({ id: 1, incoming_port: "5000" });
		await knex("npmpro_stream_server").insert(streamServer(1, 1, 0, "kept"));
		const data = {
			streams: {
				stream: [streamRow(1, "5001")],
				npmpro_stream_server: [
					streamServer(1, 1, 0, "s1"),
					streamServer(2, 1, 1, "s2"),
					streamServer(3, 99, 0, "orphan"),
				],
			},
		};
		const { result } = await merge(knex, { data, types: ["streams"] });
		const newId = result.maps.stream.get("1");
		assert.notEqual(newId, 1);
		assert.deepEqual(await serverRows(knex, "npmpro_stream_server", "stream_id"), [
			{ stream_id: 1, position: 0, host: "kept" },
			{ stream_id: newId, position: 0, host: "s1" },
			{ stream_id: newId, position: 1, host: "s2" },
		]);
	} finally {
		await knex.destroy();
	}
});

it("a replaced stream keeps only the servers of the backup, and one from an older backup takes the balancing defaults", async () => {
	const knex = await open();
	try {
		await knex("stream").insert({
			id: 7,
			incoming_port: "5007",
			npmpro_lb_method: "least_conn",
			npmpro_lb_weight: 4,
		});
		await knex("npmpro_stream_server").insert(streamServer(1, 7, 0, "old"));
		const replaced = {
			streams: { stream: [streamRow(1, "5007")], npmpro_stream_server: [streamServer(1, 1, 0, "new")] },
		};
		await merge(knex, { data: replaced, types: ["streams"], choices: { "streams:1": "replace" } });
		assert.deepEqual(await serverRows(knex, "npmpro_stream_server", "stream_id"), [
			{ stream_id: 7, position: 0, host: "new" },
		]);
		// a backup made before load balancing: no balancing columns and no server table
		const older = { streams: { stream: [streamRow(1, "5007")] } };
		await merge(knex, { data: older, types: ["streams"], choices: { "streams:1": "replace" } });
		const row = await knex("stream").where({ id: 7 }).first("npmpro_lb_method", "npmpro_lb_weight");
		assert.deepEqual(row, { npmpro_lb_method: "round_robin", npmpro_lb_weight: 1 });
		assert.equal((await knex("npmpro_stream_server").where({ stream_id: 7 })).length, 0);
	} finally {
		await knex.destroy();
	}
});

it("a replaced host from a backup made before the bot detection switch gets bot detection on", async () => {
	const knex = await open();
	const column = "npmpro_crowdsec_bot_detection_off";
	try {
		await knex("proxy_host").insert({ id: 7, domain_names: '["app.example.com"]', [column]: 1 });
		const replaced = async (value) => {
			const data = {
				proxy_hosts: proxyHosts(
					[host(1, "app.example.com", value)],
					[{ id: 3, proxy_host_id: 1, path: "/app", ...value }],
				),
			};
			await merge(knex, { data, types: ["proxy_hosts"], choices: { "proxy_hosts:1": "replace" } });
			return [(await knex("proxy_host").first())[column], (await knex("npmpro_location").first())[column]];
		};
		assert.deepEqual(await replaced({}), [0, 0]);
		assert.deepEqual(await replaced({ [column]: 1 }), [1, 1]);
	} finally {
		await knex.destroy();
	}
});

it("a replaced stream from a backup made before connection limits loses its limit", async () => {
	const knex = await open();
	try {
		await knex("stream").insert({
			id: 7,
			incoming_port: "5007",
			npmpro_rate_limit_enabled: true,
			npmpro_rate_limit_connections: 20,
			npmpro_rate_limit_dry_run: true,
		});
		const older = { streams: { stream: [streamRow(1, "5007")] } };
		await merge(knex, { data: older, types: ["streams"], choices: { "streams:1": "replace" } });
		const row = await knex("stream")
			.where({ id: 7 })
			.first("npmpro_rate_limit_enabled", "npmpro_rate_limit_connections", "npmpro_rate_limit_dry_run");
		assert.deepEqual(row, {
			npmpro_rate_limit_enabled: 0,
			npmpro_rate_limit_connections: 10,
			npmpro_rate_limit_dry_run: 0,
		});
		// a backup with the limit keeps it
		const newer = {
			streams: {
				stream: [streamRow(1, "5007", { npmpro_rate_limit_enabled: 1, npmpro_rate_limit_connections: 30 })],
			},
		};
		await merge(knex, { data: newer, types: ["streams"], choices: { "streams:1": "replace" } });
		const kept = await knex("stream")
			.where({ id: 7 })
			.first("npmpro_rate_limit_enabled", "npmpro_rate_limit_connections");
		assert.deepEqual(kept, { npmpro_rate_limit_enabled: 1, npmpro_rate_limit_connections: 30 });
	} finally {
		await knex.destroy();
	}
});

it("a host replaced from a backup without the balancing columns takes their defaults, as do its locations", async () => {
	const knex = await open();
	try {
		const options = {
			npmpro_lb_method: "hash",
			npmpro_lb_hash_key: "$remote_addr",
			npmpro_lb_weight: 3,
			npmpro_lb_max_fails: 5,
			npmpro_lb_fail_timeout: 30,
			npmpro_lb_backup: 1,
			npmpro_lb_down: 1,
		};
		await knex("proxy_host").insert({ id: 5, domain_names: '["lb.example.com"]', owner_user_id: 1, ...options });
		await knex("npmpro_location").insert({ id: 2, proxy_host_id: 5, path: "/api", ...options });
		await knex("npmpro_proxy_host_server").insert(hostServer(1, 5, 0, "extra-a"));
		// a backup made before load balancing: no balancing columns and no server tables
		const data = {
			proxy_hosts: proxyHosts([host(1, "lb.example.com")], [{ id: 1, proxy_host_id: 1, path: "/api" }]),
		};
		const { result } = await merge(knex, { data, types: ["proxy_hosts"], choices: { "proxy_hosts:1": "replace" } });
		const defaults = {
			npmpro_lb_method: "round_robin",
			npmpro_lb_hash_key: "",
			npmpro_lb_weight: 1,
			npmpro_lb_max_fails: 1,
			npmpro_lb_fail_timeout: 10,
			npmpro_lb_backup: 0,
			npmpro_lb_down: 0,
		};
		const columns = Object.keys(defaults);
		assert.deepEqual(await knex("proxy_host").where({ id: 5 }).first(columns), defaults);
		const location = result.maps.npmpro_location.get("1");
		assert.deepEqual(await knex("npmpro_location").where({ id: location }).first(columns), defaults);
		assert.equal((await knex("npmpro_proxy_host_server").where({ proxy_host_id: 5 })).length, 0);
	} finally {
		await knex.destroy();
	}
});

it("a location from a backup without the location rate limit columns takes the host's limit (mode host)", async () => {
	const knex = await open();
	try {
		const own = {
			npmpro_rate_limit_mode: "own",
			npmpro_rate_limit_rate: 5,
			npmpro_rate_limit_unit: "m",
			npmpro_rate_limit_burst: 4,
			npmpro_rate_limit_excess: "delay",
			npmpro_rate_limit_delay: 2,
		};
		await knex("proxy_host").insert({ id: 5, domain_names: '["rl.example.com"]', owner_user_id: 1 });
		await knex("npmpro_location").insert({ id: 2, proxy_host_id: 5, path: "/api", ...own });
		// a backup made before rate limits: its location rows have none of the columns
		const data = {
			proxy_hosts: proxyHosts(
				[host(1, "rl.example.com"), host(2, "added.example.com")],
				[
					{ id: 1, proxy_host_id: 1, path: "/api" },
					{ id: 3, proxy_host_id: 2, path: "/new" },
				],
			),
		};
		const { result } = await merge(knex, { data, types: ["proxy_hosts"], choices: { "proxy_hosts:1": "replace" } });
		const defaults = {
			npmpro_rate_limit_mode: "host",
			npmpro_rate_limit_rate: 10,
			npmpro_rate_limit_unit: "s",
			npmpro_rate_limit_burst: 20,
			npmpro_rate_limit_excess: "nodelay",
			npmpro_rate_limit_delay: 0,
		};
		const columns = Object.keys(defaults);
		for (const id of ["1", "3"]) {
			const location = result.maps.npmpro_location.get(id);
			assert.deepEqual(await knex("npmpro_location").where({ id: location }).first(columns), defaults, id);
		}
		assert.equal((await knex("npmpro_location").where({ id: 2 })).length, 0);
	} finally {
		await knex.destroy();
	}
});

it("adds a proxy host with new ids for it, its locations and links, linked to an existing access list", async () => {
	const knex = await open();
	try {
		await knex("proxy_host").insert([
			{ id: 1, domain_names: '["one.example.com"]' },
			{ id: 2, domain_names: '["two.example.com"]' },
		]);
		await knex("npmpro_location").insert({ id: 1, proxy_host_id: 1, path: "/kept" });
		await knex("access_list").insert({ id: 9, name: "Office" });
		const data = {
			proxy_hosts: proxyHosts(
				[host(1, "new.example.com", { access_list_id: 3 })],
				[{ id: 1, proxy_host_id: 1, path: "/api" }],
				[
					{ proxy_host_id: 1, location_id: 0, access_list_id: 3 },
					{ proxy_host_id: 1, location_id: 1, access_list_id: 3 },
					{ proxy_host_id: 1, location_id: 1, access_list_id: 4 },
				],
			),
			access_lists: {
				access_list: [
					{ id: 3, name: "office" },
					{ id: 4, name: "Gone" },
				],
				access_list_auth: [],
				access_list_client: [],
			},
		};
		const { plan, result } = await merge(knex, {
			data,
			types: ["proxy_hosts"],
			choices: { "access_lists:4": "unticked" },
		});
		assert.equal(plan.items.find((item) => item.key === "access_lists:3").action, "existing");
		const newId = result.maps.proxy_host.get("1");
		assert.equal(newId, 3);
		assert.equal(result.maps.access_list.get("3"), 9);
		assert.equal(result.maps.access_list.has("4"), false);
		const added = await knex("proxy_host").where({ id: newId }).first();
		assert.deepEqual(json(added.domain_names), ["new.example.com"]);
		assert.equal(added.access_list_id, 9);
		assert.equal(added.npmpro_nginx_online, 1);
		const locations = await knex("npmpro_location").select("id", "proxy_host_id", "path").orderBy("id");
		assert.deepEqual(locations, [
			{ id: 1, proxy_host_id: 1, path: "/kept" },
			{ id: 2, proxy_host_id: newId, path: "/api" },
		]);
		assert.equal(result.maps.npmpro_location.get("1"), 2);
		assert.deepEqual(await knex("npmpro_proxy_host_access_list").orderBy("location_id"), [
			{ proxy_host_id: newId, location_id: 0, access_list_id: 9 },
			{ proxy_host_id: newId, location_id: 2, access_list_id: 9 },
		]);
		assert.equal(result.cleared, 1);
		assert.deepEqual(result.counts, { proxy_hosts: 1 });
		assert.deepEqual(
			(await knex("proxy_host").whereIn("id", [1, 2]).orderBy("id")).map((row) => json(row.domain_names)),
			[["one.example.com"], ["two.example.com"]],
		);
		assert.equal((await knex("access_list").count({ count: "*" }).first()).count, 1);
	} finally {
		await knex.destroy();
	}
});

it("links two hosts sharing one added certificate to the same new certificate", async () => {
	const knex = await open();
	try {
		await knex("certificate").insert({ id: 5, provider: "letsencrypt", domain_names: '["other.example.com"]' });
		const data = {
			proxy_hosts: proxyHosts([
				host(1, "one.example.com", { certificate_id: 4 }),
				host(2, "two.example.com", { certificate_id: 4, npmpro_mtls_certificate_id: 8 }),
			]),
			certificates: {
				certificate: [
					{ id: 4, provider: "letsencrypt", domain_names: ["one.example.com", "two.example.com"], meta: {} },
				],
			},
		};
		const { result } = await merge(knex, { data, types: ["proxy_hosts"] });
		const certificateId = result.maps.certificate.get("4");
		assert.equal(certificateId, 6);
		assert.deepEqual(result.certificateMoves, [{ from: 4, to: 6 }]);
		assert.equal((await knex("certificate").count({ count: "*" }).first()).count, 2);
		const hosts = await knex("proxy_host").orderBy("id");
		assert.deepEqual(
			hosts.map((row) => [row.certificate_id, row.npmpro_mtls_certificate_id]),
			[
				[6, 0],
				[6, 0],
			],
		);
		assert.equal(result.cleared, 1);
		assert.deepEqual(result.counts, { certificates: 1, proxy_hosts: 2 });
	} finally {
		await knex.destroy();
	}
});

it("replaces a host in place: the instance id stays, its locations and links are the backup's", async () => {
	const knex = await open();
	try {
		await knex("proxy_host").insert({
			id: 7,
			domain_names: '["app.example.com"]',
			created_on: "2020-01-01 00:00:00",
			modified_on: "2020-01-01 00:00:00",
			npmpro_nginx_online: 0,
			npmpro_nginx_err: "broken",
		});
		await knex("npmpro_location").insert([
			{ id: 1, proxy_host_id: 7, path: "/old" },
			{ id: 2, proxy_host_id: 7, path: "/old2" },
		]);
		await knex("access_list").insert({ id: 2, name: "Office" });
		await knex("npmpro_proxy_host_access_list").insert({ proxy_host_id: 7, location_id: 1, access_list_id: 2 });
		const data = {
			proxy_hosts: proxyHosts(
				[
					host(3, "app.example.com", {
						enabled: 0,
						owner_user_id: 99,
						created_on: "2026-01-01T00:00:00.000Z",
						modified_on: "2026-01-01T00:00:00.000Z",
					}),
				],
				[{ id: 8, proxy_host_id: 3, path: "/new" }],
				[{ proxy_host_id: 3, location_id: 8, access_list_id: 5 }],
			),
			access_lists: { access_list: [{ id: 5, name: "Office" }], access_list_auth: [], access_list_client: [] },
		};
		const { result } = await merge(knex, { data, types: ["proxy_hosts"], choices: { "proxy_hosts:3": "replace" } });
		assert.equal(result.maps.proxy_host.get("3"), 7);
		const rows = await knex("proxy_host");
		assert.equal(rows.length, 1);
		assert.equal(rows[0].id, 7);
		assert.equal(rows[0].enabled, 0);
		assert.equal(rows[0].owner_user_id, 1);
		assert.equal(rows[0].npmpro_nginx_online, 1);
		assert.equal(rows[0].npmpro_nginx_err, "");
		assert.equal(rows[0].created_on, "2020-01-01 00:00:00");
		assert.notEqual(rows[0].modified_on, "2020-01-01 00:00:00");
		assert.notEqual(rows[0].modified_on, "2026-01-01 00:00:00");
		const locations = await knex("npmpro_location");
		assert.deepEqual(
			locations.map(({ proxy_host_id, path }) => [proxy_host_id, path]),
			[[7, "/new"]],
		);
		assert.deepEqual(await knex("npmpro_proxy_host_access_list"), [
			{ proxy_host_id: 7, location_id: locations[0].id, access_list_id: 2 },
		]);
		assert.deepEqual(result.counts, { proxy_hosts: 1 });
	} finally {
		await knex.destroy();
	}
});

it("changes nothing for a skipped host", async () => {
	const knex = await open();
	try {
		await knex("proxy_host").insert({ id: 7, domain_names: '["app.example.com"]', enabled: 1 });
		await knex("npmpro_location").insert({ id: 1, proxy_host_id: 7, path: "/old" });
		const before = { hosts: await knex("proxy_host"), locations: await knex("npmpro_location") };
		const data = {
			proxy_hosts: proxyHosts(
				[host(3, "app.example.com", { enabled: 0, certificate_id: 4 })],
				[{ id: 8, proxy_host_id: 3, path: "/new" }],
			),
			certificates: { certificate: [{ id: 4, provider: "letsencrypt", domain_names: ["app.example.com"] }] },
		};
		const { plan, result } = await merge(knex, { data, types: ["proxy_hosts"] });
		assert.equal(plan.items.find((item) => item.key === "proxy_hosts:3").action, "skip");
		assert.deepEqual(await knex("proxy_host"), before.hosts);
		assert.deepEqual(await knex("npmpro_location"), before.locations);
		assert.equal((await knex("certificate").count({ count: "*" }).first()).count, 0);
		assert.deepEqual(result.counts, {});
		assert.equal(result.maps.proxy_host.size, 0);
	} finally {
		await knex.destroy();
	}
});

it("adds a DNS credential named like one of the importer's own under a free name with sealed values", async () => {
	const knex = await open();
	try {
		await knex("npmpro_dns_credential").insert([
			{ id: 1, owner_user_id: 1, name: "Cloudflare", values: "v1:{}" },
			{ id: 2, owner_user_id: 1, name: "cloudflare (2)", values: "v1:{}" },
		]);
		const data = {
			certificates: {
				certificate: [
					{ id: 4, provider: "letsencrypt", domain_names: ["a.example.com"], npmpro_dns_credential_id: 3 },
				],
			},
			dns_credentials: {
				npmpro_dns_credential: [{ id: 3, owner_user_id: 1, name: "CLOUDFLARE", values: { token: "abc" } }],
			},
		};
		const { result } = await merge(knex, {
			data,
			types: ["certificates", "dns_credentials"],
			choices: { "dns_credentials:3": "add" },
		});
		const credentialId = result.maps.npmpro_dns_credential.get("3");
		const added = await knex("npmpro_dns_credential").where({ id: credentialId }).first();
		assert.equal(added.name, "CLOUDFLARE (3)");
		assert.equal(added.values, box.encrypt({ token: "abc" }));
		const certificate = await knex("certificate")
			.where({ id: result.maps.certificate.get("4") })
			.first();
		assert.equal(certificate.npmpro_dns_credential_id, credentialId);
		assert.deepEqual(result.counts, { dns_credentials: 1, certificates: 1 });

		const blank = await merge(knex, {
			data: {
				dns_credentials: { npmpro_dns_credential: [{ id: 8, owner_user_id: 1, name: "Route53", values: {} }] },
			},
			types: ["dns_credentials"],
			secrets: false,
		});
		const route53 = await knex("npmpro_dns_credential")
			.where({ id: blank.result.maps.npmpro_dns_credential.get("8") })
			.first();
		assert.equal(route53.name, "Route53");
		assert.equal(route53.values, box.encrypt({}));
	} finally {
		await knex.destroy();
	}
});

it("adds a user with a new id, sealed auth rows and a fresh token time; owners follow the user map", async () => {
	const knex = await open();
	try {
		await knex("user").insert({ id: 2, email: "bob@example.com", name: "Bob", roles: "[]" });
		const data = {
			users: {
				user: [
					{ id: 1, email: "carol@example.com", name: "Carol", roles: [], npmpro_token_valid_after: 5 },
					{ id: 6, email: "Bob@Example.com", name: "Bob", roles: [] },
					{ id: 7, email: "dave@example.com", name: "Dave", roles: [] },
				],
				auth: [
					{ id: 1, user_id: 1, type: "password", secret: "hash", meta: {} },
					{ id: 2, user_id: 1, type: "totp", secret: "BASE32", meta: {} },
				],
				user_permission: [{ id: 1, user_id: 1, visibility: "user" }],
			},
			redirection_hosts: {
				redirection_host: [
					{ id: 1, owner_user_id: 1, domain_names: ["r1.example.com"], meta: {} },
					{ id: 2, owner_user_id: 6, domain_names: ["r2.example.com"], meta: {} },
					{ id: 3, owner_user_id: 7, domain_names: ["r3.example.com"], meta: {} },
				],
			},
		};
		const { result } = await merge(knex, {
			data,
			types: ["users", "redirection_hosts"],
			items: { users: [1] },
		});
		const carolId = result.maps.user.get("1");
		assert.equal(carolId, 3);
		const carol = await knex("user").where({ id: carolId }).first();
		assert.equal(carol.email, "carol@example.com");
		assert.equal(carol.npmpro_token_valid_after, NOW);
		const auth = await knex("auth").where({ user_id: carolId }).orderBy("id");
		assert.deepEqual(
			auth.map(({ type, secret }) => [type, secret]),
			[
				["password", "hash"],
				["totp", box.encrypt({ totp: "BASE32" })],
			],
		);
		assert.equal(
			auth.every((row) => row.id > 1),
			true,
		);
		assert.deepEqual(
			(await knex("user_permission").where({ user_id: carolId })).map((row) => row.visibility),
			["user"],
		);
		assert.deepEqual(await knex("auth").where({ user_id: 1 }), [
			{ id: 1, user_id: 1, type: "password", secret: "admin-hash", meta: "{}" },
		]);
		const owners = (await knex("redirection_host").orderBy("id")).map((row) => row.owner_user_id);
		// carol by the user map, bob (not merged) by his email, dave is not on the instance: the importer
		assert.deepEqual(owners, [carolId, 2, 1]);
		assert.deepEqual(result.counts, { users: 1, redirection_hosts: 3 });
	} finally {
		await knex.destroy();
	}
});

it("clears the OIDC link of an added user, also one that an instance user holds (Review Focus 3)", async () => {
	const knex = await open();
	try {
		await upOidcLink(knex);
		const link = { npmpro_oidc_issuer: "https://idp.example.com", npmpro_oidc_subject: "s1" };
		await knex("user")
			.where({ id: 1 })
			.update({ ...link, npmpro_oidc_linked_on: "2026-11-12 12:00:00" });
		const data = {
			users: {
				user: [
					{
						id: 1,
						email: "carol@example.com",
						name: "Carol",
						roles: [],
						...link,
						npmpro_oidc_linked_on: "2026-11-01 12:00:00",
					},
				],
				auth: [],
				user_permission: [],
			},
		};
		const { result } = await merge(knex, { data, types: ["users"], items: { users: [1] } });
		const carol = await knex("user")
			.where({ id: result.maps.user.get("1") })
			.first();
		assert.equal(carol.email, "carol@example.com");
		assert.equal(carol.npmpro_oidc_issuer, null);
		assert.equal(carol.npmpro_oidc_subject, null);
		assert.equal(carol.npmpro_oidc_linked_on, null);
		assert.equal((await knex("user").where({ id: 1 }).first()).npmpro_oidc_subject, "s1");
	} finally {
		await knex.destroy();
	}
});

it("hashes a clear text access list password of the backup on a merge", async () => {
	const knex = await open();
	try {
		await knex("user").insert({ id: 2, email: "bob@example.com", name: "Bob", roles: "[]" });
		const data = {
			users: { user: [{ id: 1, email: "admin@example.com", name: "Admin", roles: [] }] },
			proxy_hosts: proxyHosts([host(1, "p.example.com", { owner_user_id: 1, access_list_id: 2 })]),
			access_lists: {
				access_list: [{ id: 2, owner_user_id: 1, name: "List" }],
				access_list_auth: [{ id: 1, access_list_id: 2, username: "u", password: "bobpass" }],
				access_list_client: [],
			},
		};
		await merge(knex, { data, types: ["proxy_hosts"], importerId: 2, page: true });
		const { password } = await knex("access_list_auth").first();
		assert.match(password, BCRYPT);
		assert.equal(await bcrypt.compare("bobpass", password), true);
	} finally {
		await knex.destroy();
	}
});

it("gives every added row the importer as owner on a page import", async () => {
	const knex = await open();
	try {
		await knex("user").insert({ id: 2, email: "bob@example.com", name: "Bob", roles: "[]" });
		const data = {
			users: { user: [{ id: 1, email: "admin@example.com", name: "Admin", roles: [] }] },
			proxy_hosts: proxyHosts([host(1, "p.example.com", { owner_user_id: 1, access_list_id: 2 })]),
			access_lists: {
				access_list: [{ id: 2, owner_user_id: 1, name: "List" }],
				access_list_auth: [
					{
						id: 1,
						access_list_id: 2,
						username: "u",
						password: HASH,
					},
				],
				access_list_client: [{ id: 1, access_list_id: 2, value: "10.0.0.0/8" }],
			},
		};
		const { result } = await merge(knex, { data, types: ["proxy_hosts"], importerId: 2, page: true });
		const listId = result.maps.access_list.get("2");
		assert.equal((await knex("access_list").where({ id: listId }).first()).owner_user_id, 2);
		assert.equal((await knex("proxy_host").first()).owner_user_id, 2);
		assert.deepEqual(
			(await knex("access_list_auth")).map(({ access_list_id, username, password }) => [
				access_list_id,
				username,
				password,
			]),
			[[listId, "u", HASH]],
		);
		assert.deepEqual(
			(await knex("access_list_client")).map(({ access_list_id, value }) => [access_list_id, value]),
			[[listId, "10.0.0.0/8"]],
		);
	} finally {
		await knex.destroy();
	}
});

it("adds a list with its countries and rule comments under the new id when the id is taken", async () => {
	const knex = await open();
	try {
		await knex("access_list").insert({ id: 3, name: "Taken" });
		await knex("npmpro_access_list_country").insert({
			id: 1,
			access_list_id: 3,
			country: "FR",
			created_on: "2026-01-01 00:00:00",
			modified_on: "2026-01-01 00:00:00",
		});
		const data = {
			proxy_hosts: proxyHosts([host(1, "geo.example.com", { access_list_id: 3 })]),
			access_lists: {
				access_list: [
					{ id: 3, name: "Geo", npmpro_geo_mode: "allow", npmpro_geo_unknown: "block", npmpro_geo_drop: 1 },
				],
				access_list_auth: [],
				access_list_client: [{ id: 1, access_list_id: 3, address: "10.0.0.0/8", npmpro_comment: "Office" }],
				npmpro_access_list_country: [
					{ id: 1, access_list_id: 3, country: "DE", npmpro_comment: "Berlin", ...STAMPS },
					{ id: 2, access_list_id: 3, country: "AT", npmpro_comment: "", ...STAMPS },
				],
			},
		};
		const { result } = await merge(knex, { data, types: ["proxy_hosts"], choices: { "access_lists:3": "add" } });
		const listId = result.maps.access_list.get("3");
		assert.notEqual(listId, 3);
		const list = await knex("access_list").where({ id: listId }).first();
		assert.deepEqual(
			[list.npmpro_geo_mode, list.npmpro_geo_unknown, Number(list.npmpro_geo_drop)],
			["allow", "block", 1],
		);
		assert.deepEqual(
			(await knex("npmpro_access_list_country").where({ access_list_id: listId }).orderBy("country")).map(
				(row) => [row.country, row.npmpro_comment],
			),
			[
				["AT", ""],
				["DE", "Berlin"],
			],
		);
		assert.deepEqual(
			(await knex("npmpro_access_list_country").where({ access_list_id: 3 })).map((row) => row.country),
			["FR"],
		);
		assert.equal(
			(await knex("access_list_client").where({ access_list_id: listId }).first()).npmpro_comment,
			"Office",
		);
	} finally {
		await knex.destroy();
	}
});

it("moves an added user's avatar to the new id and keeps an external one", async () => {
	const knex = await open();
	try {
		await knex("user").insert({
			id: 2,
			email: "bob@example.com",
			name: "Bob",
			roles: "[]",
			avatar: "/images/avatar/2.png",
		});
		const external = "https://www.gravatar.com/avatar/abc?default=mm";
		const data = {
			users: {
				user: [
					{ id: 2, email: "carol@example.com", name: "Carol", roles: [], avatar: "/images/avatar/2.png" },
					{ id: 4, email: "dave@example.com", name: "Dave", roles: [], avatar: external },
				],
				auth: [],
				user_permission: [],
			},
		};
		const { result } = await merge(knex, { data, types: ["users"] });
		const carolId = result.maps.user.get("2");
		const daveId = result.maps.user.get("4");
		assert.equal(carolId, 3);
		assert.equal((await knex("user").where({ id: carolId }).first()).avatar, `/images/avatar/${carolId}.png`);
		assert.equal((await knex("user").where({ id: daveId }).first()).avatar, external);
		assert.equal((await knex("user").where({ id: 2 }).first()).avatar, "/images/avatar/2.png");
		assert.deepEqual(result.avatarMoves, [
			{ from: 2, to: carolId },
			{ from: 4, to: daveId },
		]);
	} finally {
		await knex.destroy();
	}
});

it("replaces a user in place with the backup's auth rows, a fresh token time and no reset link; never the admin", async () => {
	const knex = await open();
	try {
		await knex("user").insert({ id: 2, email: "bob@example.com", name: "Old Bob", roles: "[]" });
		await knex("auth").insert({ id: 2, user_id: 2, type: "password", secret: "old", meta: "{}" });
		await knex("user_permission").insert({ id: 2, user_id: 2, visibility: "all" });
		// an open reset link of the replaced user, and one of the admin that the merge leaves alone
		for (const [userId, hash] of [
			[2, "a".repeat(64)],
			[1, "b".repeat(64)],
		]) {
			await knex("npmpro_password_token").insert({
				user_id: userId,
				purpose: "reset",
				token_hash: hash,
				created_on: "2026-11-26 10:00:00",
				expires_on: "2099-01-01 00:00:00",
			});
		}
		const data = {
			users: {
				user: [
					{ id: 1, email: "admin@example.com", name: "Other Admin", roles: [] },
					{
						id: 5,
						email: "bob@example.com",
						name: "New Bob",
						roles: ["admin"],
						avatar: "/images/avatar/5.png",
					},
				],
				auth: [
					{ id: 1, user_id: 1, type: "password", secret: "backup-admin", meta: {} },
					{ id: 9, user_id: 5, type: "password", secret: "new", meta: {} },
				],
				user_permission: [
					{ id: 1, user_id: 1, visibility: "user" },
					{ id: 4, user_id: 5, visibility: "user" },
				],
			},
		};
		const { result } = await merge(knex, { data, types: ["users"], choices: { "users:5": "replace" } });
		assert.equal(result.maps.user.get("5"), 2);
		assert.equal(result.maps.user.get("1"), 1);
		assert.deepEqual(result.replacedUserIds, [2]);
		const bob = await knex("user").where({ id: 2 }).first();
		assert.equal(bob.name, "New Bob");
		assert.deepEqual(json(bob.roles), ["admin"]);
		assert.equal(bob.npmpro_token_valid_after, NOW);
		assert.equal(bob.avatar, "/images/avatar/2.png");
		assert.deepEqual(result.avatarMoves, [{ from: 5, to: 2 }]);
		assert.deepEqual(
			(await knex("auth").where({ user_id: 2 })).map((row) => row.secret),
			["new"],
		);
		assert.deepEqual(
			(await knex("user_permission").where({ user_id: 2 })).map((row) => row.visibility),
			["user"],
		);
		assert.deepEqual(
			(await knex("npmpro_password_token")).map((row) => row.user_id),
			[1],
			"the reset links of the replaced user went with its old password",
		);
		const admin = await knex("user").where({ id: 1 }).first();
		assert.equal(admin.name, "Admin");
		assert.equal(admin.npmpro_token_valid_after, 0);
		assert.deepEqual(
			(await knex("auth").where({ user_id: 1 })).map((row) => row.secret),
			["admin-hash"],
		);
		assert.equal((await knex("user").count({ count: "*" }).first()).count, 2);
		assert.deepEqual(result.counts, { users: 1 });
	} finally {
		await knex.destroy();
	}
});

it("merges usernames: a swap works, one of another user is dropped, an older backup leaves them alone", async () => {
	const knex = await open();
	const user = (id, name, extra = {}) => ({ id, email: `${name}@example.com`, name, roles: [], ...extra });
	const names = async () =>
		Object.fromEntries((await knex("user")).map((row) => [row.name.toLowerCase(), row.npmpro_username]));
	const types = ["users"];
	const mergeUsers = (rows, choices) =>
		merge(knex, { data: { users: { user: rows, auth: [], user_permission: [] } }, types, choices });
	try {
		await knex("user").where({ id: 1 }).update({ npmpro_username: "boss" });
		await knex("user").insert(
			[
				[2, "ann"],
				[3, "bob"],
				[4, "cat"],
			].map(([id, name]) => ({ ...user(id, name), roles: "[]", npmpro_username: name })),
		);
		const swap = await mergeUsers(
			[
				user(12, "ann", { npmpro_username: "bob" }),
				user(13, "bob", { npmpro_username: "ann" }),
				user(14, "cat", { npmpro_username: "kitty" }),
				user(15, "dan", { npmpro_username: "Boss" }),
				user(16, "eve", { npmpro_username: "cat" }),
				user(17, "fay", { npmpro_username: "fay" }),
			],
			{ "users:12": "replace", "users:13": "replace", "users:14": "existing" },
		);
		const expected = { admin: "boss", ann: "bob", bob: "ann", cat: "cat", dan: null, eve: null, fay: "fay" };
		assert.deepEqual(await names(), expected);
		assert.deepEqual(swap.result.dropped_usernames, [
			{ id: 15, email: "dan@example.com", name: "dan" },
			{ id: 16, email: "eve@example.com", name: "eve" },
		]);
		// a backup without the column keeps the username of a replaced user
		const older = await mergeUsers([user(12, "ann")], { "users:12": "replace" });
		assert.deepEqual(await names(), expected);
		assert.deepEqual(older.result.dropped_usernames, []);
	} finally {
		await knex.destroy();
	}
});

it("takes the landing pages row with a crafted page as the NPMpro page", async () => {
	const knex = await open();
	try {
		const meta = {
			pages: {
				ban: { choice: "custom", html: '<!--# include virtual="/" -->' },
				captcha: { choice: "custom", html: "<p>c</p>" },
			},
		};
		const data = { settings_landing_pages: { setting: [{ id: "landing_pages", name: "Landing pages", meta }] } };
		const { result } = await merge(knex, {
			data,
			types: ["settings_landing_pages"],
			choices: { "setting:landing_pages": "take" },
		});
		const row = await knex("setting").where({ id: "landing_pages" }).first();
		assert.deepEqual(json(row.meta).pages.ban, { choice: "npmpro", html: "" });
		assert.deepEqual(json(row.meta).pages.captcha, { choice: "custom", html: "<p>c</p>" });
		assert.deepEqual(result.counts, { settings_landing_pages: 1 });
	} finally {
		await knex.destroy();
	}
});

it("takes an oidc setting without secrets and keeps the instance client secret", async () => {
	const knex = await open();
	await knex("setting").insert({
		id: "oidc",
		name: "OIDC",
		meta: JSON.stringify({ enabled: false, client_id: "old", client_secret: box.encrypt("kept") }),
	});
	try {
		const data = {
			settings_oidc: { setting: [{ id: "oidc", name: "OIDC", meta: { enabled: true, client_id: "new" } }] },
			settings_monitoring: {
				setting: [{ id: "geoip", name: "GeoIP", meta: { edition: "x" } }],
			},
		};
		const { result } = await merge(knex, {
			data,
			types: ["settings_oidc", "settings_monitoring"],
			choices: { "setting:oidc": "take", "setting:geoip": "take" },
			secrets: false,
		});
		const oidc = await knex("setting").where({ id: "oidc" }).first();
		assert.deepEqual(json(oidc.meta), { enabled: true, client_id: "new", client_secret: box.encrypt("kept") });
		const geoip = await knex("setting").where({ id: "geoip" }).first();
		assert.equal(geoip.name, "GeoIP");
		assert.deepEqual(json(geoip.meta), { edition: "x" });
		assert.deepEqual(result.counts, { settings_oidc: 1, settings_monitoring: 1 });

		await merge(knex, {
			data: { settings_oidc: { setting: [{ id: "oidc", meta: { client_secret: "fresh" } }] } },
			types: ["settings_oidc"],
			choices: { "setting:oidc": "take" },
		});
		assert.deepEqual(json((await knex("setting").where({ id: "oidc" }).first()).meta), {
			client_secret: box.encrypt("fresh"),
		});
	} finally {
		await knex.destroy();
	}
});

it("takes the email setting without secrets and keeps the instance mail password", async () => {
	const knex = await open();
	await knex("setting").insert({
		id: "email",
		name: "Email",
		meta: JSON.stringify({ host: "old", password: box.encrypt("kept") }),
	});
	try {
		const data = { settings_notifications: { setting: [{ id: "email", name: "Email", meta: { host: "new" } }] } };
		const choices = { "setting:email": "take" };
		await merge(knex, { data, types: ["settings_notifications"], choices, secrets: false });
		assert.deepEqual(json((await knex("setting").where({ id: "email" }).first()).meta), {
			host: "new",
			password: box.encrypt("kept"),
		});

		const withSecret = {
			settings_notifications: { setting: [{ id: "email", meta: { host: "newer", password: "fresh" } }] },
		};
		await merge(knex, { data: withSecret, types: ["settings_notifications"], choices });
		assert.deepEqual(json((await knex("setting").where({ id: "email" }).first()).meta), {
			host: "newer",
			password: box.encrypt("fresh"),
		});
	} finally {
		await knex.destroy();
	}
});

it("rolls everything back when an insert fails", async () => {
	const knex = await open();
	try {
		await knex("access_list").insert({ id: 2, name: "Office" });
		// an orphan link row with the id the added host gets: its link insert hits the primary key
		await knex("npmpro_proxy_host_access_list").insert({ proxy_host_id: 1, location_id: 0, access_list_id: 2 });
		const data = {
			users: {
				user: [{ id: 4, email: "carol@example.com", name: "Carol", roles: [] }],
				auth: [],
				user_permission: [],
			},
			dns_credentials: { npmpro_dns_credential: [{ id: 1, owner_user_id: 4, name: "CF", values: {} }] },
			proxy_hosts: proxyHosts(
				[host(1, "p.example.com")],
				[{ id: 1, proxy_host_id: 1, path: "/x" }],
				[{ proxy_host_id: 1, location_id: 0, access_list_id: 3 }],
			),
			access_lists: { access_list: [{ id: 3, name: "office" }], access_list_auth: [], access_list_client: [] },
		};
		await assert.rejects(merge(knex, { data, types: ["users", "dns_credentials", "proxy_hosts"] }), UNIQUE_FAILED);
		assert.equal((await knex("user").count({ count: "*" }).first()).count, 1);
		assert.equal((await knex("npmpro_dns_credential").count({ count: "*" }).first()).count, 0);
		assert.equal((await knex("proxy_host").count({ count: "*" }).first()).count, 0);
		assert.equal((await knex("npmpro_location").count({ count: "*" }).first()).count, 0);
		assert.equal((await knex("npmpro_proxy_host_access_list").count({ count: "*" }).first()).count, 1);
	} finally {
		await knex.destroy();
	}
});

it("refuses an item of an unknown type", async () => {
	const knex = await open();
	try {
		const plan = { items: [{ key: "widgets:1", type: "widgets", id: 1, action: "add", target: null }] };
		await assert.rejects(
			mergeTypes({ knex, data: {}, plan, adminUserId: 1, importerId: 1, box, secrets: true, now: NOW }),
			UNKNOWN_TYPE,
		);
	} finally {
		await knex.destroy();
	}
});

it("keeps the owner of a replaced host, on a page import and in Settings", async () => {
	for (const page of [true, false]) {
		const knex = await open();
		try {
			await knex("user").insert([
				{ id: 2, email: "bob@example.com", name: "Bob", roles: "[]" },
				{ id: 3, email: "carol@example.com", name: "Carol", roles: "[]" },
			]);
			await knex("proxy_host").insert({ id: 7, domain_names: '["app.example.com"]', owner_user_id: 3 });
			const data = { proxy_hosts: proxyHosts([host(3, "app.example.com", { owner_user_id: 2 })]) };
			await merge(knex, {
				data,
				types: ["proxy_hosts"],
				importerId: 2,
				page,
				choices: { "proxy_hosts:3": "replace" },
			});
			assert.equal((await knex("proxy_host").where({ id: 7 }).first()).owner_user_id, 3, `page ${page}`);
		} finally {
			await knex.destroy();
		}
	}
});

it("a host added or replaced from a backup without rate limit columns has the limit off with the defaults", async () => {
	const knex = await open();
	try {
		const on = {
			npmpro_rate_limit_enabled: 1,
			npmpro_rate_limit_rate: 99,
			npmpro_rate_limit_unit: "m",
			npmpro_rate_limit_burst: 5,
			npmpro_rate_limit_excess: "delay",
			npmpro_rate_limit_delay: 3,
			npmpro_rate_limit_status: 503,
			npmpro_rate_limit_dry_run: 1,
			npmpro_rate_limit_exclude: '["10.0.0.1"]',
			npmpro_rate_limit_private: 1,
		};
		const defaults = {
			npmpro_rate_limit_enabled: 0,
			npmpro_rate_limit_rate: 10,
			npmpro_rate_limit_unit: "s",
			npmpro_rate_limit_burst: 20,
			npmpro_rate_limit_excess: "nodelay",
			npmpro_rate_limit_delay: 0,
			npmpro_rate_limit_status: 429,
			npmpro_rate_limit_dry_run: 0,
			npmpro_rate_limit_exclude: "[]",
			npmpro_rate_limit_private: 0,
		};
		const columns = Object.keys(defaults);
		await knex("proxy_host").insert({ id: 5, domain_names: '["rl.example.com"]', owner_user_id: 1, ...on });
		await knex("redirection_host").insert({ id: 6, domain_names: '["rr.example.com"]', owner_user_id: 1, ...on });
		await knex("dead_host").insert({ id: 7, domain_names: '["rd.example.com"]', owner_user_id: 1, ...on });
		const data = {
			proxy_hosts: proxyHosts([host(1, "rl.example.com"), host(2, "added.example.com")]),
			redirection_hosts: {
				redirection_host: [{ ...host(1, "rr.example.com"), forward_domain_name: "t.example.com" }],
			},
			dead_hosts: { dead_host: [host(1, "rd.example.com")] },
		};
		await merge(knex, {
			data,
			types: ["proxy_hosts", "redirection_hosts", "dead_hosts"],
			choices: { "proxy_hosts:1": "replace", "redirection_hosts:1": "replace", "dead_hosts:1": "replace" },
		});
		assert.deepEqual(await knex("proxy_host").where({ id: 5 }).first(columns), defaults);
		assert.deepEqual(await knex("redirection_host").where({ id: 6 }).first(columns), defaults);
		assert.deepEqual(await knex("dead_host").where({ id: 7 }).first(columns), defaults);
		const added = await knex("proxy_host").whereNot({ id: 5 }).first(columns);
		assert.deepEqual(added, defaults);
		// a backup that has the columns keeps its values
		const withLimit = {
			proxy_hosts: proxyHosts([host(1, "rl.example.com", { ...on, npmpro_rate_limit_exclude: ["10.0.0.1"] })]),
		};
		await merge(knex, { data: withLimit, types: ["proxy_hosts"], choices: { "proxy_hosts:1": "replace" } });
		const kept = await knex("proxy_host").where({ id: 5 }).first(columns);
		assert.equal(kept.npmpro_rate_limit_rate, 99);
		assert.equal(kept.npmpro_rate_limit_exclude, '["10.0.0.1"]');
	} finally {
		await knex.destroy();
	}
});
