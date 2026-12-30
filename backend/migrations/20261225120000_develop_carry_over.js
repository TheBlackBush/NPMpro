import { setImmediate as turn } from "node:timers/promises";
import { migrate as logger } from "../logger.js";

const migrateName = "develop_carry_over";
// written by lib/database/legacy-develop-carry.js; a migration keeps its own copy
const CARRY_ID = "develop-carry-over";

const COUNTRY = /^[A-Z]{2}$/u;
const REFERENCE = /^up_(?<id>\d+)(?<path>\/.*)?$/u;
const AUTH_REFERENCE = /^(?<scheme>https?:\/\/)up_(?<id>\d+)$/u;
const COLUMN_LIMIT = 255;
const MAX_SERVERS = 32;
const HASH_KEYS = new Map([
	["$remote_addr", "$remote_addr"],
	["$binary_remote_addr", "$remote_addr"],
	["$request_uri", "$request_uri"],
	["$http_host", "$http_host"],
]);
const NO_BACKUP = new Set(["ip_hash", "hash", "random_two"]);
const PROXY_SCHEMES = new Set(["http", "https", "grpc", "grpcs"]);
// ms of the report without a pause
const MAX_STEP = 50;

const isUnix = (server) => server.host.startsWith("unix:");
const flag = (value) => (value ? 1 : 0);

// a number NPMpro accepts; says in changes when the stored one was outside
const within = (value, { min, max, fallback, label }, changes) => {
	const number = Number(value ?? fallback);
	const result = Math.min(max, Math.max(min, number));
	if (result !== number) changes.add(`${label} ${number} became ${result}`);
	return result;
};

const serverOf = (server, changes) => ({
	host: server.host,
	port: Number(server.port) || 0,
	weight: within(server.weight, { min: 1, max: 100, fallback: 1, label: "weight" }, changes),
	max_fails: within(server.max_fails, { min: 0, max: 100, fallback: 1, label: "max fails" }, changes),
	fail_timeout: within(server.fail_timeout, { min: 1, max: 3600, fallback: 10, label: "fail timeout" }, changes),
	backup: server.backup,
	// a draining server takes no new visitors
	down: server.down || server.drain,
});

// a server found by its SRV record has no port of its own, and NPMpro reads no SRV records
const withoutSrv = (upstream, changes) => {
	const usable = upstream.servers.filter((server) => !server.service);
	if (usable.length === upstream.servers.length) return usable;
	const names = upstream.servers.filter((server) => server.service).map((server) => server.host);
	if (usable.length === 0) {
		changes.add(`SRV records are not read, set the port of ${names.join(", ")}`);
		return upstream.servers;
	}
	changes.add(`SRV record servers are left out: ${names.join(", ")}`);
	return usable;
};

const serversOf = (upstream, changes) => {
	const seen = new Set();
	const servers = withoutSrv(upstream, changes)
		.map((server) => serverOf(server, changes))
		.filter((server) => {
			const id = `${server.host.toLowerCase()}:${server.port}`;
			if (seen.has(id)) return false;
			seen.add(id);
			return true;
		});
	if (servers.length > MAX_SERVERS) changes.add(`a save takes at most ${MAX_SERVERS} servers`);
	if (servers.some((server) => !(server.backup || server.down))) return servers;
	// nginx refuses a group of backup servers only
	if (servers.some((server) => server.backup))
		changes.add("the backup servers are active, as no other server is left");
	else changes.add("every server is down");
	return servers.map((server) => ({ ...server, backup: false }));
};

const hashOf = (upstream, kind, changes) => {
	const key = kind === "stream" ? "$remote_addr" : (HASH_KEYS.get(upstream.hash_key) ?? "$remote_addr");
	if (HASH_KEYS.get(upstream.hash_key) !== key) changes.add(`the hash key ${upstream.hash_key} became ${key}`);
	return { method: "hash", hashKey: key };
};

