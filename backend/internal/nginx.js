import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { Client, fetch } from "undici";
import { overridesAcmeChallenge, servesAcmeChallengeOnly } from "../lib/acme-challenge.js";
import errs from "../lib/error.js";
import {
	AUTH_REQUEST_PROVIDERS,
	missingUpstreams,
	ownUpstream,
	PROVIDER_NAMES,
	usesProvider,
} from "../lib/forward-auth.js";
import { earlyGeoGates } from "../lib/geo-early.js";
import { certificateUnusable } from "../lib/landing-pages/certificate.js";
import { removePlacePages, writePlacePages } from "../lib/landing-pages/files.js";
import { pageWiring } from "../lib/landing-pages/wiring.js";
import { isLocationOff } from "../lib/location-state.js";
import { beautify } from "../lib/nginx-beautify.js";
import { quoteLocation, serverNames } from "../lib/nginx-quote.js";
import { fetchOcsp, staplingFileReady } from "../lib/ocsp-fetch.js";
import { rooted } from "../lib/paths.js";
import { readTextOrNull } from "../lib/plain-helpers.js";
import { RATE_LIMIT_TYPES, renderRateLimit, renderStreamRateLimit } from "../lib/rate-limit.js";
import { recoverFromFailedReload } from "../lib/reload-recovery.js";
import { beautifierOn, effectiveEnv } from "../lib/runtime-config.js";
import { upstreamBlock } from "../lib/upstream-servers.js";
import utils from "../lib/utils.js";
import { nginx as logger } from "../logger.js";
import proxyHostModel from "../models/proxy_host.js";
import { ensureGeoipConf, ensureGeoipLists } from "./geoip-nginx.js";
import { reportHostConfig } from "./host-notify.js";
import internalProxyHostAccessList from "./proxy-host-access-list.js";
import { runtimeExclusive } from "./runtime-queue.js";

const controlApi = new Client("http://localhost", { connect: { socketPath: rooted("/run/nginx-control.sock") } });

const requestReload = async (env) => {
	const res = await fetch("http://localhost/1/control/config", { method: "PATCH", dispatcher: controlApi });
	const logs = (await res.json()).logs.join("").trim();
	if (!res.ok) {
		await recoverFromFailedReload(env).catch((err) => logger.warn(`Reload recovery failed: ${err.message}`));
		throw new errs.CommandError(logs || `nginx reload failed with status ${res.status}, see container logs`);
	}
	return logs;
};

let lastReload = Promise.resolve();
/** One reload at a time, its recovery included: the recovery must not meet the socket of the next reload */
const reloadInTurn = (env) => {
	const reload = lastReload.then(() => requestReload(env));
	lastReload = reload.catch(() => {});
	return reload;
};

/**
 * "host/path" in forward_host becomes forward_host and forward_path. A socket or an absolute path stays as it is.
 *
 * @param {Object} item  a host or a location, changed in place
 */
const splitForwardHost = (item) => {
	if (
		item.forward_host?.includes("/") &&
		!item.forward_host.startsWith("/") &&
		!item.forward_host.startsWith("unix")
	) {
		const split = item.forward_host.split("/");
		item.forward_host = split.shift();
		item.forward_path = `/${split.join("/")}`;
	}
};

/**
 * Sets forward_upstream_name: a custom upstream (cu_) keeps its own name, anything else gets ownName
 *
 * @param   {Object}  item     a host or a location, changed in place
 * @param   {String}  ownName
 * @returns {boolean}  whether the item needs an upstream block of its own
 */
const setUpstreamName = (item, ownName) => {
	const isCustom = item.forward_host?.startsWith("cu_");
	item.forward_upstream_name = isCustom ? item.forward_host : ownName;
	return !isCustom;
};

// the config (and .err) of each host as it is on disk, null where there is none
const readConfigs = (entries) =>
	Promise.all(
		entries.map(async ({ hostType, host }) => {
			const file = internalNginx.getConfigName(hostType, host.id);
			return { file, conf: await readTextOrNull(file), err: await readTextOrNull(`${file}.err`) };
		}),
	);

const restoreConfigs = async (previous) => {
	for (const { file, conf, err } of previous) {
		await rm(file, { force: true });
		await rm(`${file}.err`, { force: true });
		if (conf !== null) await writeFile(file, conf, { encoding: "utf8" });
		if (err !== null) await writeFile(`${file}.err`, err, { encoding: "utf8" });
	}
};

