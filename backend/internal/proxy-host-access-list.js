import { readdir, rm } from "node:fs/promises";
import errs from "../lib/error.js";
import { rooted } from "../lib/paths.js";
import { access as logger } from "../logger.js";
import accessListModel from "../models/access_list.js";
import internalAccessList from "./access-list.js";

const GENERATED_DIR = rooted("/data/access");

const getMergedItems = (accessLists) => {
	const byName = new Map();

	for (const accessList of accessLists || []) {
		for (const item of accessList.items || []) {
			if (!item.username) continue;
			// a row with a password beats a blank one of the same name, wherever its list sits
			if (!byName.has(item.username) || (!byName.get(item.username).password && item.password)) {
				byName.set(item.username, item);
			}
		}
	}
	return [...byName.values()];
};

const getHostFilePrefix = (proxyHost) => `host-${proxyHost.id}`;

/**
 * @param   {*}  proxyHost
 * @returns {string}  the merged htpasswd file of the host's custom access lists
 */
const getProxyHostFilename = (proxyHost) => `${GENERATED_DIR}/${getHostFilePrefix(proxyHost)}`;

/**
 * @param   {*}  proxyHost
 * @param   {*}  location
 * @returns {string}  the merged htpasswd file of the location's custom access lists
 */
const getProxyLocationFilename = (proxyHost, location) =>
	`${GENERATED_DIR}/${getHostFilePrefix(proxyHost)}-location-${location.id}`;

const findHostFiles = async (proxyHost, files) => {
	const prefix = getHostFilePrefix(proxyHost);
	const entries = files ?? (await internalProxyHostAccessList.listFiles());

	return entries
		.filter((entry) => entry.isFile() && (entry.name === prefix || entry.name.startsWith(`${prefix}-`)))
		.map((entry) => `${GENERATED_DIR}/${entry.name}`);
};

const writeHtpasswdFile = async (filename, items, label) => {
	logger.info(`Building multi Access file ${filename} for: ${label}`);

	await internalAccessList.writeData(filename, items);
	logger.success(`Built merged Access file ${filename} for: ${label}`);
};

/**
 * Writes the merged file of a host with two or more custom lists
 *
 * @param   {*}  proxyHost
 * @param   {*}  accessLists
 * @returns {Promise<void>}
 */
const buildHostFile = async (proxyHost, accessLists) => {
	if (accessLists.length < 2) {
		// one list uses the default acl file, none needs no file
		return;
	}
	const effectiveAccess = internalProxyHostAccessList.buildAclFile(accessLists);

	if (effectiveAccess.items.length === 0) return; // don't create an empty file
	await writeHtpasswdFile(getProxyHostFilename(proxyHost), effectiveAccess.items, `proxy host #${proxyHost.id}`);
};

/**
 * Writes the merged file of a location with two or more custom lists
 *
 * @param   {*}  proxyHost
 * @param   {*}  location
 * @param   {*}  accessLists
 * @returns {Promise<void>}
 */
const buildLocationFile = async (proxyHost, location, accessLists) => {
	if (accessLists.length < 2) {
		// one list uses the default acl file, none needs no file
		return;
	}
	const effectiveAccess = internalProxyHostAccessList.buildAclFile(accessLists);

	if (effectiveAccess.items.length === 0) return; // don't create an empty file
	await writeHtpasswdFile(
		getProxyLocationFilename(proxyHost, location),
		effectiveAccess.items,
		`proxy host #${proxyHost.id} location #${location.id}`,
	);
};

