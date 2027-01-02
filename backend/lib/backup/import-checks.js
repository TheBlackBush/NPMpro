import common from "../../schema/common.json" with { type: "json" };
import accessListSchema from "../../schema/components/access-list-object.json" with { type: "json" };
import certificateSchema from "../../schema/components/certificate-object.json" with { type: "json" };
import countryCode from "../../schema/components/country-code.json" with { type: "json" };
import ddnsRecordSchema from "../../schema/components/ddns-record-object.json" with { type: "json" };
import deadHostSchema from "../../schema/components/dead-host-object.json" with { type: "json" };
import dnsCredentialSchema from "../../schema/components/dns-credential-object.json" with { type: "json" };
import proxyHostSchema from "../../schema/components/proxy-host-object.json" with { type: "json" };
import redirectionHostSchema from "../../schema/components/redirection-host-object.json" with { type: "json" };
import streamSchema from "../../schema/components/stream-object.json" with { type: "json" };
import serverSchema from "../../schema/components/upstream-server-object.json" with { type: "json" };
import { STORED_PROPAGATION_SECONDS_MAX } from "../certificate-timeouts.js";
import { normalizeDomainName } from "../dns-domain-name.js";
import {
	assertConfigFields,
	assertHostConfig,
	assertLocations,
	assertNoControlCharacters,
	assertServersPlain,
	assertUniqueLocations,
	CONFIG_FIELDS,
	locationKey,
} from "../host-config-guard.js";
import { PAGE_HTML_FIELDS } from "../landing-pages/types.js";
import { isPlainObject } from "../plain-helpers.js";
import { rateLimitProblem } from "../rate-limit.js";
import { effectiveEnv } from "../runtime-config.js";
import { assertIncomingPort, reservedPortClash } from "../stream-rules.js";
import { assertServerRules, cleanLbFields } from "../upstream-servers.js";
import { BackupError } from "./format.js";
import { ITEM_TYPES } from "./select.js";

// A merge writes rows only as far as the API would let its user: every row passes the API schemas (administrators too,
// the values reach the nginx templates as they are), and for a non-admin the host config guard as well.

const WRITES = new Set(["add", "replace"]);
const LOCATION_TABLE = "npmpro_location";
const HOST_SERVER_TABLE = "npmpro_proxy_host_server";
const LOCATION_SERVER_TABLE = "npmpro_location_server";
const STREAM_SERVER_TABLE = "npmpro_stream_server";
const DOMAIN_SOURCES = new Set(["typed", "fetched"]);
// the host types, the key of their config guard rules, the schema their API create and update use and their forward
// target field
const HOSTS = {
	proxy_hosts: { guard: "proxy_host", schema: proxyHostSchema, target: "forward_host" },
	redirection_hosts: { guard: "redirection_host", schema: redirectionHostSchema, target: "forward_domain_name" },
	dead_hosts: { guard: "dead_host", schema: deadHostSchema, target: "forward_host" },
	streams: { guard: "stream", schema: streamSchema, target: "forwarding_host" },
};
// a merged certificate row is a stored value: it keeps a propagation time up to the maximum older versions accepted
const STORED_CERTIFICATE_SCHEMA = {
	...certificateSchema,
	properties: {
		...certificateSchema.properties,
		npmpro_propagation_seconds: {
			...certificateSchema.properties.npmpro_propagation_seconds,
			maximum: STORED_PROPAGATION_SECONDS_MAX,
		},
	},
};
const LINKED = {
	certificates: STORED_CERTIFICATE_SCHEMA,
	access_lists: accessListSchema,
	dns_credentials: dnsCredentialSchema,
	ddns: ddnsRecordSchema,
};
const LOCATION_SCHEMA = proxyHostSchema.properties.locations.items;
const ACCESS_CHILDREN = {
	access_list_client: {
		address: common.properties.address,
		directive: common.properties.directive,
		npmpro_comment: { type: "string", maxLength: 255 },
	},
	npmpro_access_list_country: { country: countryCode, npmpro_comment: { type: "string", maxLength: 255 } },
	access_list_auth: { username: common.properties.access_items.items.properties.username },
};
// certificate domains reach certbot and the host configs: the host domain rule applies to them too
const CERTIFICATE_DOMAINS = common.properties.domain_names;
// the field a refusal of the host config guard names; "target" stands for the forward target field of the host type
const GUARD_FIELDS = {
	"error.advanced-config-admin-only": "advanced_config",
	"error.path-scheme-webroot": "forward_host",
	"error.path-scheme-alias-prefix": "path",
	"error.unix-upstream-admin-only": "target",
	"error.forward-host-variable-admin-only": "target",
	"error.regex-domain-admin-only": "domain_names",
	"error.redirect-variable-admin-only": "target",
};
const guardField = (error, target) => {
	const field = GUARD_FIELDS[error.message_i18n];
	return field === "target" ? target : field;
};