const internalNginx = {
	/**
	 * Rewrites the host's config, then reloads nginx (with skipReload only nginx -t runs). Good: saves the online status.
	 * Bad: saves the offline status, renames the config as .err and reloads nginx without it.
	 *
	 * Runs in the runtime settings queue: a runtime save cannot test or restore host configs meanwhile, and the
	 * render reads the values of the last finished save.
	 *
	 * When the host's certificate files are gone, the other enabled hosts that force HTTPS with that certificate are
	 * rendered in one batch with it (configureWithCertificatePeers).
	 *
	 * @param   {Object|String}  model
	 * @param   {String}         host_type
	 * @param   {Object}         host
	 * @param   {Object}         [options]  skipReload, fetchMissingOcsp, change (an enable: a reload error says the
	 *                                      change is kept)
	 * @returns {Promise<Object>}  the saved status ({} for a disabled host)
	 */
	configure: async (model, host_type, host, options = {}) => {
		if (!host.enabled) return {};
		return await runtimeExclusive(async () => {
			// streams always name the certificate files (templates/stream.conf), the startup check reloads once itself
			if (host_type !== "stream" && !options.skipReload && (await certificateUnusable(host))) {
				return internalNginx.configureWithCertificatePeers(model, host_type, host, options);
			}
			return internalNginx.configureNow(model, host_type, host, options);
		});
	},

	/**
	 * A host whose certificate files are gone, with the other enabled hosts that force HTTPS with that certificate:
	 * nginx checks every config, so their old configs (with the missing files) would fail this save. One batch renders
	 * them all without the HTTPS listener, one reload follows. For code in the runtime settings queue.
	 *
	 * The batch runs without keepPrevious: when its nginx -t fails (a peer is broken for another reason), the old
	 * configs must not come back, they still name the missing files and could never pass. The hosts are checked one by
	 * one with fresh configs instead, so only a host that is broken itself ends up as .err.
	 *
	 * @returns {Promise<Object>}  the saved host's status
	 */
	configureWithCertificatePeers: async (model, host_type, host, options = {}) => {
		// loaded on this path only: regenerate.js imports this module
		const { loadCertificatePeers } = await import("./regenerate.js");
		const peers = await loadCertificatePeers(host.certificate_id, { hostType: host_type, id: host.id });
		if (peers.length === 0) return internalNginx.configureNow(model, host_type, host, options);
		await internalNginx.configureManyNow([{ model, hostType: host_type, host }, ...peers], {
			fetchMissingOcsp: options.fetchMissingOcsp,
		});
		await internalNginx.reloadOrRaise(host, { change: options.change });
		const { npmpro_nginx_online, npmpro_nginx_err } = await model.query().findById(host.id);
		return { npmpro_nginx_online, npmpro_nginx_err };
	},

	/**
	 * A proxy host that uses a forward authentication provider with no upstream cannot render a working config: it is
	 * marked offline with the reason, nothing new is written and a config it had is kept as .err. No nginx -t runs.
	 *
	 * @param   {String}  hostType
	 * @param   {Object}  host
	 * @returns {Promise<Object|undefined>}  the status written, undefined when the host has all its upstreams
	 */
	markMissingUpstream: async (hostType, host) => {
		if (hostType !== "proxy_host") return;
		const missing = missingUpstreams(host, effectiveEnv());
		if (missing.length === 0) return;
		const status = {
			npmpro_nginx_online: false,
			npmpro_nginx_err: `Forward authentication: no upstream for ${missing.map((name) => PROVIDER_NAMES[name]).join(", ")} (Settings, Forward authentication)`,
		};
		await proxyHostModel.query().where("id", host.id).patch(status);
		const config = internalNginx.getConfigName(hostType, host.id);
		if (
			await readFile(config).then(
				() => true,
				() => false,
			)
		)
			await internalNginx.renameConfigAsError(hostType, host);
		reportHostConfig(hostType, host, status);
		return status;
	},

	/** configure without the queue, for code already in the runtime settings queue */
	configureNow: async (
		model,
		host_type,
		host,
		{ skipReload = false, fetchMissingOcsp = true, change = false } = {},
	) => {
		let status = {};

		const missing = await internalNginx.markMissingUpstream(host_type, host);
		if (missing) return missing;

		await internalProxyHostAccessList.build(host_type, host);
		await internalNginx.deleteConfig(host_type, host);
		await internalNginx.generateConfig(host_type, host, { fetchMissingOcsp });
		// the geoip.conf variant of now (an own geoip_country added or removed), and the variables of its country gates
		// in geoip-lists.conf (a restore can leave the file behind); other host types only need geoip.conf to pass
		if (host_type === "proxy_host") await ensureGeoipLists([internalNginx.getConfigName(host_type, host.id)]);
		else await ensureGeoipConf();

		try {
			await (skipReload ? internalNginx.test() : internalNginx.reload());
			status = { npmpro_nginx_online: true, npmpro_nginx_err: "" };

			await model.query().where("id", host.id).patch(status);
			reportHostConfig(host_type, host, status);
		} catch (err) {
			logger.error(err.message);

			status = { npmpro_nginx_online: false, npmpro_nginx_err: err.message };

			await model.query().where("id", host.id).patch(status);

			try {
				await internalNginx.renameConfigAsError(host_type, host);
				if (!skipReload) await internalNginx.reloadOrRaise(host, { change });
			} finally {
				// after the reload, in the background
				reportHostConfig(host_type, host, status);
			}
		}

		return status;
	},

	/**
	 * Several hosts with one nginx -t: every config is written first (the previous ones stay in use until the reload).
	 * Only when that test fails, the hosts are checked one by one like a single save, so a broken one ends up as .err
	 * with the nginx message. The caller reloads. For code that runs in the runtime settings queue already.
	 *
	 * With keepPrevious, the configs the hosts had before the batch (or none) are put back before the one by one
	 * check, and also when a write throws: a host not yet checked keeps a config nginx accepted, and no host is tested
	 * against the new config of another one. Without it (a full regeneration) the batch configs are deleted instead.
	 *
	 * @param   {Array<{model: Object, hostType: String, host: Object}>}  entries
	 * @param   {Object}    [options]
	 * @param   {boolean}   [options.fetchMissingOcsp]
	 * @param   {boolean}   [options.keepPrevious]
	 * @param   {Function}  [options.afterWrite]  async (entries), after the writes and before the test
	 * @returns {Promise<void>}
	 */
	configureManyNow: async (all, { fetchMissingOcsp = true, keepPrevious = false, afterWrite } = {}) => {
		const entries = [];
		for (const entry of all) {
			if (!(await internalNginx.markMissingUpstream(entry.hostType, entry.host))) entries.push(entry);
		}
		const needsFiles = entries.some(({ hostType }) => hostType === "proxy_host");
		const files = needsFiles ? await internalProxyHostAccessList.listFiles() : undefined;
		const previous = keepPrevious ? await readConfigs(entries) : [];
		try {
			for (const { hostType, host } of entries) {
				await internalProxyHostAccessList.build(hostType, host, files);
				await internalNginx.deleteConfig(hostType, host);
				await internalNginx.generateConfig(hostType, host, { fetchMissingOcsp });
			}
			const proxyFiles = entries
				.filter(({ hostType }) => hostType === "proxy_host")
				.map(({ hostType, host }) => internalNginx.getConfigName(hostType, host.id));
			if (proxyFiles.length > 0) await ensureGeoipLists(proxyFiles);
			else if (entries.length > 0) await ensureGeoipConf();
			await afterWrite?.(entries);
		} catch (err) {
			if (keepPrevious) await restoreConfigs(previous);
			throw err;
		}

		try {
			await internalNginx.test();
		} catch (err) {
			logger.warn(`The configs do not pass nginx -t, checking the hosts one by one: ${err.message}`);
			if (keepPrevious) await restoreConfigs(previous);
			else for (const { hostType, host } of entries) await internalNginx.deleteConfig(hostType, host);
			for (const { model, hostType, host } of entries) {
				await internalNginx.configureNow(model, hostType, host, { skipReload: true, fetchMissingOcsp });
			}
			return;
		}
		const ok = { npmpro_nginx_online: true, npmpro_nginx_err: "" };
		for (const model of new Set(entries.map((entry) => entry.model))) {
			const ids = entries.filter((entry) => entry.model === model).map(({ host }) => host.id);
			await model.query().whereIn("id", ids).patch(ok);
		}
		for (const { hostType, host } of entries) reportHostConfig(hostType, host, ok);
	},

	/** configureManyNow in the runtime settings queue, enabled hosts only; none, no nginx -t */
	configureMany: async (entries, options) => {
		const enabled = entries.filter(({ host }) => host.enabled);
		if (enabled.length === 0) return;
		await runtimeExclusive(() => internalNginx.configureManyNow(enabled, { ...options, keepPrevious: true }));
	},

	/**
	 * @returns {Promise<String>}  the output of nginx -tq
	 */
	test: () => utils.execFile("nginx", ["-tq"]),

	/**
	 * Fetches the missing or outdated OCSP responses (.der stapling files) of the certbot ("acme") or custom
	 * certificates. Bounded per kind (lib/ocsp-fetch.js): concurrent calls share one run, a call within 10 minutes of
	 * the last attempt is skipped unless force is set (stapling switched on), a run is stopped after 60 s (with its
	 * child processes); a failure is logged with the kind. Hosts and the default include staple only when their .der
	 * file exists; a fetch that brings new .der files (onNewResponses) starts the stapling recovery
	 * (internal/stapling-recovery.js), which re-renders the configs written without them.
	 *
	 * @param   {"acme"|"custom"} kind
	 * @param   {Object}  [options]  { force }
	 * @returns {Promise<void>}
	 */
	fetchOcsp,

	/**
	 * @returns {Promise<String>}  the reload's log lines
	 */
	reload: async () => {
		const env = effectiveEnv();
		if (env.ACME_OCSP_STAPLING === "true") await internalNginx.fetchOcsp("acme");
		if (env.CUSTOM_OCSP_STAPLING === "true") await internalNginx.fetchOcsp("custom");

		return reloadInTurn(env);
	},

	/**
	 * reload for a save that is already stored: a failure becomes a public ReloadError naming the saved row
	 *
	 * @param   {Object}   [saved]           the saved row: id, certificate_id
	 * @param   {Object}   [options]
	 * @param   {boolean}  [options.change]  a disable, enable or delete, not a save: the error says the change is kept
	 * @returns {Promise<String>}
	 */
	reloadOrRaise: async (saved, { change = false } = {}) => {
		try {
			return await internalNginx.reload();
		} catch (err) {
			logger.error(`nginx could not reload after a save: ${err.message}`);
			throw new errs.ReloadError(err.message, {
				savedId: saved?.id,
				certificateId: saved?.certificate_id,
				cause: err,
				change,
			});
		}
	},

	/**
	 * @param   {String}  host_type
	 * @param   {Integer} host_id
	 * @returns {String}
	 */
	getConfigName: (host_type, host_id) => {
		if (host_type === "default") {
			return rooted("/usr/local/nginx/conf/conf.d/default.conf");
		}
		return rooted(`/data/nginx/${host_type}/${host_id}.conf`);
	},

	/**
	 * @param   {Object}  host
	 * @returns {Promise<String>}  the rendered locations
	 */
	renderLocations: async (host) => {
		let renderedLocations = "";

		for (const [idx, location] of (host.locations || []).entries()) {
			if (isLocationOff(location)) {
				continue;
			}

			splitForwardHost(location);

			setUpstreamName(location, `upstream_${host.id}_location_${idx}`);
			Object.assign(location, quoteLocation(location));
			renderedLocations += await utils.renderTemplate("_proxy_host_custom_location.conf", location);
		}

		return renderedLocations;
	},

	/**
	 * @param   {Object}  host
	 * @returns {Promise<String>}  the rendered upstream blocks
	 */
	renderUpstreams: async (host) => {
		let renderedUpstreams = "";

		if (["http", "https", "grpc", "grpcs"].includes(host.forward_scheme)) {
			splitForwardHost(host);
			host.npmpro_upstream_block = upstreamBlock(host, "http");

			if (setUpstreamName(host, `upstream_${host.id}`)) {
				renderedUpstreams += await utils.renderTemplate("_upstream.conf", host);
			}
		}

		for (const [idx, location] of (host.locations || []).entries()) {
			if (isLocationOff(location)) {
				continue;
			}

			if (!["http", "https", "grpc", "grpcs"].includes(location.forward_scheme)) {
				continue;
			}

			splitForwardHost(location);
			location.npmpro_upstream_block = upstreamBlock(location, "http");

			if (setUpstreamName(location, `upstream_${host.id}_location_${idx}`)) {
				renderedUpstreams += await utils.renderTemplate("_upstream.conf", location);
			}
		}

		return renderedUpstreams;
	},

	/**
	 * Formats a config like `nginxbeautifier -s 2`, in this process (lib/nginx-beautify.js)
	 *
	 * @param   {String}  text
	 * @returns {Promise<String>}
	 */
	beautify: async (text) => beautify(text),

	/**
	 * Renders the config of a host without writing it
	 *
	 * @param   {String}  host_type
	 * @param   {Object}  host_row
	 * @param   {Object}  [options]
	 * @param   {Object}  [options.env]  env the template reads as env.*, default effectiveEnv() (an apply passes the
	 *                                   values it is about to save)
	 * @param   {boolean} [options.fetchMissingOcsp]  stapling on and no OCSP response yet (a new certificate): fetch
	 *                                   them first; false when the caller already fetched (runtime apply)
	 * @returns {Promise<String>}
	 */
	renderConfig: async (host_type, host_row, { env, fetchMissingOcsp = true } = {}) => {
		const host = structuredClone(host_row);

		host.env = env ?? effectiveEnv();

		// the templates staple only when the OCSP response file exists (not every CA runs an OCSP responder)
		host.npmpro_stapling_file_exists = await staplingFileReady(host, host.env, {
			fetchMissingOcsp,
			fetch: internalNginx.fetchOcsp,
		});

		splitForwardHost(host);

		if (host.domain_names) {
			host.server_names = serverNames(host.domain_names);
		}
		if (host.npmpro_access_list_type === "custom") {
			// access_lists is the ordered array, access_list the object the template reads
			host.access_list = internalProxyHostAccessList.buildAclFile(host.access_lists);
		}
		const hostHtpasswdFileName = internalProxyHostAccessList.getHostFileName(host);
		if (hostHtpasswdFileName.length > 0) {
			host.filename = hostHtpasswdFileName;
		}

		host.npmpro_certificate_unusable = await certificateUnusable(host);

		host.upstreams = await internalNginx.renderUpstreams(host);

		if (host.locations) {
			for (const location of host.locations) {
				// Same as host: the location renders the host's provider; the host's upstream applies
				if (location.npmpro_auth_request === "global") {
					location.npmpro_auth_request = host.npmpro_auth_request ?? "none";
					location.npmpro_auth_request_upstream = "";
				}
				if (location.npmpro_access_list_type === "global") {
					location.access_list = host.access_list;
				} else if (location.npmpro_access_list_type === "custom") {
					// access_lists is the ordered array, access_list the object the template reads
					location.access_list = internalProxyHostAccessList.buildAclFile(location.access_lists);
				}
				// the ACME challenge must stay reachable for every country: a copy, as "global" locations share the host's
				// object; a regular expression location keeps its gates, it can match other paths as well
				if (servesAcmeChallengeOnly(location) && location.access_list) {
					location.access_list = { ...location.access_list, geo_gates: [] };
				}

				const htpasswdFileName = internalProxyHostAccessList.getLocationFileName(host, location);
				if (htpasswdFileName.length > 0) {
					location.filename = htpasswdFileName;
				}
			}
		}

		// a custom location that takes /.well-known/acme-challenge/ over: the built-in one in _common.conf is left out
		// (both would be a duplicate location); disabled locations are not rendered, so they do not count
		host.custom_acme_challenge_location = (host.locations ?? []).some(overridesAcmeChallenge);

		// the country gates every location of a proxy host shares: answered at server level on plain http, before the
		// Force HTTPS redirect (_common.conf); before renderLocations turns the locations into text
		host.npmpro_early_geo_gates = host_type === "proxy_host" ? earlyGeoGates(host) : [];

		// the host's or a location's own upstream; empty: the template uses the Forward authentication default
		for (const provider of AUTH_REQUEST_PROVIDERS) {
			if (usesProvider({ locations: host.locations }, provider)) host[`create_${provider}_locations`] = true;
			host[`auth_request_${provider}_upstream_resolved`] = ownUpstream(host, provider);
		}

		// the landing pages (lib/landing-pages/wiring.js): the page locations and each location's error pages
		const pages = pageWiring(host_type, host);
		host.npmpro_page_locations = pages.locations;
		host.npmpro_pages = pages.host;
		host.npmpro_geo_targets = pages.geoTargets;
		for (const [index, location] of (host.locations ?? []).entries())
			location.npmpro_pages = pages.byLocation[index];

		// the rate limit (lib/rate-limit.js): the zones before the server block, the lines of location / and of each
		// custom location; nothing while it is off
		if (Object.hasOwn(RATE_LIMIT_TYPES, host_type)) {
			const limit = renderRateLimit(host_type, host);
			host.npmpro_rate_limit_zones = limit.zones;
			host.npmpro_rate_limit_place = limit.place;
			for (const [index, location] of (host.locations ?? []).entries())
				location.npmpro_rate_limit_place = limit.locations[index];
		}

		if (host.locations) host.locations = await internalNginx.renderLocations(host);

		if (host_type === "stream") {
			host.npmpro_upstream_block = upstreamBlock(host, "stream");
			// the connection limit (lib/rate-limit.js): the zone before the servers, a limit in each server
			const limit = renderStreamRateLimit(host);
			host.npmpro_rate_limit_zones = limit.zones;
			host.npmpro_rate_limit_place = limit.place;
		}

		const config_text = await utils.renderTemplate(`${host_type}.conf`, host);

		// the beautifier switch of the render's env (advanced.config_beautifier, also inside a runtime save)
		return beautifierOn(host.env) ? internalNginx.beautify(config_text) : config_text;
	},

	/**
	 * @param   {String}  host_type
	 * @param   {Object}  host_row
	 * @param   {Object}  [options]
	 * @param   {boolean} [options.fetchMissingOcsp]  see renderConfig
	 * @returns {Promise<boolean>}  true once the file is written
	 */
	generateConfig: async (host_type, host_row, { fetchMissingOcsp = true } = {}) => {
		const filename = internalNginx.getConfigName(host_type, host_row.id);
		// a host's custom landing pages are files nginx serves; written with every config (a save, a restore, a start)
		if (host_type === "proxy_host" || host_type === "dead_host") await writePlacePages(host_type, host_row);
		const text = await internalNginx.renderConfig(host_type, host_row, { fetchMissingOcsp });
		await writeFile(filename, text, { encoding: "utf8" });
		logger.debug("Wrote config:", filename);
		return true;
	},

	/**
	 * Deletes a host's config (disable, delete) and reloads nginx, in the runtime settings queue (a runtime save
	 * cannot put the config back meanwhile)
	 *
	 * @param   {String}    host_type
	 * @param   {Object}    host
	 * @param   {Object}    [options]
	 * @param   {Function}  [options.also]  runs after the delete, before the reload (access list files)
	 * @param   {Object}    [options.saved]  the row a disable keeps, named in the error
	 * @returns {Promise<void>}
	 */
	removeConfig: (host_type, host, { also, saved } = {}) =>
		runtimeExclusive(async () => {
			await internalNginx.deleteConfig(host_type, host);
			await also?.();
			await internalNginx.reloadOrRaise(saved, { change: true });
			// a disabled or deleted host's pages go once the reload no longer serves them; enabling writes them again
			if (host_type === "proxy_host" || host_type === "dead_host") await removePlacePages(host_type, host.id);
		}),

	/**
	 * @param   {String}  host_type
	 * @param   {Object}  [host]
	 * @returns {Promise<void>}
	 */
	deleteConfig: async (host_type, host) => {
		const config_file = internalNginx.getConfigName(host_type, host?.id ?? 0);

		await rm(config_file, { force: true });
		await rm(`${config_file}.err`, { force: true });
	},

	/**
	 * @param   {String}  host_type
	 * @param   {Object}  [host]
	 * @returns {Promise<void>}
	 */
	renameConfigAsError: async (host_type, host) => {
		const config_file = internalNginx.getConfigName(host_type, host?.id ?? 0);

		await rename(config_file, `${config_file}.err`);
	},
};

export default internalNginx;
