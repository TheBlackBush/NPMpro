import errs from "../lib/error.js";
import { AUTH_REQUEST_PROVIDERS, proxyHostsForProvider } from "../lib/forward-auth.js";
import { PROXY_HOST_GRAPH, STREAM_GRAPH } from "../lib/host-expand.js";
import { auditPageHtml } from "../lib/landing-pages/types.js";
import { effectiveEnv } from "../lib/runtime-config.js";
import { global as logger } from "../logger.js";
import deadHostModel from "../models/dead_host.js";
import proxyHostModel from "../models/proxy_host.js";
import redirectionHostModel from "../models/redirection_host.js";
import streamModel from "../models/stream.js";
import internalAuditLog from "./audit-log.js";
import { retryConfigs } from "./host-retry.js";

const TYPES = {
	proxy_hosts: { model: proxyHostModel, hostType: "proxy_host", auditType: "proxy-host", graph: PROXY_HOST_GRAPH },
	redirection_hosts: {
		model: redirectionHostModel,
		hostType: "redirection_host",
		auditType: "redirection-host",
		graph: "certificate",
	},
	dead_hosts: { model: deadHostModel, hostType: "dead_host", auditType: "dead-host", graph: "certificate" },
	streams: { model: streamModel, hostType: "stream", auditType: "stream", graph: STREAM_GRAPH },
};

/** Enabled hosts of the type whose config failed, the caller's own when the visibility is "user" */
const failedRows = (access, { model, graph }) => {
	const query = model.query().where("enabled", 1).andWhere("npmpro_nginx_online", false).withGraphFetched(graph);
	if (access.visibility === "user") query.andWhere("owner_user_id", access.token.getUserId(1));
	return query;
};

/**
 * Retries the rows with one batch, then splits them by the state their rows have afterwards and writes one audit row
 * per host
 *
 * @param   {Object}  access
 * @param   {Array<{section: String, rows: Object[]}>}  groups
 * @returns {Promise<{fixed: Array, failed: Array}>}
 */
const retryGroups = async (access, groups) => {
	const entries = groups.flatMap(({ section, rows }) =>
		rows.map((host) => ({ model: TYPES[section].model, hostType: TYPES[section].hostType, host, section })),
	);
	const result = { fixed: [], failed: [] };
	if (entries.length === 0) return result;

	await retryConfigs(entries);

	for (const { section, host } of entries) {
		const { model, auditType } = TYPES[section];
		const saved = await model.query().findById(host.id);
		if (!saved) continue;
		if (saved.npmpro_nginx_online) result.fixed.push({ type: section, id: host.id });
		else result.failed.push({ type: section, id: host.id, error: saved.npmpro_nginx_err });
		await internalAuditLog.add(access, {
			action: "retried",
			object_type: auditType,
			object_id: host.id,
			meta: auditPageHtml(saved),
		});
	}
	return result;
};

/**
 * Retries every enabled host of the requested types whose config failed (npmpro_nginx_online false), the ones the
 * caller may manage and see
 *
 * @param   {Object}    access
 * @param   {Object}    [options]
 * @param   {String[]}  [options.types]  permission sections, default all four
 * @returns {Promise<{fixed: Array<{type: String, id: number}>, failed: Array<{type: String, id: number, error: String}>}>}
 */
const retryFailed = async (access, { types } = {}) => {
	const allowed = (types ?? Object.keys(TYPES)).filter((section) => access.level(section) === "manage");
	if (allowed.length === 0) throw new errs.PermissionError("Permission Denied");
	const groups = [];
	for (const section of allowed) groups.push({ section, rows: await failedRows(access, TYPES[section]) });
	return retryGroups(access, groups);
};

/**
 * After a forward authentication default upstream was saved: retries the failed enabled proxy hosts that follow the
 * default of a provider that now has one. Never throws (the settings save is done), a failure is one warn line.
 *
 * @param   {Object}  access
 * @returns {Promise<{fixed: number, failed: number}>}
 */
const retryForwardAuthHosts = async (access) => {
	let count = 0;
	try {
		const env = effectiveEnv();
		const rows = await failedRows(access, TYPES.proxy_hosts);
		const wanted = new Set();
		for (const provider of AUTH_REQUEST_PROVIDERS) {
			if (!env[`AUTH_REQUEST_${provider.toUpperCase()}_UPSTREAM`]) continue;
			for (const host of proxyHostsForProvider(rows, provider)) wanted.add(host);
		}
		count = wanted.size;
		const { fixed, failed } = await retryGroups(access, [{ section: "proxy_hosts", rows: [...wanted] }]);
		return { fixed: fixed.length, failed: failed.length };
	} catch (error) {
		logger.warn(
			`Retrying the proxy hosts that wait for a forward authentication upstream failed: ${error?.message}`,
		);
		return { fixed: 0, failed: count };
	}
};

export { retryFailed, retryForwardAuthHosts };
