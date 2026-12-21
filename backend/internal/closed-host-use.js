import db from "../db.js";
import { isReachable } from "../lib/allowed-proxy-hosts.js";
import errs from "../lib/error.js";

// An access list or a client certificate CA decides who gets in on a host. Its owner may change it only while every host
// that uses it is one the owner can open (own, or on the allowed list): else an administrator's choice of the list on a
// host of somebody else would be open to the owner of the list. The rule is isReachable, the one place of it.

const HOST_TABLES = ["proxy_host", "redirection_host", "dead_host", "stream"];

const refuse = (message, messageI18n) => {
	throw new errs.ValidationError(message, messageI18n);
};

/**
 * Refuses a change of an access list that is on a proxy host (on the host or on a location) the request cannot open.
 * Administrators and All Items never meet it.
 *
 * @param   {Object}  access
 * @param   {number}  listId
 * @param   {Object}  [conn]  a knex transaction; the plain connection by default
 */
const assertAccessListChangeable = async (access, listId, conn = db()) => {
	if (access.visibility === "all") return;
	const hosts = await conn("npmpro_proxy_host_access_list")
		.join("proxy_host", "proxy_host.id", "npmpro_proxy_host_access_list.proxy_host_id")
		.where("npmpro_proxy_host_access_list.access_list_id", listId)
		.distinct("proxy_host.id", "proxy_host.owner_user_id");
	if (hosts.some((host) => !isReachable(access, "proxy_host", host))) {
		refuse(
			"This access list is on a proxy host you cannot open. Ask an administrator to change it or to take it off the host.",
			"error.access-list-on-closed-host",
		);
	}
};

/**
 * Refuses a change of what a client certificate CA accepts when a host of any type uses it and the request cannot open
 * that host
 *
 * @param   {Object}  access
 * @param   {number}  certificateId
 * @param   {Object}  [conn]
 */
const assertCaChangeable = async (access, certificateId, conn = db()) => {
	if (access.visibility === "all") return;
	for (const table of HOST_TABLES) {
		const hosts = await conn(table)
			.where("npmpro_mtls_certificate_id", certificateId)
			.select("id", "owner_user_id");
		if (hosts.some((host) => !isReachable(access, table, host))) {
			refuse(
				"This client certificate CA is on a host you cannot open. Ask an administrator to change it or to take it off the host.",
				"error.ca-on-closed-host",
			);
		}
	}
};

export { assertAccessListChangeable, assertCaChangeable };