class FieldError extends Error {
	constructor(field) {
		super(field);
		this.field = field;
	}
}

// a property schema with its $ref followed: "#/..." in its own schema, "../common.json#/..." in common
const resolve = (schema, property) => {
	let current = property;
	for (let depth = 0; current?.$ref && depth < 5; depth++) {
		const [file, pointer] = current.$ref.split("#");
		if (!file)
			current = pointer
				.split("/")
				.filter(Boolean)
				.reduce((node, part) => node?.[part], schema);
		else if (file.endsWith("common.json"))
			current = pointer
				.split("/")
				.filter(Boolean)
				.reduce((node, part) => node?.[part], common);
		else return null;
	}
	return current ?? null;
};

const parseList = (value) => {
	if (typeof value !== "string") return value;
	try {
		return JSON.parse(value);
	} catch {
		return value;
	}
};

const INTEGER_TEXT = /^-?\d+$/u;

// whether the value has a JSON type the rule allows; a database export holds booleans as 0/1, JSON columns as values
// or text and big integers as text
const typeOf = (value) => {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	return typeof value;
};

const hasType = (schema, rule, value) => {
	const alternatives = (rule.anyOf ?? rule.oneOf)?.map((alternative) => resolve(schema, alternative) ?? {});
	if (alternatives) return alternatives.some((alternative) => hasBasicType(alternative, value));
	return hasBasicType(rule, value);
};

const hasBasicType = (rule, value) => {
	if (rule.anyOf ?? rule.oneOf) return typeOf(value) !== "undefined";
	if (rule.const !== undefined) return value === rule.const;
	if (rule.type === undefined) return value !== null || rule.enum?.includes(null) === true;
	const types = Array.isArray(rule.type) ? rule.type : [rule.type];
	return types.some((type) => {
		if (type === "null") return value === null;
		if (type === "string") return typeof value === "string";
		if (type === "integer")
			return Number.isInteger(value) || (typeof value === "string" && INTEGER_TEXT.test(value));
		if (type === "number") return typeof value === "number" && Number.isFinite(value);
		if (type === "boolean") return typeof value === "boolean" || value === 0 || value === 1;
		if (type === "array") return Array.isArray(parseList(value));
		if (type === "object") return isPlainObject(parseList(value));
		return false;
	});
};

const fits = (rule, value) => {
	if (rule.enum && !rule.enum.some((allowed) => String(allowed) === String(value))) return false;
	if (rule.type === "integer") {
		const number = Number(value);
		if (!Number.isInteger(number)) return false;
		if (rule.minimum !== undefined && number < rule.minimum) return false;
		return rule.maximum === undefined || number <= rule.maximum;
	}
	if (rule.type !== "string" && !(rule.enum && rule.type === undefined)) return true;
	const text = String(value);
	if (rule.maxLength !== undefined && [...text].length > rule.maxLength) return false;
	return !rule.pattern || new RegExp(rule.pattern, "u").test(text);
};

// raw config fields: blank (null) or text, nothing else, since the guard reads anything else as blank
// the custom page HTML columns are nullable too (rows of a backup that has none)
const RAW_CONFIG = new Set([...Object.values(CONFIG_FIELDS).flat(), "advanced_config", ...PAGE_HTML_FIELDS]);

/**
 * Throws a FieldError for the first column of row the schema's property rules refuse: JSON type (null only where the
 * schema allows it, or in a raw config field), then pattern, enum, length and range. Read-only properties are left
 * alone; a missing value passes.
 */
const checkSchema = (schema, row, { properties = schema.properties, prefix = "" } = {}) => {
	for (const [name, raw] of Object.entries(properties)) {
		const rule = resolve(schema, raw);
		const value = row[name];
		if (!rule || rule.readOnly || value === undefined) continue;
		if (value === null && RAW_CONFIG.has(name)) continue;
		if (!hasType(schema, rule, value)) throw new FieldError(`${prefix}${name}`);
		if (value === null) continue;
		if (rule.type === "array") {
			const items = resolve(schema, rule.items);
			const list = parseList(value);
			if (rule.maxItems !== undefined && list.length > rule.maxItems) throw new FieldError(`${prefix}${name}`);
			if (items?.type === "string") {
				if (!list.every((item) => typeof item === "string" && fits(items, item))) {
					throw new FieldError(`${prefix}${name}`);
				}
			} else if (items && !list.every((item) => hasType(schema, items, item))) {
				throw new FieldError(`${prefix}${name}`);
			}
		} else if (!fits(rule, value)) {
			throw new FieldError(`${prefix}${name}`);
		}
	}
};

