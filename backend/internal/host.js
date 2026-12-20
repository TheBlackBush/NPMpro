import { domainToASCII } from "node:url";
import { whereReachable } from "../lib/allowed-proxy-hosts.js";
import errs from "../lib/error.js";
import { locationAuthRequest } from "../lib/forward-auth.js";
import deadHostModel from "../models/dead_host.js";
import proxyHostModel from "../models/proxy_host.js";
import redirectionHostModel from "../models/redirection_host.js";
import internalCertificate from "./certificate.js";

/**
 * @param   {String}  hostname
 * @param   {Array}   existingRows
 * @param   {Integer} [ignoreId]
 * @returns {Boolean}
 */
const checkHostnameRecordsTaken = (hostname, existingRows, ignoreId) =>
	(existingRows || []).some(
		(existingRow) =>
			(!ignoreId || ignoreId !== existingRow.id) &&
			existingRow.domain_names.some(
				(existingHostname) =>
					(domainToASCII(existingHostname) || existingHostname).toLowerCase() ===
					(domainToASCII(hostname) || hostname).toLowerCase(),
			),
	);

const HOSTNAME_MODELS = { proxy: proxyHostModel, redirection: redirectionHostModel, dead: deadHostModel };

const internalHost = {
	/**
	 * Makes the ssl_*, hsts_* and mTLS fields agree: no certificate (and none wanted) turns off force_ssl, HTTP/3 and
	 * the client certificate; an mTLS certificate that is not optional forces SSL; force_ssl off turns off hsts_enabled;
	 * hsts_enabled off turns off hsts_subdomains. Bypassing the auth request needs an optional client certificate and a
	 * real auth request on the host or a location.
	 *
	 * @param   {boolean} newCert  a new certificate is wanted (certificate_id "new")
	 * @param   {object}  data
	 * @param   {object}  [existingData]  the saved host: data is laid over it
	 * @returns {object}  the combined data
	 */
	cleanSslHstsData: (newCert, data, existingData) => {
		const combinedData = { ...existingData, ...data };

		if (!(combinedData.certificate_id > 0) && !newCert) {
			combinedData.ssl_forced = false;
			combinedData.npmpro_http3_support = false;
			combinedData.npmpro_mtls_certificate_id = 0;
		}

		if (!(combinedData.npmpro_mtls_certificate_id > 0)) {
			combinedData.npmpro_mtls_verify_client_optional = false;
		}

		if (combinedData.npmpro_mtls_certificate_id > 0 && !combinedData.npmpro_mtls_verify_client_optional) {
			combinedData.ssl_forced = true;
		}

		if (!combinedData.ssl_forced) {
			combinedData.hsts_enabled = false;
		}

		if (!combinedData.hsts_enabled) {
			combinedData.hsts_subdomains = false;
		}

		combinedData.npmpro_mtls_bypass_auth_request &&=
			combinedData.npmpro_mtls_certificate_id > 0 &&
			combinedData.npmpro_mtls_verify_client_optional === true &&
			[
				combinedData.npmpro_auth_request ?? "none",
				...(combinedData.locations ?? []).map((location) => locationAuthRequest(combinedData, location)),
			].some((value) => value !== "none");

		return combinedData;
	},

	/**
	 * The first name, in the order given, that an enabled host of another row uses. One query per table for all names,
	 * with no LIKE: checkHostnameRecordsTaken decides on every enabled row, so one name or many give the same answer.
	 *
	 * @param   {String[]}  names
	 * @param   {String}    [ignore_type]  'proxy', 'redirection', 'dead'
	 * @param   {Integer}   [ignore_id]    must be supplied if type was also supplied
	 * @returns {Promise<String|undefined>}
	 */
	findTakenHostname: async (names, ignore_type, ignore_id) => {
		if (names.length === 0) return;
		const tables = await Promise.all(
			Object.entries(HOSTNAME_MODELS).map(async ([type, model]) => ({
				rows: await model.query().select("id", "domain_names").where("enabled", 1),
				ignoreId: ignore_type === type && ignore_id ? ignore_id : 0,
			})),
		);
		return names.find((name) =>
			tables.some(({ rows, ignoreId }) => checkHostnameRecordsTaken(name, rows, ignoreId)),
		);
	},

	/**
	 * @param   {String}   hostname
	 * @param   {String}   [ignore_type]
	 * @param   {Integer}  [ignore_id]
	 * @returns {Promise<{hostname: String, is_taken: Boolean}>}
	 */
	isHostnameTaken: async (hostname, ignore_type, ignore_id) => ({
		hostname,
		is_taken: (await internalHost.findTakenHostname([hostname], ignore_type, ignore_id)) !== undefined,
	}),

	/**
	 * The certificate step before a save: certificate_id "new" stays for later (a new certificate is only requested
	 * when everything else is valid), a chosen one must fit. Runs before access.can in every host type.
	 *
	 * @param   {Access}  access
	 * @param   {Object}  data  loses certificate_id when it is "new"
	 * @param   {Object}  [kept]  { certificate_id, npmpro_mtls_certificate_id } the saved host has: these may stay, also
	 *                            when they belong to another user
	 * @returns {Promise<boolean>}  whether a new certificate is wanted
	 */
	checkCertificates: async (access, data, kept = {}) => {
		const createCertificate = data.certificate_id === "new";
		if (createCertificate) {
			delete data.certificate_id;
		} else if (data.certificate_id > 0) {
			await internalCertificate.get(access, {
				id: data.certificate_id,
				mtls: false,
				kept: data.certificate_id === kept.certificate_id,
			});
		}
		if (data.npmpro_mtls_certificate_id > 0) {
			await internalCertificate.get(access, {
				id: data.npmpro_mtls_certificate_id,
				mtls: true,
				kept: data.npmpro_mtls_certificate_id === kept.npmpro_mtls_certificate_id,
			});
		}
		return createCertificate;
	},

	/**
	 * Refuses the first name, in the order given, that another enabled host uses
	 *
	 * @param {String[]}  names
	 * @param {Object}    [options]
	 * @param {String}    [options.ignoreType]  "proxy", "redirection" or "dead"
	 * @param {Number}    [options.ignoreId]
	 * @param {String}    [options.suffix]      added to the message
	 * @throws {errs.ValidationError}  a name is taken
	 */
	assertHostnamesFree: async (names, { ignoreType, ignoreId, suffix = "" } = {}) => {
		const taken = await internalHost.findTakenHostname(names, ignoreType, ignoreId);
		if (taken !== undefined) {
			throw new errs.ValidationError(`${taken} is already in use${suffix}`);
		}
	},

	/**
	 * The report counts of a host model
	 *
	 * @param   {Object}  model
	 * @returns {{getCount: Function, getErrorCount: Function}}
	 */
	hostCounts: (model) => {
		const count = (query, access) => whereReachable(query, access, model.tableName).resultSize();
		return {
			getCount: (access) => count(model.query(), access),
			// enabled hosts whose nginx config was rejected
			getErrorCount: (access) =>
				count(model.query().where("enabled", 1).andWhere("npmpro_nginx_online", 0), access),
		};
	},
};

export default internalHost;
