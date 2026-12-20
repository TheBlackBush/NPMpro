import { whereReachable } from "../lib/allowed-proxy-hosts.js";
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

/** Enabled hosts of the type whose config failed, the ones the caller reaches when the visibility is "user" */
const failedRows = (access, { model, hostType, graph }) => {
	const query = model.query().where("enabled", 1).andWhere("npmpro_nginx_online", 0).withGraphFetched(graph);
	if (access.visibility === "user") whereReachable(query, access, hostType);
	return query;
};

/**
 * Retries the rows with one batch, then splits them by the state their rows have afterwards and writes one audit row
 * per host. The rows are loaded in the runtime queue (see retryConfigs). The split and the audit rows are also made
 * when the reload fails (configureManyNow stored the states before it), into result, then the error is raised.
 *
 * @param   {Object}    access
 * @param   {() => Promise<Array<{section: String, rows: Object[]}>>}  loadGroups
 * @param   {{fixed: Array, failed: Array}}  [result]  filled in place, so a caller that catches still has it
 * @returns {Promise<{fixed: Array, failed: Array}>}
 */
const retryGroups = async (access, loadGroups, result = { fixed: [], failed: [] }) => {
	let entries = [];
	try {
		await retryConfigs(async () => {
			entries = (await loadGroups()).flatMap(({ section, rows }) =>
				rows.map((host) => ({ model: TYPES[section].model, hostType: TYPES[section].hostType, host, section })),
			);
			return entries;
		});
	} finally {
		const saved = [];
		for (const { section, host } of entries) {
			const row = await TYPES[section].model.query().findById(host.id);
			if (!row) continue;
			saved.push({ section, row });
			if (row.npmpro_nginx_online) result.fixed.push({ type: section, id: host.id });
			else result.failed.push({ type: section, id: host.id, error: row.npmpro_nginx_err });
		}
		for (const { section, row } of saved) {
			await internalAuditLog.add(access, {
				action: "retried",
				object_type: TYPES[section].auditType,
				object_id: row.id,
				meta: auditPageHtml(row),
			});
		}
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
 * @throws  {errs.PermissionError}  at once (not as a rejected promise) when the caller manages none of the types
 * @returns {Promise<{fixed: Array<{type: String, id: number}>, failed: Array<{type: String, id: number, error: String}>}>}
 */
const retryFailed = (access, { types } = {}) => {
	const allowed = (types ?? Object.keys(TYPES)).filter((section) => access.level(section) === "manage");
	if (allowed.length === 0) throw new errs.PermissionError("Permission Denied");
	return retryGroups(access, async () => {
		const groups = [];
		for (const section of allowed) groups.push({ section, rows: await failedRows(access, TYPES[section]) });
		return groups;
	});
};

/**
 * After a forward authentication default upstream was saved: retries the failed enabled proxy hosts that follow the
 * default of a provider that now has one. Never throws (the settings save is done), a failure is one warn line and
 * the answer says what the rows say (a failure before any host was written counts the matching hosts as failed).
 *
 * @param   {Object}  access
 * @returns {Promise<{fixed: number, failed: number}>}
 */
const retryForwardAuthHosts = async (access) => {
	let count = 0;
	const result = { fixed: [], failed: [] };
	const counts = () => ({ fixed: result.fixed.length, failed: result.failed.length });
	try {
		await retryGroups(
			access,
			async () => {
				const env = effectiveEnv();
				const rows = await failedRows(access, TYPES.proxy_hosts);
				const wanted = new Set();
				for (const provider of AUTH_REQUEST_PROVIDERS) {
					if (!env[`AUTH_REQUEST_${provider.toUpperCase()}_UPSTREAM`]) continue;
					for (const host of proxyHostsForProvider(rows, provider)) wanted.add(host);
				}
				count = wanted.size;
				return [{ section: "proxy_hosts", rows: [...wanted] }];
			},
			result,
		);
		return counts();
	} catch (error) {
		logger.warn(
			`Retrying the proxy hosts that wait for a forward authentication upstream failed: ${error?.message}`,
		);
		return result.fixed.length + result.failed.length > 0 ? counts() : { fixed: 0, failed: count };
	}
};

export { retryFailed, retryForwardAuthHosts };