const locationsOf = (typeId, row, data) =>
	typeId === "proxy_hosts"
		? (data.proxy_hosts?.[LOCATION_TABLE] ?? []).filter(
				(location) => String(location.proxy_host_id) === String(row.id),
			)
		: [];

// the extra server rows of one owner in their order, as the API's npmpro_servers
const serversOf = (rows, column, ownerId) =>
	(rows ?? [])
		.filter((server) => String(server[column]) === String(ownerId))
		.sort((a, b) => Number(a.position) - Number(b.position));

// the proxy host and each location with its extra server rows, as the API payload holds them
const withServers = (data, row, locations) => ({
	host: { ...row, npmpro_servers: serversOf(data.proxy_hosts?.[HOST_SERVER_TABLE], "proxy_host_id", row.id) },
	locations: locations.map((location) => ({
		...location,
		npmpro_servers: serversOf(data.proxy_hosts?.[LOCATION_SERVER_TABLE], "location_id", location.id),
	})),
});

// a stream with its extra server rows, as the API payload holds them
const streamWithServers = (data, row) => ({
	...row,
	npmpro_servers: serversOf(data.streams?.[STREAM_SERVER_TABLE], "stream_id", row.id),
});

// the server rows pass the server schema, and the group of each owner the rules the API applies
const checkOwnerServers = (owner, field, kind) => {
	for (const server of owner.npmpro_servers) checkSchema(serverSchema, server, { prefix: "npmpro_servers." });
	const copy = { ...owner, npmpro_servers: owner.npmpro_servers.map((server) => ({ ...server })) };
	try {
		cleanLbFields(copy, kind);
		assertServerRules(copy, kind);
	} catch (error) {
		if (error instanceof FieldError) throw error;
		throw new FieldError(field);
	}
};

const checkServers = (data, row, locations) => {
	const owners = withServers(data, row, locations);
	const checkOwner = (owner, field) => checkOwnerServers(owner, field, "http");
	checkOwner(owners.host, "npmpro_servers");
	for (const [index, location] of owners.locations.entries()) {
		checkOwner(location, `locations[${index}].npmpro_servers`);
	}
};

// the incoming port rules of a stream save: a range of at most 1000 ports, and an enabled stream not on a port nginx
// itself listens on for a protocol the stream uses (the next reload would fail for the whole instance). An import
// writes a new row or overwrites one with the backup's values, so a stored port is no exception here
const checkStreamPort = (row) => {
	if (row.incoming_port === undefined) return;
	try {
		assertIncomingPort(row.incoming_port);
	} catch {
		throw new FieldError("incoming_port");
	}
	const enabled = row.enabled === undefined || Boolean(row.enabled);
	if (enabled && reservedPortClash(row, effectiveEnv())) throw new FieldError("incoming_port");
};

// the rules of a DDNS record save: a name as the API stores it (wildcards allowed), an alias with a target of its
// own, an address record without one
const checkDdnsRecord = (row) => {
	const stored = (text) => normalizeDomainName(text).name === text && !normalizeDomainName(text).error;
	const name = typeof row.name === "string" ? row.name : "";
	if (!stored(name.startsWith("*.") ? name.slice(2) : name)) throw new FieldError("name");
	const hasTarget = row.target !== null && row.target !== undefined && row.target !== "";
	if (row.kind === "alias") {
		if (!(hasTarget && stored(String(row.target))) || row.target === name) throw new FieldError("target");
	} else if (hasTarget) throw new FieldError("target");
};

// the control character rule of a save; a merged row has no stored value to keep
const checkControlCharacters = ({ typeId, row, data }, locations) => {
	let payload = { ...row, locations };
	if (typeId === "proxy_hosts") {
		const owners = withServers(data, row, locations);
		payload = { ...owners.host, locations: owners.locations };
	}
	if (typeId === "streams") payload = streamWithServers(data, row);
	try {
		assertNoControlCharacters({ ...payload, domain_names: parseList(row.domain_names) });
	} catch (error) {
		throw new FieldError(error.field);
	}
};

