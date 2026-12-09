import { DEAD_HOSTS, PROXY_HOSTS, REDIRECTION_HOSTS, STREAMS } from "./Permissions.js";

// The four sections a retry covers: the API name of the type (the body of Retry all), the key of the dashboard's
// error counts, the permission section and the list that shows the hosts whose config failed
export const RETRY_SECTIONS = Object.freeze([
	{ type: "proxy_hosts", key: "proxy", section: PROXY_HOSTS, path: "/nginx/proxy" },
	{ type: "redirection_hosts", key: "redirection", section: REDIRECTION_HOSTS, path: "/nginx/redirection" },
	{ type: "dead_hosts", key: "dead", section: DEAD_HOSTS, path: "/nginx/404" },
	{ type: "streams", key: "stream", section: STREAMS, path: "/nginx/stream" },
]);

/**
 * Whether a host's config can be retried: enabled, and the last write of its config failed
 *
 * @param {{ enabled?: boolean, npmproNginxOnline?: boolean }} host
 * @returns {boolean}
 */
export const canRetry = (host) => Boolean(host?.enabled && host.npmproNginxOnline === false);

/**
 * The message of a retry of many hosts
 *
 * @param {{ fixed: number, failed: number }} counts
 * @returns {{ id: string, values: { fixed: number, failed: number } }}
 */
export const retrySummary = ({ fixed, failed }) => {
	let kind = "none";
	if (fixed > 0 && failed > 0) kind = "both";
	else if (fixed > 0) kind = "fixed";
	else if (failed > 0) kind = "failed";
	return { id: `host-retry.summary.${kind}`, values: { fixed, failed } };
};

/**
 * The list of a section, filtered to the hosts whose config failed
 *
 * @param {string} type  proxy_hosts, redirection_hosts, dead_hosts or streams
 * @returns {string}
 */
export const listPathOf = (type) => {
	const found = RETRY_SECTIONS.find((s) => s.type === type);
	return found ? `${found.path}?status=error` : "/";
};

/**
 * The types Retry all on the dashboard sends: the sections with config errors the user may manage
 *
 * @param {Record<string, number> | undefined} errors  the dashboard's error counts by key (proxy, redirection, ...)
 * @param {(section: string) => boolean} canManage
 * @returns {string[]}
 */
export const retryTypes = (errors, canManage) =>
	RETRY_SECTIONS.filter((s) => (errors?.[s.key] ?? 0) > 0 && canManage(s.section)).map((s) => s.type);