const internalProxyHostAccessList = {
	/**
	 * The effective access of a host or location: the merged users, the client rules, the country gates and the
	 * satisfy, auth header and denied page settings of the lists
	 *
	 * @param   {*}  list  the access lists in order
	 * @returns {Object}  { items, clients, geo_gates, satisfy_any, pass_auth, denied_page, denied_list_id,
	 *          source_acl_ids }
	 */
	buildAclFile: (list) => {
		const lists = list || [];
		const first = lists[0] || null; // satisfy any and the denied page come from the first acl

		const isAllowAll = (rule) => rule?.directive === "allow" && rule?.address?.trim().toLowerCase() === "all";
		const isDenyAll = (rule) => rule?.directive === "deny" && rule?.address?.trim().toLowerCase() === "all";
		// a list takes part with a rule for a specific address or with only deny all rules; every other all rule
		// renders nothing as before, so a list with only allow all keeps its password under satisfy any
		const withRules = lists.filter((l) => {
			const rules = l.clients ?? [];
			return (
				rules.length > 0 &&
				(rules.every(isDenyAll) || rules.some((c) => c.address?.trim().toLowerCase() !== "all"))
			);
		});
		// allow all only when every list on the host ends with allow all; a list without client rules or with another
		// last rule votes deny
		const catchAll =
			lists.length > 0 && lists.every((l) => isAllowAll((l.clients ?? []).at(-1)))
				? { directive: "allow", address: "all" }
				: { directive: "deny", address: "all" };

		const specificRules = lists
			.flatMap((l) => l.clients || [])
			.filter((c) => c.address?.trim().toLowerCase() !== "all");
		// a lone deny all renders too: without it a deny all only list left the host open
		const clients = withRules.length === 0 ? [] : [...specificRules, catchAll];
		return {
			items: getMergedItems(lists),
			clients,
			// the country gates, in list order; the template checks them before the IP and password rules
			geo_gates: lists
				.filter((l) => l.npmpro_geo_mode && l.npmpro_geo_mode !== "off")
				.map((l) => ({ id: l.id, drop: Boolean(l.npmpro_geo_drop) })),
			satisfy_any: Boolean(first?.satisfy_any),
			// the Authorization header reaches the upstream only when every list that asks for a password allows it
			pass_auth: lists.every((l) => l.pass_auth || !l.items?.length),
			// the denied page of the first list counts, like satisfy any and pass auth; a custom page without html has
			// no file, so the global page stands in
			denied_page:
				first?.npmpro_denied_page === "custom" && !first.npmpro_denied_page_html
					? "global"
					: (first?.npmpro_denied_page ?? "global"),
			denied_list_id: first?.id ?? 0,
			source_acl_ids: lists.map((l) => l.id).filter((id) => Number.isInteger(id)),
		};
	},

	/**
	 * One read of the generated folder, for a batch of build or delete calls
	 *
	 * @returns {Promise<import("node:fs").Dirent[]>}
	 */
	listFiles: () => readdir(GENERATED_DIR, { withFileTypes: true }),

	/**
	 * Removes the generated files of the host (and of its locations)
	 *
	 * @param {*} proxyHost
	 * @param {import("node:fs").Dirent[]} [files]  a listFiles() result shared by a batch
	 */
	delete: async (proxyHost, files) => {
		const oldFiles = await findHostFiles(proxyHost, files);
		for (const file of oldFiles) {
			await rm(file, { force: true });
		}
	},

	/**
	 * @param   {*}  proxyHost
	 * @returns {string}  the file of its access list ("" when it has no custom list)
	 */
	getHostFileName: (proxyHost) => {
		if (proxyHost.npmpro_access_list_type === "custom") {
			const accessLists = Array.isArray(proxyHost.access_lists) ? proxyHost.access_lists : [];
			if (accessLists.length === 1) {
				return internalAccessList.getFilename(accessLists[0]);
			}
			return getProxyHostFilename(proxyHost);
		}
		return "";
	},

	/**
	 * @param   {*}  proxyHost
	 * @param   {*}  location
	 * @returns {string}  the file of its access list ("" when it has none)
	 */
	getLocationFileName: (proxyHost, location) => {
		if (location.npmpro_access_list_type === "global") {
			return internalProxyHostAccessList.getHostFileName(proxyHost);
		}
		if (location.npmpro_access_list_type === "custom") {
			const accessLists = Array.isArray(location.access_lists) ? location.access_lists : [];
			if (accessLists.length === 1) {
				return internalAccessList.getFilename(accessLists[0]);
			}
			return getProxyLocationFilename(proxyHost, location);
		}
		return "";
	},

	/**
	 * Writes the merged htpasswd files of a proxy host and its locations (nothing for another host type)
	 *
	 * @param {string} host_type
	 * @param {*} proxyHost
	 * @param {import("node:fs").Dirent[]} [files]  a listFiles() result shared by a batch
	 */
	build: async (host_type, proxyHost, files) => {
		if (host_type !== "proxy_host") {
			return;
		}

		await internalProxyHostAccessList.delete(proxyHost, files);

		await buildHostFile(proxyHost, proxyHost.access_lists ?? []);

		for (const location of proxyHost.locations || []) {
			// global will use the host file name anyway
			if (location.npmpro_access_list_type === "custom") {
				await buildLocationFile(proxyHost, location, location.access_lists ?? []);
			}
		}
	},

	/**
	 * @param {Access} access
	 * @param {*} proxyHost
	 * @param {number[]} [keptIds]  the access lists the saved host has: they may stay, also another user's
	 * @throws {errs.ValidationError}  a custom selection without lists, with a duplicate, or with a list that is gone
	 *         or not the user's (unless the saved host has it)
	 * @returns {Promise<void>}
	 */
	validateAccessLists: async (access, proxyHost, keptIds = []) => {
		if (!proxyHost) {
			return;
		}
		const aclIds = new Set(); // make sure no ACLs are being submitted that have been deleted
		const validateCustomSelection = (accessListType, accessListIds) => {
			if (accessListType === "custom") {
				if (!Array.isArray(accessListIds) || accessListIds.length === 0) {
					throw new errs.ValidationError(
						"Custom Access Lists require at least 1 access list to be specified",
					);
				}
				// This should never happen unless a different frontend is used. Proper deduplication happens later
				if (new Set(accessListIds).size !== accessListIds.length) {
					throw new errs.ValidationError("Duplicate Access Lists Found");
				}
				for (const id of accessListIds) {
					aclIds.add(id);
				}
			}
		};

		validateCustomSelection(proxyHost.npmpro_access_list_type, proxyHost.npmpro_access_list_ids);
		if (Array.isArray(proxyHost.locations)) {
			for (const location of proxyHost.locations) {
				validateCustomSelection(location.npmpro_access_list_type, location.npmpro_access_list_ids);
			}
		}
		// every uploaded access list must still exist
		if (aclIds.size > 0) {
			const query = accessListModel
				.query()
				.whereIn("id", [...aclIds])
				.select("id");

			if (access.visibility !== "all") {
				query.andWhere((either) =>
					either.where("owner_user_id", access.token.getUserId(1)).orWhereIn("id", keptIds),
				);
			}

			if (!aclIds.isSubsetOf(new Set((await query).map((row) => row.id)))) {
				throw new errs.ValidationError("One or more selected Access Lists no longer exist");
			}
		}
	},

	/**
	 * Sets npmpro_access_list_ids for create and update
	 * @param {Object} proxyHost
	 * @returns {Object}
	 */
	cleanAccessListTypes(proxyHost) {
		const getAccessListIds = (item) => {
			if (item.npmpro_access_list_type === "custom") {
				return item.npmpro_access_list_ids ?? item.access_lists?.map(({ id }) => id) ?? [];
			}
			return [];
		};

		proxyHost.npmpro_access_list_ids = getAccessListIds(proxyHost);
		for (const location of proxyHost.locations ?? []) location.npmpro_access_list_ids = getAccessListIds(location);
		return proxyHost;
	},
};

export default internalProxyHostAccessList;