// the values of one row as the API schemas take them from anyone, administrators too
const checkRowValues = ({ typeId, row, data }) => {
	if (Object.hasOwn(HOSTS, typeId)) {
		checkSchema(HOSTS[typeId].schema, row);
		const locations = locationsOf(typeId, row, data);
		for (const [index, location] of locations.entries())
			checkSchema(proxyHostSchema, location, {
				properties: LOCATION_SCHEMA.properties,
				prefix: `locations[${index}].`,
			});
		checkControlCharacters({ typeId, row, data }, locations);
		// raw config fields hold text or nothing, which the guard and the templates read
		for (const field of CONFIG_FIELDS[HOSTS[typeId].guard]) {
			if (row[field] !== undefined && row[field] !== null && typeof row[field] !== "string") {
				throw new FieldError(field);
			}
		}
		for (const [index, location] of locations.entries()) {
			const config = location.advanced_config;
			if (config !== undefined && config !== null && typeof config !== "string") {
				throw new FieldError(`locations[${index}].advanced_config`);
			}
		}
		try {
			assertUniqueLocations(locations);
		} catch {
			throw new FieldError("locations");
		}
		if (typeId !== "streams") {
			const problem = rateLimitProblem({ ...row, locations });
			if (problem) throw new FieldError(problem.field);
		}
		if (typeId === "proxy_hosts") checkServers(data, row, locations);
		if (typeId === "streams") {
			checkStreamPort(row);
			checkOwnerServers(streamWithServers(data, row), "npmpro_servers", "stream");
		}
		return;
	}
	checkSchema(LINKED[typeId], row);
	if (typeId === "ddns") checkDdnsRecord(row);
	if (typeId === "dns_credentials") {
		const domains = (data.dns_credentials?.npmpro_dns_domain ?? []).filter(
			(child) => String(child.dns_credential_id) === String(row.id),
		);
		for (const child of domains) {
			if (normalizeDomainName(child.name).name !== child.name || !DOMAIN_SOURCES.has(child.source)) {
				throw new FieldError("domains");
			}
		}
	}
	if (typeId === "certificates") {
		checkSchema(common, row, { properties: { domain_names: CERTIFICATE_DOMAINS } });
	}
	if (typeId === "access_lists") {
		for (const [table, properties] of Object.entries(ACCESS_CHILDREN)) {
			const children = (data.access_lists?.[table] ?? []).filter(
				(child) => String(child.access_list_id) === String(row.id),
			);
			for (const child of children) checkSchema(common, child, { properties, prefix: `${table}.` });
		}
	}
};

// the host config guard for one host row, as for a non-admin create (stored: undefined) or update: raw nginx config,
// file serving, unix: targets, request variables in the target and regex domain names are admin-only
const checkRowAdminOnly = ({ typeId, row, data, stored }) => {
	// the custom HTTP provider's record is for administrators (it holds a URL that is called from here)
	if (typeId === "ddns") {
		if (row.provider === "custom" || stored?.provider === "custom") throw new FieldError("provider");
		return;
	}
	if (!Object.hasOwn(HOSTS, typeId)) return;
	const { guard } = HOSTS[typeId];
	for (const field of CONFIG_FIELDS[guard]) {
		if (row[field] === undefined) continue;
		try {
			assertConfigFields(false, { [field]: row[field] }, stored, [field]);
		} catch {
			throw new FieldError(field);
		}
	}
	// the host-level rules of a non-admin save: forward target (unix:, $, the path scheme) and regex domain names; the
	// locations are checked one by one below, so that the refusal names the location
	const withDomains = (values) => values && { ...values, domain_names: parseList(values.domain_names) };
	try {
		assertHostConfig({ isAdmin: false }, guard, { ...withDomains(row), locations: undefined }, withDomains(stored));
	} catch (error) {
		throw new FieldError(guardField(error, HOSTS[typeId].target) ?? HOSTS[typeId].target);
	}
	for (const [index, location] of locationsOf(typeId, row, data).entries()) {
		try {
			assertLocations(false, [{ ...location }], stored?.locations ?? []);
		} catch (error) {
			throw new FieldError(`locations[${index}].${guardField(error, "forward_host") ?? "path"}`);
		}
	}
	if (typeId === "proxy_hosts") checkServersPlain(data, row, stored);
	if (typeId === "streams") {
		try {
			assertServersPlain(false, streamWithServers(data, row).npmpro_servers, stored?.npmpro_servers);
		} catch {
			throw new FieldError("npmpro_servers");
		}
	}
};