const methodOf = (upstream, kind, changes) => {
	if (upstream.sticky) {
		if (upstream.method === "hash") changes.add("the sticky cookie is gone, the hash keeps a visitor on a server");
		else if (upstream.servers.some((server) => server.backup)) {
			changes.add("the sticky cookie is gone: a visitor can change servers");
		} else {
			changes.add("the sticky cookie became IP hash (the same address stays on a server)");
			return { method: "ip_hash", hashKey: "" };
		}
	}
	if (upstream.method === "hash") return hashOf(upstream, kind, changes);
	if (upstream.method === "least_time") {
		changes.add("least time became least connections");
		return { method: "least_conn", hashKey: "" };
	}
	if (upstream.method === "random") {
		if (!upstream.random_two) changes.add("random became random two");
		return { method: "random_two", hashKey: "" };
	}
	return { method: upstream.method, hashKey: "" };
};

// the group as every host that used it gets it, and what is not the same as before
const groupOf = (upstream, kind) => {
	const changes = new Set();
	const servers = serversOf(upstream, changes);
	const { method, hashKey } = methodOf(upstream, kind, changes);
	const keepsBackup = !(NO_BACKUP.has(method) && servers.some((server) => server.backup));
	return {
		name: upstream.name,
		servers,
		method: keepsBackup ? method : "round_robin",
		hashKey: keepsBackup ? hashKey : "",
		changes,
		usedBy: new Set(),
	};
};

const groupsOf = (upstreams, kind) =>
	new Map((upstreams ?? []).map((upstream) => [upstream.id, groupOf(upstream, kind)]));

/**
 * Gives one owner (a proxy host, a location or a stream) the servers of the group: the first in its own host and port
 * columns, the others in its server table
 */
const applyGroup = async (knex, owner, group) => {
	const { table, serverTable, ownerColumn, hostColumn, portColumn, path = "" } = owner;
	// "unix:/socket/path" would read as one socket name, so a host with a path starts with another server
	const first = path ? (group.servers.find((server) => !isUnix(server)) ?? group.servers[0]) : group.servers[0];
	const fits = !isUnix(first) && Array.from(first.host + path).length <= COLUMN_LIMIT;
	if (path && !fits) group.changes.add(`the path of ${owner.label} is not kept, set it again`);
	const extras = group.servers.filter((server) => server !== first);
	await knex(serverTable).where(ownerColumn, owner.id).del();
	for (const [position, server] of extras.entries()) {
		await knex(serverTable).insert({
			...server,
			backup: flag(server.backup),
			down: flag(server.down),
			[ownerColumn]: owner.id,
			position,
		});
	}
	await knex(table)
		.where("id", owner.id)
		.update({
			[hostColumn]: fits ? `${first.host}${path}` : first.host,
			[portColumn]: portColumn === "forwarding_port" ? String(first.port || "") : first.port,
			npmpro_lb_method: group.method,
			npmpro_lb_hash_key: group.hashKey,
			npmpro_lb_weight: first.weight,
			npmpro_lb_max_fails: first.max_fails,
			npmpro_lb_fail_timeout: first.fail_timeout,
			npmpro_lb_backup: flag(first.backup),
			npmpro_lb_down: flag(first.down),
		});
};

// one address, since the auth request takes no group
const applyAuthRequest = async (knex, { table, id, value, label }, groups) => {
	const match = AUTH_REFERENCE.exec(value ?? "");
	const group = groups.get(Number(match?.groups.id));
	if (!group) return;
	group.usedBy.add(label);
	const usable = group.servers.filter((item) => !isUnix(item));
	const server = usable.find((item) => !(item.backup || item.down)) ?? usable[0];
	if (!server) {
		logger.warn(`[${migrateName}] ${label}: set the upstream of the auth request by hand, it has only sockets`);
		return;
	}
	const address = `${match.groups.scheme}${server.host}:${server.port || (match.groups.scheme === "https://" ? 443 : 80)}`;
	await knex(table).where({ id }).update({ npmpro_auth_request_upstream: address });
	if (group.servers.length > 1) {
		logger.warn(`[${migrateName}] ${label}: the auth request uses one server now, ${address}`);
	}
};

