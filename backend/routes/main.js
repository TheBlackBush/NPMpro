import express from "express";
import internalDeadHost from "../internal/dead-host.js";
import { resetOffered } from "../internal/mail-setting.js";
import internalProxyHost from "../internal/proxy-host.js";
import internalRedirectionHost from "../internal/redirection-host.js";
import internalStream from "../internal/stream.js";
import { maintenance } from "../lib/database/maintenance.js";
import errs from "../lib/error.js";
import { warningDays } from "../lib/expiry.js";
import hostRouter from "../lib/express/host-router.js";
import requireLogin from "../lib/express/require-login.js";
import { sessionOnlyFor } from "../lib/express/session-only.js";
import { redirectsAllHttp } from "../lib/https-redirect.js";
import { getOidcConfig } from "../lib/oidc-config.js";
import { OIDC_DEFAULTS } from "../lib/oidc-rules.js";
import { isSetup } from "../setup.js";
import apiTokensRoutes from "./api-tokens.js";
import auditLogRoutes from "./audit-log.js";
import backupSchedulesRoutes from "./backup-schedules.js";
import backupsRoutes from "./backups.js";
import databaseRoutes from "./database.js";
import mcpRoutes from "./mcp.js";
import migrationRoutes from "./migration.js";
import monitoringRoutes from "./monitoring.js";
import accessListsRoutes from "./nginx/access_lists.js";
import certificatesHostsRoutes from "./nginx/certificates.js";
import ddnsRoutes from "./nginx/ddns.js";
import ddnsRecordsRoutes from "./nginx/ddns_records.js";
import dnsCheckRoutes from "./nginx/dns_check.js";
import dnsCredentialsRoutes from "./nginx/dns_credentials.js";
import dnsDomainsRoutes from "./nginx/dns_domains.js";
import retryFailedRoutes from "./nginx/retry_failed.js";
import notificationsRoutes from "./notifications.js";
import oidcRoutes from "./oidc.js";
import passwordResetRoutes from "./password-reset.js";
import reportsRoutes from "./reports.js";
import schemaRoutes from "./schema.js";
import settingsRoutes from "./settings.js";
import tokensRoutes from "./tokens.js";
import usersRoutes from "./users.js";
import versionRoutes from "./version.js";
import webhooksRoutes from "./webhooks.js";

const router = express.Router({
	caseSensitive: true,
	strict: true,
	mergeParams: true,
});

/**
 * Public description of the OIDC login button
 */
const oidcHealth = ({ active, values }) => {
	const { label, color, icon } = values.button;
	return {
		active,
		label,
		color,
		icon:
			icon?.type === "file"
				? { type: "file", url: `/api/oidc/icon?v=${encodeURIComponent(icon.updated_on ?? 0)}` }
				: { type: "builtin", name: icon?.name ?? OIDC_DEFAULTS.button.icon.name },
	};
};

/**
 * Health Check
 * GET /api
 */
router.get(["/api", "/api/"], async (_, res /*, next*/) => {
	const cfg = await getOidcConfig();
	res.status(200).send({
		status: "OK",
		setup: await isSetup(),
		password: !(cfg.active && cfg.values.disable_password),
		// only while a reset by mail is offered: the sign-in page shows the forgot password link on it
		...((await resetOffered(cfg)) ? { password_reset: true } : {}),
		cert_warning_days: warningDays(),
		// the host windows tell about it beside Force HTTPS, also to users who cannot open the settings
		redirect_http: redirectsAllHttp(),
		oidc: oidcHealth(cfg),
		// every page polls this: the banner, and the move window's sign that the new process answers
		...(maintenance.active() ? { maintenance: "database-move" } : {}),
	});
});

/**
 * Auth Check, used by the nginx auth_request directive for browser pages: a session only
 * GET /api/auth
 */
router.get("/api/auth", requireLogin(), sessionOnlyFor("GET /auth"), (_, res) => {
	res.sendStatus(200);
});

/**
 * Admin Auth Check, used by the nginx auth_request directive for browser pages: a session only
 * GET /api/auth/admin
 */
router.get("/api/auth/admin", requireLogin(), sessionOnlyFor("GET /auth/admin"), (_, res) => {
	res.locals.access.canAdmin();
	res.sendStatus(200);
});

// the old Swagger UI address: the browser keeps a #/<group>/<operationId> anchor, the reference page rewrites it
router.get(["/api/docs", "/api/docs/"], (_req, res) => res.redirect(302, "/api-reference"));
router.use("/api/schema", schemaRoutes);
router.use("/api/tokens", tokensRoutes);
router.use("/api/notifications", notificationsRoutes);
router.use("/api/webhooks", webhooksRoutes);
router.use("/api/oidc", oidcRoutes);
router.use("/api/password-reset", passwordResetRoutes);
router.use("/api/users", usersRoutes);
router.use("/api/api-tokens", apiTokensRoutes);
router.use("/api/audit-log", auditLogRoutes);
// before /api/backups, whose /:name would take /schedules
router.use("/api/backups/schedules", backupSchedulesRoutes);
router.use("/api/backups", backupsRoutes);
router.use("/api/database", databaseRoutes);
router.use("/api/migration", migrationRoutes);
router.use("/api/reports", reportsRoutes);
router.use("/api/mcp", mcpRoutes);
router.use("/api/monitoring", monitoringRoutes);
router.use("/api/settings", settingsRoutes);
router.use("/api/version", versionRoutes);
const PLAIN_EXPAND = ["owner", "certificate"];
const WITH_DNS_EXPAND = [...PLAIN_EXPAND, "dns_records"];
router.use(
	"/api/nginx/proxy-hosts",
	hostRouter({
		internal: internalProxyHost,
		path: "/nginx/proxy-hosts",
		expandEnum: ["owner", "access_lists", "certificate", "dns_records"],
		idParam: "host_id",
	}),
);
router.use(
	"/api/nginx/redirection-hosts",
	hostRouter({
		internal: internalRedirectionHost,
		path: "/nginx/redirection-hosts",
		expandEnum: WITH_DNS_EXPAND,
		idParam: "host_id",
	}),
);
router.use(
	"/api/nginx/dead-hosts",
	hostRouter({
		internal: internalDeadHost,
		path: "/nginx/dead-hosts",
		expandEnum: WITH_DNS_EXPAND,
		idParam: "host_id",
	}),
);
router.use(
	"/api/nginx/streams",
	hostRouter({
		internal: internalStream,
		path: "/nginx/streams",
		expandEnum: PLAIN_EXPAND,
		idParam: "stream_id",
	}),
);
router.use("/api/nginx/retry-failed", retryFailedRoutes);
router.use("/api/nginx/access-lists", accessListsRoutes);
router.use("/api/nginx/certificates", certificatesHostsRoutes);
router.use("/api/nginx/dns-credentials", dnsCredentialsRoutes);
router.use("/api/nginx/dns-check", dnsCheckRoutes);
router.use("/api/nginx/ddns-records", ddnsRecordsRoutes);
router.use("/api/nginx/ddns", ddnsRoutes);
router.use("/api/nginx/dns-domains", dnsDomainsRoutes);

/** ALL /api/*: 404 for every other route */
router.all(/(?<path>.+)/u, (req, _, next) => {
	next(new errs.ItemNotFoundError(req.params.path));
});

export default router;