// extra servers with a $ or unix: host are for administrators, unless the replaced host or location has that host
const checkServersPlain = (data, row, stored) => {
	const owners = withServers(data, row, locationsOf("proxy_hosts", row, data));
	try {
		assertServersPlain(false, owners.host.npmpro_servers, stored?.npmpro_servers);
	} catch {
		throw new FieldError("npmpro_servers");
	}
	const storedLocations = new Map((stored?.locations ?? []).map((location) => [locationKey(location), location]));
	for (const [index, location] of owners.locations.entries()) {
		try {
			assertServersPlain(
				false,
				location.npmpro_servers,
				storedLocations.get(locationKey(location))?.npmpro_servers,
			);
		} catch {
			throw new FieldError(`locations[${index}].npmpro_servers`);
		}
	}
};

// the instance row a replace overwrites, with a proxy host's locations, for the "keeps the stored value" rules
const storedRow = async (knex, item) => {
	const { table } = ITEM_TYPES[item.target.type];
	const row = await knex(table).where({ id: item.target.id }).first();
	if (row && item.type === "proxy_hosts") {
		row.locations = await knex(LOCATION_TABLE).where({ proxy_host_id: item.target.id }).orderBy("id");
		row.npmpro_servers = await knex(HOST_SERVER_TABLE).where({ proxy_host_id: item.target.id }).orderBy("position");
		for (const location of row.locations) {
			location.npmpro_servers = await knex(LOCATION_SERVER_TABLE)
				.where({ location_id: location.id })
				.orderBy("position");
		}
	}
	if (row && item.type === "streams") {
		row.npmpro_servers = await knex(STREAM_SERVER_TABLE).where({ stream_id: item.target.id }).orderBy("position");
	}
	return row;
};

/**
 * Runs the checks on every row the plan adds or replaces; a FieldError becomes BackupError("invalid-item") naming the
 * item, the field and why.
 */
const checkWrittenRows = async ({ knex, plan, data, values, adminOnly }) => {
	for (const item of plan.items) {
		if (!(WRITES.has(item.action) && (Object.hasOwn(HOSTS, item.type) || Object.hasOwn(LINKED, item.type)))) {
			continue;
		}
		const row = (data[item.type]?.[ITEM_TYPES[item.type].table] ?? []).find(
			(other) => String(other.id) === String(item.id),
		);
		if (!row) continue;
		const check = { typeId: item.type, row, data };
		let step = "value";
		try {
			if (values) checkRowValues(check);
			step = "admin";
			if (adminOnly) {
				const stored = item.action === "replace" ? await storedRow(knex, item) : undefined;
				checkRowAdminOnly({ ...check, stored });
			}
		} catch (error) {
			if (!(error instanceof FieldError)) throw error;
			const why = step === "value" ? "is not a valid value" : "is not allowed for a user who is no administrator";
			throw new BackupError(
				"invalid-item",
				`${item.label} (#${item.id}) cannot be imported: its ${error.field} ${why}`,
			);
		}
	}
};

/**
 * Refuses a merge (Settings merge or page import, by anyone) whose plan adds or replaces a row with a value the API
 * would refuse everyone: a schema violation, raw config that is no text, two locations with the same path, a stream
 * port range wider than 1000 ports or an enabled stream on a port NPMpro listens on, a certificate domain or access
 * list entry outside its rule, a control character in an address field of a host.
 *
 * @param   {Object}    options
 * @param   {Object}    options.plan
 * @param   {Object}    options.data  loadStageData() of the planned types
 * @returns {Promise<void>}  rejects with BackupError("invalid-item") naming the item and the field
 */
const checkItemValues = ({ plan, data }) => checkWrittenRows({ plan, data, values: true });

/**
 * Refuses a non-admin page import whose plan adds or replaces a row with what only an administrator may set: raw nginx
 * config, file serving outside /var/www, a unix: or $ forward or redirect target or a regex domain name (the host
 * config guard).
 *
 * @param   {Object}    options
 * @param   {Object}    options.knex  reads the rows a replace overwrites
 * @param   {Object}    options.plan
 * @param   {Object}    options.data  loadStageData() of the planned types
 * @returns {Promise<void>}  rejects with BackupError("invalid-item") naming the item and the field
 */
const checkAdminOnly = ({ knex, plan, data }) => checkWrittenRows({ knex, plan, data, adminOnly: true });

export { checkAdminOnly, checkItemValues };
