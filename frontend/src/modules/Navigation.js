import {
	ACCESS_LISTS,
	ADMIN,
	CERTIFICATES,
	DEAD_HOSTS,
	hasPermission,
	PROXY_HOSTS,
	REDIRECTION_HOSTS,
	STREAMS,
	VIEW,
} from "./Permissions.js";

// The app's main links, in the order the top bar, the sidebar, the phone menu and the command palette show them.
// Users and Audit Log are reached through Settings, DNS Credentials through Certificates,
// GoAccess through Monitoring (its last tab).
export const NAV_ITEMS = Object.freeze([
	{ id: "dashboard", to: "/", labelKey: "dashboard" },
	{ id: "proxy-hosts", to: "/nginx/proxy", labelKey: "proxy-hosts", permissionSection: PROXY_HOSTS },
	{
		id: "redirection-hosts",
		to: "/nginx/redirection",
		labelKey: "redirection-hosts",
		permissionSection: REDIRECTION_HOSTS,
	},
	{ id: "dead-hosts", to: "/nginx/404", labelKey: "dead-hosts", permissionSection: DEAD_HOSTS },
	{ id: "streams", to: "/nginx/stream", labelKey: "streams", permissionSection: STREAMS },
	{ id: "certificates", to: "/certificates", labelKey: "certificates-dns", permissionSection: CERTIFICATES },
	{ id: "access-lists", to: "/access", labelKey: "access-lists", permissionSection: ACCESS_LISTS },
	{ id: "monitoring", to: "/monitoring", labelKey: "monitoring", permissionSection: ADMIN },
	{ id: "settings", to: "/settings", labelKey: "settings", permissionSection: ADMIN },
]);

/**
 * The links a user may open. Monitoring shows while traffic statistics, CrowdSec (user.monitoring) or the live log
 * (user.liveLog) are on. GoAccess forces the log files on, so liveLog is true whenever GoAccess runs.
 *
 * @param   {{ roles?: string[], permissions?: Object, monitoring?: boolean, liveLog?: boolean }|undefined} user
 * @returns {Array<{ id: string, to: string, labelKey: string, external: boolean }>}
 */
export function visibleNavItems(user) {
	return NAV_ITEMS.flatMap((item) => {
		if (!item.permissionSection) return [{ ...item, external: false }];
		if (!user || !hasPermission(item.permissionSection, VIEW, user.permissions, user.roles)) return [];
		if (item.id === "monitoring" && !user.monitoring && !user.liveLog) return [];
		return [{ ...item, external: false }];
	});
}

/**
 * Where /monitoring leads: Traffic while monitoring is on, else the Live log.
 *
 * @param   {{ monitoring?: boolean }} user
 * @returns {"/monitoring/traffic"|"/monitoring/live"}
 */
export function monitoringLanding(user) {
	return user.monitoring ? "/monitoring/traffic" : "/monitoring/live";
}
