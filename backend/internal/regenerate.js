import { readdir, rm } from "node:fs/promises";
import { PROXY_HOST_GRAPH, STREAM_GRAPH } from "../lib/host-expand.js";
import { rooted } from "../lib/paths.js";
import accessListModel from "../models/access_list.js";
import deadModel from "../models/dead_host.js";
import proxyModel from "../models/proxy_host.js";
import redirectionModel from "../models/redirection_host.js";
import settingModel from "../models/setting.js";
import streamModel from "../models/stream.js";
import internalAccessList from "./access-list.js";
import internalNginx from "./nginx.js";
import { runtimeExclusive } from "./runtime-queue.js";

const HOST_CONFIG_DIRS = ["proxy_host", "redirection_host", "dead_host", "stream"];
const ACCESS_DIR = rooted("/data/access");
const ACCESS_FILE = /^\d+$/u;

// the host types with the graph their configs are rendered from
const HOST_TYPES = [
	[proxyModel, "proxy_host", PROXY_HOST_GRAPH],
	[redirectionModel, "redirection_host", "certificate"],
	[deadModel, "dead_host", "certificate"],
	[streamModel, "stream", STREAM_GRAPH],
];

/**
 * Removes host configs that a full regeneration did not write: configs and *.conf.err of hosts that were deleted or
 * disabled (a restore that rolled back leaves the .err of hosts that only the backup had), and the configs launch.sh
 * moved aside (*.conf.stale) because nginx rejected them
 *
 * @param   {Set<String>}  written  the config files the regeneration wrote
 * @returns {Promise<void>}
 */
const removeLeftoverConfigs = async (written) => {
	for (const dir of HOST_CONFIG_DIRS) {
		const names = await readdir(rooted(`/data/nginx/${dir}`)).catch(() => []);
		for (const name of names) {
			const file = rooted(`/data/nginx/${dir}/${name}`);
			const isError = name.endsWith(".conf.err");
			const config = isError ? file.slice(0, -".err".length) : file;
			if (name.endsWith(".conf.stale") || ((isError || name.endsWith(".conf")) && !written.has(config))) {
				await rm(file, { force: true });
			}
		}
	}
};

/**
 * regenerateAllHosts for a caller that already runs in the runtime settings queue (a restore): calling the queued
 * variant from there would wait for itself
 *
 * @param   {Array<{model: Object, hostType: String, host: Object}>}  hosts
 * @returns {Promise<void>}
 */
const regenerateAllHostsNow = async (hosts) => {
	// launch.sh and the startup apply fetched the OCSP responses, the reload afterwards fetches the rest once
	await internalNginx.configureManyNow(hosts, {
		fetchMissingOcsp: false,
		afterWrite: async (entries) =>
			removeLeftoverConfigs(
				new Set(entries.map(({ hostType, host }) => internalNginx.getConfigName(hostType, host.id))),
			),
	});
};

/**
 * Full regeneration: writes every config (the previous ones stay in use until the reload), then one nginx -t. Only
 * when that fails, the hosts are checked one by one like a single save, so the broken ones end up as .err.
 *
 * @param   {Array<{model: Object, hostType: String, host: Object}>}  hosts
 * @returns {Promise<void>}
 */
const regenerateAllHosts = (hosts) => runtimeExclusive(() => regenerateAllHostsNow(hosts));

/**
 * @returns {Promise<Array<{model: Object, hostType: String, host: Object}>>}  every enabled host with its graph
 */
const loadEnabledHosts = async () => {
	const hosts = [];
	for (const [model, hostType, graph] of HOST_TYPES) {
		for (const host of await model.query().where("enabled", 1).withGraphFetched(graph)) {
			hosts.push({ model, hostType, host });
		}
	}
	return hosts;
};

/**
 * The other enabled hosts that force HTTPS with the certificate (proxy, redirection and 404 hosts), with their graphs.
 * They name the same certificate files, so a host saved while those files are gone is rendered together with them.
 *
 * @param   {Number}  certificateId
 * @param   {Object}  self  { hostType, id } of the saved host, left out
 * @returns {Promise<Array<{model: Object, hostType: String, host: Object}>>}
 */
const loadCertificatePeers = async (certificateId, self) => {
	const peers = [];
	for (const [model, hostType, graph] of HOST_TYPES) {
		if (hostType === "stream") continue;
		const query = model
			.query()
			.where({ enabled: 1, certificate_id: certificateId, ssl_forced: 1 })
			.withGraphFetched(graph);
		if (hostType === self.hostType) query.whereNot("id", self.id);
		for (const host of await query) peers.push({ model, hostType, host });
	}
	return peers;
};

/**
 * Writes the htpasswd file of every access list and removes the files of lists that no longer exist
 *
 * @returns {Promise<void>}
 */
const rebuildAccessListFiles = async () => {
	const lists = await accessListModel.query().withGraphFetched("items");
	for (const list of lists) await internalAccessList.build(list);
	const ids = new Set(lists.map((list) => String(list.id)));
	for (const name of await readdir(ACCESS_DIR).catch(() => [])) {
		if (ACCESS_FILE.test(name) && !ids.has(name)) await rm(`${ACCESS_DIR}/${name}`, { force: true });
	}
};

/**
 * @returns {Promise<boolean>}  true once the default site config is written
 */
const regenerateDefaultSite = async () =>
	internalNginx.generateConfig("default", await settingModel.query().where({ id: "default-site" }).first());

export {
	HOST_TYPES,
	loadCertificatePeers,
	loadEnabledHosts,
	rebuildAccessListFiles,
	regenerateAllHosts,
	regenerateAllHostsNow,
	regenerateDefaultSite,
};
