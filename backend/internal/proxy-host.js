import { dropFromLists, whereReachable } from "../lib/allowed-proxy-hosts.js";
import errs from "../lib/error.js";
import { missingUpstreams, PROVIDER_NAMES, upstreamConflicts } from "../lib/forward-auth.js";
import { locationKey } from "../lib/host-config-guard.js";
import { PROXY_HOST_EXPAND, PROXY_HOST_GRAPH } from "../lib/host-expand.js";
import { assertPageFields, keepSavedPages } from "../lib/landing-pages/html.js";
import { cleanRateLimit, LOCATION_RATE_LIMIT_DEFAULTS } from "../lib/rate-limit.js";
import { RESPONSE_BUFFERING_DEFAULT } from "../lib/response-buffering.js";
import { effectiveEnv } from "../lib/runtime-config.js";
import { assertServerRules, cleanLbFields, LB_DEFAULTS } from "../lib/upstream-servers.js";
import locationModel from "../models/location.js";
import proxyHostModel from "../models/proxy_host.js";
import { shownHost, withKeptCertificates } from "./allowed-host-view.js";
import internalHost from "./host.js";
import createHostService from "./host-service.js";
import internalProxyHostAccessList from "./proxy-host-access-list.js";
import { deleteLocationServers, deleteServers, replaceServers } from "./upstream-server-rows.js";

const replaceLocationsAndAccessLists = async (trx, proxyHostId, data) => {
	const insertAccessLists = async (locationId, accessListIds) => {
		if (accessListIds.length > 0) {
			await trx("npmpro_proxy_host_access_list").insert(
				accessListIds.map((access_list_id, position) => ({
					proxy_host_id: proxyHostId,
					location_id: locationId,
					access_list_id,
					position,
				})),
			);
		}
	};

	await trx("npmpro_proxy_host_access_list").where("proxy_host_id", proxyHostId).delete();
	await deleteLocationServers(trx, proxyHostId);
	await locationModel.query(trx).where("proxy_host_id", proxyHostId).delete();
	await insertAccessLists(0, data.npmpro_access_list_ids);
	for (const { id, npmpro_access_list_ids: accessListIds, npmpro_servers: servers, ...location } of data.locations ??
		[]) {
		const newId = (await locationModel.query(trx).insert({ ...location, proxy_host_id: proxyHostId })).id;
		await insertAccessLists(newId, accessListIds);
		await replaceServers(trx, "location", newId, servers);
	}
};

const cleanForwardOptions = (item) => {
	const scheme = item.forward_scheme ?? "http";
	if (scheme !== "empty") {
		if (!["http", "https"].includes(scheme)) {
			item.npmpro_proxy_request_buffering = false;
			item.npmpro_proxy_response_buffering = RESPONSE_BUFFERING_DEFAULT;
		}
		if (scheme === "path") {
			item.npmpro_upstream_compression = false;
		} else {
			item.npmpro_fancyindex = false;
		}
	}
	if (!item.npmpro_crowdsec_appsec) item.npmpro_proxy_request_buffering = false;
	// none has no upstream, global uses the host's
	if (["none", "global"].includes(item.npmpro_auth_request ?? "none")) item.npmpro_auth_request_upstream = "";
};

/**
 * A location that leaves out its servers, any balancing option or any rate limit field keeps each left-out one from
 * the stored location with the same type and path; a location without a match gets the defaults.
 *
 * @param {Object[]} [locations]        payload locations (changed in place)
 * @param {Object[]} [storedLocations]
 */
const keepLocationFields = (locations, storedLocations) => {
	const stored = new Map((storedLocations ?? []).map((location) => [locationKey(location), location]));
	for (const location of locations ?? []) {
		const match = stored.get(locationKey(location));
		if (!match) continue;
		if (location.npmpro_servers === undefined) location.npmpro_servers = match.npmpro_servers;
		for (const key of Object.keys(LB_DEFAULTS)) {
			if (location[key] === undefined && match[key] !== undefined) location[key] = match[key];
		}
		for (const key of Object.keys(LOCATION_RATE_LIMIT_DEFAULTS)) {
			if (location[key] === undefined && match[key] !== undefined) location[key] = match[key];
		}
	}
};

/**
 * Refuses a host that uses a forward authentication provider with no upstream. A stored host keeps saving while its
 * stored row misses the same provider.
 *
 * @param {Object}  host         the payload or row with its locations
 * @param {Object}  [existingRow]
 */
const assertUpstreams = (host, existingRow) => {
	const env = effectiveEnv();
	const stored = existingRow ? missingUpstreams(existingRow, env) : [];
	const provider = missingUpstreams(host, env).find((name) => !stored.includes(name));
	if (provider) {
		throw new errs.ValidationError(
			`Forward authentication with ${PROVIDER_NAMES[provider]} has no upstream. Set one on this host or as the default in Settings, Forward authentication.`,
			"error.auth-request-no-upstream",
			{ values: { provider: PROVIDER_NAMES[provider] } },
		);
	}
};