const proxyOwners = async (knex) => {
	const columns = ["id", "forward_scheme", "forward_host", "npmpro_auth_request_upstream"];
	const hosts = await knex("proxy_host").select(columns).orderBy("id");
	const locations = await knex("npmpro_location")
		.select([...columns, "proxy_host_id"])
		.orderBy("id");
	return [
		...hosts.map((row) => ({
			...row,
			table: "proxy_host",
			serverTable: "npmpro_proxy_host_server",
			ownerColumn: "proxy_host_id",
			label: `proxy host ${row.id}`,
		})),
		...locations.map((row) => ({
			...row,
			table: "npmpro_location",
			serverTable: "npmpro_location_server",
			ownerColumn: "location_id",
			label: `location ${row.id} of proxy host ${row.proxy_host_id}`,
		})),
	];
};

const proxyUpstreams = async (knex, upstreams) => {
	const groups = groupsOf(upstreams, "proxy");
	if (groups.size === 0) return groups;
	for (const owner of await proxyOwners(knex)) {
		const match = PROXY_SCHEMES.has(owner.forward_scheme) ? REFERENCE.exec(owner.forward_host ?? "") : null;
		const group = groups.get(Number(match?.groups.id));
		if (group) {
			group.usedBy.add(owner.label);
			await applyGroup(
				knex,
				{ ...owner, hostColumn: "forward_host", portColumn: "forward_port", path: match.groups.path ?? "" },
				group,
			);
		}
		await applyAuthRequest(knex, { ...owner, value: owner.npmpro_auth_request_upstream }, groups);
	}
	return groups;
};

const streamUpstreams = async (knex, upstreams) => {
	const groups = groupsOf(upstreams, "stream");
	if (groups.size === 0) return groups;
	for (const { id, forwarding_host: host } of await knex("stream").select("id", "forwarding_host").orderBy("id")) {
		const group = groups.get(Number(REFERENCE.exec(host ?? "")?.groups.id));
		if (!group) continue;
		group.usedBy.add(`stream ${id}`);
		await applyGroup(
			knex,
			{
				id,
				label: `stream ${id}`,
				table: "stream",
				serverTable: "npmpro_stream_server",
				ownerColumn: "stream_id",
				hostColumn: "forwarding_host",
				portColumn: "forwarding_port",
			},
			group,
		);
	}
	return groups;
};

const reportGroup = ({ name, usedBy, changes }) => {
	if (usedBy.size === 0) {
		logger.warn(`[${migrateName}] no host uses the upstream group "${name}" (any more), it is not kept`);
		return;
	}
	const users = [...usedBy].join(", ");
	if (changes.size === 0) logger.info(`[${migrateName}] upstream group "${name}" is now part of ${users}`);
	else {
		logger.warn(
			`[${migrateName}] upstream group "${name}" is now part of ${users}, check: ${[...changes].join("; ")}`,
		);
	}
};

// one log line per group, and each write can wait for its reader
const reportGroups = async (groups) => {
	let paused = performance.now();
	for (const group of groups.values()) {
		reportGroup(group);
		if (performance.now() - paused < MAX_STEP) continue;
		await turn();
		paused = performance.now();
	}
};

// "unknown" was a country there: listed, an allow list let such visitors in and a deny list kept them out
const unknownOf = ({ mode, countries }) => {
	if (!countries.includes("unknown")) return "auto";
	return mode === "allow" ? "pass" : "block";
};

const warnCountryRules = (list, withoutCountry) => {
	const label = `[${migrateName}] access list ${list.id} (${list.name})`;
	const local = ["private", "cgnat"].filter((code) => list.countries.includes(code) === (list.mode === "deny"));
	if (local.length > 0) {
		logger.warn(
			`${label} kept local addresses out (${local.join(", ")}); country rules let them pass here, use an IP rule`,
		);
	}
	if (withoutCountry) logger.warn(`${label} has country rules without a country, choose one at the next save`);
};

