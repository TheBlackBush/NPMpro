import certificateModel from "../models/certificate.js";

// What a user sees of other users' objects on a proxy host (the owner of an allowed host, a certificate or access list
// another user put on it): the fields the host list and the host window show, named one by one, so a new column never reaches them by itself
const OWNER_FIELDS = ["id", "name", "avatar"];
const CERTIFICATE_FIELDS = ["id", "provider", "nice_name", "domain_names", "expires_on", "npmpro_valid_from"];
const ACCESS_LIST_FIELDS = ["id", "name"];

const pick = (row, fields) => Object.fromEntries(fields.map((field) => [field, row[field]]));

/**
 * Cuts what a request of the visibility Created Items Only sees of another user to these fields (in place): the owner
 * of the host, its certificate and its access lists (also those of its locations). The user's own certificate and
 * access lists, the owner of an own host, every row of an administrator or of All Items, and a host without objects of
 * other users stay as they are.
 *
 * @param   {Object}  access
 * @param   {Object}  row  a proxy host with any of its relations
 * @returns {Object}  the row
 */
const shownHost = (access, row) => {
	if (access.visibility === "all") return row;
	const userId = access.token.getUserId(1);
	const cut = (item, fields) => (item && item.owner_user_id !== userId ? pick(item, fields) : item);
	if (row.owner && row.owner_user_id !== userId) row.owner = pick(row.owner, OWNER_FIELDS);
	if (row.certificate) row.certificate = cut(row.certificate, CERTIFICATE_FIELDS);
	for (const item of [row, ...(row.locations ?? [])]) {
		if (Array.isArray(item.access_lists)) {
			item.access_lists = item.access_lists.map((list) => cut(list, ACCESS_LIST_FIELDS));
		}
	}
	return row;
};

/**
 * Adds npmpro_kept_certificates to a host a request of the visibility Created Items Only reads: its certificate and
 * mTLS CA that belong to another user, so the window can name them (the user's certificate list does not hold them).
 * An own host without such a certificate gets no field; the allowed host of another owner always gets it. One query,
 * and only when the host has a certificate or CA.
 *
 * @param   {Object}  access
 * @param   {Object}  row
 * @returns {Promise<Object>}  the row
 */
const withKeptCertificates = async (access, row) => {
	if (access.visibility === "all") return row;
	const userId = access.token.getUserId(1);
	const ids = [row.certificate_id, row.npmpro_mtls_certificate_id].filter((id) => id > 0);
	const certificates = ids.length === 0 ? [] : await certificateModel.query().whereIn("id", ids).orderBy("id");
	const others = certificates
		.filter((certificate) => certificate.owner_user_id !== userId)
		.map((certificate) => pick(certificate, CERTIFICATE_FIELDS));
	if (others.length > 0 || row.owner_user_id !== userId) row.npmpro_kept_certificates = others;
	return row;
};

export { shownHost, withKeptCertificates };
