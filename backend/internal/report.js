import { global as logger } from "../logger.js";
import internalAccessList from "./access-list.js";
import { failedSchedulesOrNone } from "./backup-schedules.js";
import { internalBackupSchedules } from "./backup-service.js";
import internalCertificate from "./certificate.js";
import internalDeadHost from "./dead-host.js";
import internalProxyHost from "./proxy-host.js";
import internalRedirectionHost from "./redirection-host.js";
import internalStream from "./stream.js";

const canView = (access, permission) => {
	try {
		access.can(permission);
		return true;
	} catch {
		return false;
	}
};

const isAdmin = (access) => {
	try {
		access.canAdmin();
		return true;
	} catch {
		return false;
	}
};

const internalReport = {
	/**
	 * The counts of the dashboard: hosts, access lists and certificates per type, hosts with a config error, expiring and
	 * expired certificates and failed backup schedules (administrators only). A count is 0 for a type the user may not
	 * view.
	 *
	 * @param  {Access}   access
	 * @return {Promise<Object>}
	 */
	getHostsReport: async (access) => {
		const userId = access.token.getUserId(1);

		const view = {
			proxy: canView(access, "proxy_hosts:view"),
			redirection: canView(access, "redirection_hosts:view"),
			dead: canView(access, "dead_hosts:view"),
			stream: canView(access, "streams:view"),
			certificate: canView(access, "certificates:view"),
			access_list: canView(access, "access_lists:view"),
		};
		const zero = Promise.resolve(0);

		const [proxy, redirection, stream, dead, access_list, certificate, errors, expiry] = await Promise.all([
			view.proxy ? internalProxyHost.getCount(access) : zero,
			view.redirection ? internalRedirectionHost.getCount(access) : zero,
			view.stream ? internalStream.getCount(access) : zero,
			view.dead ? internalDeadHost.getCount(access) : zero,
			view.access_list ? internalAccessList.getCount(userId, access.visibility) : zero,
			view.certificate ? internalCertificate.getCount(userId, access.visibility) : zero,
			Promise.all([
				view.proxy ? internalProxyHost.getErrorCount(access) : zero,
				view.redirection ? internalRedirectionHost.getErrorCount(access) : zero,
				view.dead ? internalDeadHost.getErrorCount(access) : zero,
				view.stream ? internalStream.getErrorCount(access) : zero,
			]),
			view.certificate
				? internalCertificate.getExpiryCounts(userId, access.visibility)
				: { expiring: 0, expired: 0 },
		]);

		return {
			proxy,
			redirection,
			stream,
			dead,
			access_list,
			certificate,
			errors: { proxy: errors[0], redirection: errors[1], dead: errors[2], stream: errors[3] },
			certificates_expiring: expiry.expiring,
			certificates_expired: expiry.expired,
			// the schedules never fail the dashboard report: a read error is logged and shows none
			backup_schedules_failed: isAdmin(access)
				? await failedSchedulesOrNone(internalBackupSchedules, logger)
				: [],
		};
	},
};

export default internalReport;