const countryRules = async (knex, lists) => {
	const allowLists = [];
	let used = 0;
	for (const list of lists ?? []) {
		const codes = [...new Set(list.countries.filter((code) => COUNTRY.test(code)))];
		const unknown = unknownOf(list);
		const carried = list.mode === "allow" || codes.length > 0 || unknown !== "auto";
		warnCountryRules(list, carried && codes.length === 0);
		if (!carried) continue;
		used += 1;
		if (list.mode === "allow") allowLists.push(list.id);
		await knex("npmpro_access_list_country").where("access_list_id", list.id).del();
		const { created_on, modified_on } = await knex("access_list")
			.where("id", list.id)
			.first("created_on", "modified_on");
		for (const country of codes) {
			await knex("npmpro_access_list_country").insert({
				access_list_id: list.id,
				country,
				created_on,
				modified_on,
			});
		}
		await knex("access_list")
			.where("id", list.id)
			.update({
				npmpro_geo_mode: list.mode,
				npmpro_geo_unknown: unknown,
				npmpro_geo_drop: flag(list.status === 444),
			});
	}
	if (used === 0) return;
	logger.warn(
		`[${migrateName}] ${used} access list(s) keep their country rules, which let every visitor pass until a country database is downloaded (Settings, GeoIP)`,
	);
	const relations = await knex("npmpro_proxy_host_access_list")
		.whereIn("access_list_id", allowLists)
		.select("proxy_host_id", "location_id");
	const owners = new Set();
	const doubled = new Set();
	for (const { proxy_host_id, location_id } of relations) {
		const owner = `${proxy_host_id}/${location_id}`;
		if (owners.has(owner)) doubled.add(proxy_host_id);
		owners.add(owner);
	}
	if (doubled.size > 0) {
		logger.warn(
			`[${migrateName}] proxy host ${[...doubled].join(", ")} uses several lists that allow countries: a visitor has to pass each of them here, so put the countries into one list`,
		);
	}
};

// NPMpro has no dummy certificate, and without one the host would answer without TLS and without asking for a client
// certificate: it is turned off until someone chooses a certificate
const dummyCertificates = async (knex, rows) => {
	for (const { table, id } of rows ?? []) {
		await knex(table).where({ id }).update({ enabled: 0 });
		logger.warn(
			`[${migrateName}] ${table.replaceAll("_", " ")} ${id} used the dummy certificate and is off now: choose a certificate before you enable it, without one it answers without TLS`,
		);
	}
};

const descriptionOf = (text) => {
	const characters = Array.from(text.replace(/\s+/gu, " ").trim());
	if (characters.length <= COLUMN_LIMIT) return { description: characters.join(""), cut: false };
	return { description: `${characters.slice(0, COLUMN_LIMIT - 3).join("")}...`, cut: true };
};

const notes = async (knex, rows) => {
	for (const { table, id, text } of rows ?? []) {
		const label = `${table.replaceAll("_", " ")} ${id}`;
		const row = await knex(table).where({ id }).first("npmpro_description");
		if (!row) continue;
		const { description, cut } = descriptionOf(text);
		// written by an earlier start that stopped
		if (row.npmpro_description === description) continue;
		if (row.npmpro_description) {
			logger.warn(`[${migrateName}] ${label} has a description already, its notes are not kept`);
			continue;
		}
		await knex(table).where({ id }).update({ npmpro_description: description });
		if (cut) logger.warn(`[${migrateName}] the notes of ${label} are cut to a description of 255 characters`);
	}
};

/**
 * Migrate: the shared upstream groups, country rules and notes of a converted develop image database go into NPMpro's
 * own columns. Every other database has no such row, and nothing happens. On MySQL each write is committed on its own, so
 * every part can run again: child rows are replaced, and the value that marks a row as done is written last.
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @returns {Promise}
 */
const up = async (knex) => {
	logger.info(`[${migrateName}] Migrating Up...`);
	const row = await knex("setting").where("id", CARRY_ID).first("meta");
	if (!row) return;
	const data = typeof row.meta === "string" ? JSON.parse(row.meta) : row.meta;
	await dummyCertificates(knex, data.dummyCertificates);
	await reportGroups(await proxyUpstreams(knex, data.upstreams?.proxy));
	await reportGroups(await streamUpstreams(knex, data.upstreams?.stream));
	await countryRules(knex, data.countries);
	await notes(knex, data.notes);
	await knex("setting").where("id", CARRY_ID).del();
	logger.info(`[${migrateName}] values of the develop image moved`);
};

/**
 * Undo Migrate
 *
 * @param   {Object} _knex
 * @returns {Promise}
 */
const down = (_knex) => {
	throw new Error(`[${migrateName}] You can't migrate down this one.`);
};

export { down, up };
