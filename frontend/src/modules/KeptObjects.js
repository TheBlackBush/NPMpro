// The certificates and access lists of another owner that a proxy host uses: the host is an allowed one of another
// owner, or one of the user's own on which another user put their certificate or access list. The user's own lists do
// not hold them, so the window takes their names from the host. The server cuts such an object to its name fields,
// without ownerUserId: that is how it is told from one of the user's own, whose rows (as every row an administrator or
// a user with All Items reads) always carry it. Nothing here looks at who owns the host.

/**
 * @param   {Object} [item]  a certificate or access list of a host answer
 * @returns {boolean}
 */
export const isOthersObject = (item) => Boolean(item) && item.ownerUserId === undefined;

/**
 * @param   {Object} [host]  the saved host of the window
 * @returns {{ certificates: Object[], accessLists: Object[] }}  each once
 */
export function keptObjects(host) {
	const lists = [host, ...(host?.locations ?? [])].flatMap((item) => item?.accessLists ?? []).filter(isOthersObject);
	return {
		certificates: host?.npmproKeptCertificates ?? [],
		accessLists: [...new Map(lists.map((list) => [list.id, list])).values()],
	};
}

/**
 * The host a clone starts from: without the certificate, the CA and the access lists of another owner, which a new
 * host cannot use. An access list choice that loses its lists stays "custom", so the window asks for one instead of
 * opening the clone to everybody.
 *
 * @param   {Object} host
 * @returns {Object}
 */
export function withoutKeptObjects(host) {
	const { certificates } = keptObjects(host);
	const isKept = (id) => certificates.some((certificate) => certificate.id === id);
	const own = (item) => ({ ...item, accessLists: (item.accessLists ?? []).filter((list) => !isOthersObject(list)) });
	const clone = { ...own(host), locations: (host.locations ?? []).map(own) };
	if (isKept(clone.certificateId)) {
		Object.assign(clone, { certificateId: 0, npmproMtlsCertificateId: 0 });
		Object.assign(clone, {
			sslForced: false,
			npmproHttp3Support: false,
			hstsEnabled: false,
			hstsSubdomains: false,
		});
	}
	if (isKept(clone.npmproMtlsCertificateId)) clone.npmproMtlsCertificateId = 0;
	if (clone.npmproMtlsCertificateId === 0) {
		Object.assign(clone, { npmproMtlsVerifyClientOptional: false, npmproMtlsBypassAuthRequest: false });
	}
	return clone;
}

/**
 * The lists a field holds, in the field's order: the user's own rows (everything the window knows of them) and, for an
 * id only the host knows, the cut row of another owner (id and name, so nothing else is claimed of it).
 *
 * @param   {number[]}   ids
 * @param   {Object[]}   [own]   the user's access lists
 * @param   {Object[]}   kept    keptObjects(host).accessLists
 * @returns {Object[]}
 */
export const listsOfIds = (ids, own, kept) =>
	ids.map((id) => (own ?? []).find((list) => list.id === id) ?? kept.find((list) => list.id === id)).filter(Boolean);

/**
 * The certificates the window can name: the user's own, then the host's kept ones that are not among them.
 *
 * @param   {Object[]} [own]   the user's certificates
 * @param   {Object[]} kept    keptObjects(host).certificates
 * @returns {Object[]}
 */
export const withKeptCertificates = (own, kept) => [
	...(own ?? []),
	...kept.filter((certificate) => !(own ?? []).some((item) => item.id === certificate.id)),
];
