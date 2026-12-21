import { whereReachable } from "../lib/allowed-proxy-hosts.js";
import { updaterFor } from "../lib/ddns/providers/index.js";
import { bareName } from "../lib/dns-domain-match.js";
import { global as logger } from "../logger.js";
import dnsDomainModel from "../models/dns_domain.js";
import internalDdnsRecord from "./ddns-record.js";
import internalDnsDomain, { mayView, namesOfRow, suggestedName } from "./dns-domain.js";

// Host names the user may view that fall under a zone a Dynamic DNS record could update and have no record yet

const MAX_SUGGESTIONS = 100;
const HOST_SOURCES = [
	{ table: "proxy_host", permission: "proxy_hosts:view" },
	{ table: "redirection_host", permission: "redirection_hosts:view" },
	{ table: "dead_host", permission: "dead_hosts:view" },
];

const covers = (zone, name) => name === zone || name.endsWith(`.${zone}`);

// the zones of the visible credentials whose provider has an updater with a zone (not a preset, not custom) the
// user may use
const usableZones = async (access) => {
	const zones = [];
	for (const row of await internalDnsDomain.getAll(access, { expand: ["credential"] })) {
		const updater = updaterFor(row.credential.provider);
		if (updater === null || updater.zoneless === true) continue;
		if (updater.adminOnly === true && !access.isAdmin) continue;
		zones.push({ zone: bareName(row.name), credential: row.credential });
	}
	return zones;
};

// the longest zone that covers the name; on a tie the first credential
const zoneOf = (name, zones) => {
	let best = null;
	for (const zone of zones) {
		if (covers(zone.zone, name) && (best === null || zone.zone.length > best.zone.length)) best = zone;
	}
	return best;
};

const hostNames = async (access) => {
	const names = new Set();
	for (const { table, permission } of HOST_SOURCES) {
		if (!mayView(access, permission)) continue;
		const query = dnsDomainModel.knex()(table).select("domain_names");
		whereReachable(query, access, table);
		for (const row of await query) {
			for (const name of namesOfRow(row.domain_names)) {
				const normalized = suggestedName(name);
				if (normalized !== null && !normalized.startsWith("*.")) names.add(normalized);
			}
		}
	}
	return [...names].sort((a, b) => a.localeCompare(b));
};

/**
 * @param   {Access}  access
 * @returns {Promise<Array<{ name: string, zone: string, dns_credential_id: number, credential_name: string }>>}
 */
const suggestions = async (access) => {
	access.can("certificates:view");
	const zones = await usableZones(access);
	if (zones.length === 0) return [];
	const taken = new Set((await internalDdnsRecord.getAll(access)).map((record) => record.name));
	const found = [];
	for (const name of await hostNames(access)) {
		if (taken.has(name)) continue;
		const zone = zoneOf(name, zones);
		if (zone === null) continue;
		found.push({
			name,
			zone: zone.zone,
			dns_credential_id: zone.credential.id,
			credential_name: zone.credential.name,
		});
		if (found.length === MAX_SUGGESTIONS) break;
	}
	return found;
};

/**
 * Adds a record for each of the given names that is still a suggestion of the user, through the same create as the
 * record window: a name that is not one is skipped, one that fails does not stop the others.
 *
 * @param   {Access}  access
 * @param   {{ names: string[], ip_version?: string }}  data
 * @returns {Promise<{ created: Array<{ id: number, name: string }>, failed: Array<{ name: string, message: string }>, skipped: string[] }>}
 */
const applySuggestions = async (access, data) => {
	access.can("certificates:manage");
	const ipVersion = data.ip_version ?? "ipv4";
	const wanted = [...new Set(data.names.map((name) => name.trim().toLowerCase()))];
	const found = new Map((await suggestions(access)).map((entry) => [entry.name, entry]));
	const result = { created: [], failed: [], skipped: [] };
	for (const name of wanted) {
		const entry = found.get(name);
		if (entry === undefined) {
			result.skipped.push(name);
			continue;
		}
		try {
			const row = await internalDdnsRecord.create(access, {
				name,
				dns_credential_id: entry.dns_credential_id,
				kind: "address",
				ip_version: ipVersion,
				enabled: true,
			});
			result.created.push({ id: row.id, name });
		} catch (err) {
			// only a message the API would show; any other error stays in the log
			if (err.public === true) result.failed.push({ name, message: err.message });
			else {
				logger.error(`Keep all updated: ${name}: ${err.message}`);
				result.failed.push({ name, message: "The record could not be added" });
			}
		}
	}
	return result;
};

export { applySuggestions, suggestions };