/**
 * The certificate and the mTLS CA the saved host has: a save may keep them, also when they belong to another user (an
 * allowed user put them there, or the host is the allowed one). Nothing for All Items, which needs no exception, and for
 * a host the request does not reach.
 */
const keptCertificates = (access, id) => {
	if (access.visibility === "all") return;
	return whereReachable(proxyHostModel.query(), access, "proxy_host")
		.where({ id })
		.select("id", "owner_user_id", "certificate_id", "npmpro_mtls_certificate_id")
		.first();
};

/** The access lists the saved host and its locations have: they may stay, also another user's */
const keptAccessLists = (existingRow) =>
	[existingRow, ...(existingRow?.locations ?? [])].flatMap((item) =>
		(item?.access_lists ?? []).map((list) => list.id),
	);

const internalProxyHost = createHostService({
	type: {
		hostType: "proxy_host",
		auditType: "proxy-host",
		permission: "proxy_hosts",
		takenType: "proxy",
		label: "Host",
	},
	model: proxyHostModel,
	expand: PROXY_HOST_EXPAND,
	hooks: {
		keptCertificates,
		shownRow: shownHost,
		withKeptCertificates,
		// the access list check runs here, so it stays before the new certificate is requested
		cleanData: async (access, createCertificate, data, existingRow) => {
			assertPageFields("proxy_host", data, existingRow ?? {});
			keepSavedPages("proxy_host", data, existingRow);
			const cleaned = internalProxyHostAccessList.cleanAccessListTypes(
				internalHost.cleanSslHstsData(createCertificate, data, existingRow),
			);
			// an API request that leaves out a location's Auth Request means Same as host
			for (const location of cleaned.locations ?? []) location.npmpro_auth_request ??= "global";
			for (const item of [cleaned, ...(cleaned.locations ?? [])]) cleanForwardOptions(item);
			keepLocationFields(cleaned.locations, existingRow?.locations);
			for (const item of [cleaned, ...(cleaned.locations ?? [])]) {
				cleanLbFields(item, "http");
				assertServerRules(item, "http");
			}
			cleanRateLimit(cleaned);
			// a host stored with such a pair keeps saving while that pair stays (in any location order); any other
			// conflict is refused
			const sameSet = (left, right) => left.toSorted().join("\n") === right.toSorted().join("\n");
			const stored = existingRow ? upstreamConflicts(existingRow) : [];
			const conflict = upstreamConflicts(cleaned).find(
				(entry) =>
					!stored.some((old) => old.provider === entry.provider && sameSet(old.upstreams, entry.upstreams)),
			);
			if (conflict) {
				throw new errs.ValidationError(
					`The host and its custom locations set different Auth Request upstreams for ${conflict.provider} (${conflict.upstreams.join(", ")}). Use one upstream per provider, or leave the location's upstream empty.`,
					"error.auth-request-upstream-conflict",
					{ values: { provider: conflict.provider } },
				);
			}
			assertUpstreams(cleaned, existingRow);
			await internalProxyHostAccessList.validateAccessLists(access, cleaned, keptAccessLists(existingRow));
			return cleaned;
		},
		assertOnEnable: (row) => assertUpstreams(row),
		insertRow: (data) =>
			proxyHostModel.transaction(async (trx) => {
				const insertedRow = await proxyHostModel.query(trx).insertAndFetch(data);
				await replaceServers(trx, "proxy_host", insertedRow.id, data.npmpro_servers);
				await replaceLocationsAndAccessLists(trx, insertedRow.id, data);
				return insertedRow;
			}),
		patchRow: (data) =>
			proxyHostModel.transaction(async (trx) => {
				await proxyHostModel.query(trx).where({ id: data.id }).patch(data);
				await replaceServers(trx, "proxy_host", data.id, data.npmpro_servers);
				await replaceLocationsAndAccessLists(trx, data.id, data);
			}),
		deleteRow: (row) =>
			proxyHostModel.transaction(async (trx) => {
				await trx("npmpro_proxy_host_access_list").where("proxy_host_id", row.id).delete();
				await deleteLocationServers(trx, row.id);
				await locationModel.query(trx).where("proxy_host_id", row.id).delete();
				await deleteServers(trx, "proxy_host", row.id);
				await proxyHostModel.query(trx).deleteById(row.id);
				await dropFromLists(trx, row.id);
			}),
		removeOptions: (row) => ({ also: () => internalProxyHostAccessList.delete(row) }),
		allowGraph: PROXY_HOST_GRAPH,
		baseGraph: "[access_lists, locations.[access_lists, npmpro_servers], npmpro_servers]",
		listGraph: "[owner,access_lists,certificate,locations.[access_lists,npmpro_servers],npmpro_servers]",
	},
});

export { keepLocationFields };
export default internalProxyHost;
