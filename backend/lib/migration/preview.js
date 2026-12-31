import { readdir } from "node:fs/promises";
import path from "node:path";
import { AUTH_REQUEST_PROVIDERS, ownUpstream, usesProvider } from "../forward-auth.js";
import { readData } from "./stage.js";

// What the wizard shows before anything is applied: names only, no credential, password or key

const MAX_NAMES = 200;
const MAX_LENGTH = 1000;
// the first of the names, and none at any length: they come from the old data
const cut = (name) => String(name ?? "").slice(0, MAX_LENGTH);
const shown = (names) => names.slice(0, MAX_NAMES).map(cut);

const hostName = (row) => (row.domain_names ?? []).join(", ");
// said as a stream, so that the port is not read as a domain
const streamName = (row) => `stream ${row.incoming_port}`;
const ITEMS = {
	proxy_hosts: ["proxy_host", hostName],
	redirection_hosts: ["redirection_host", hostName],
	dead_hosts: ["dead_host", hostName],
	streams: ["stream", (row) => String(row.incoming_port)],
	certificates: ["certificate", (row) => row.nice_name || hostName(row)],
	access_lists: ["access_list", (row) => row.name],
	dns_credentials: ["npmpro_dns_credential", (row) => row.name],
	settings_default_site: ["setting", (row) => row.value],
};

// raw nginx configuration, or a plain value that would end its own line in the host config
const CONFIG_FIELDS = ["advanced_config", "npmpro_location_config", "npmpro_advanced_config"];
// numbers too: SQLite keeps text in a number column
const PLAIN_FIELDS = [
	"forward_scheme",
	"forward_host",
	"forward_port",
	"forward_http_code",
	"forward_domain_name",
	"incoming_port",
	"forwarding_host",
	"forwarding_port",
	"certificate_id",
	"npmpro_mtls_certificate_id",
	"npmpro_auth_request_upstream",
	"npmpro_lb_hash_key",
	// of an extra server
	"host",
	// of an access list rule
	"directive",
	"address",
];
// a quote too: it would undo the quotes of the next value
const ENDS_PLAIN = /[\s;{}"']/u;
// with their space: without it the quote of the path would belong to the type
const LOCATION_TYPES = new Set(["", "@", "= ", "~ ", "~* ", "^~ "]);
// domain names and location paths are quoted, but the names are also in a comment at the top of the file
const LINE_BREAK = /[\r\n]/u;
const hasOwnConfig = (row) =>
	CONFIG_FIELDS.some((field) => String(row[field] ?? "").trim() !== "") ||
	PLAIN_FIELDS.some((field) => ENDS_PLAIN.test(row[field] ?? "")) ||
	!LOCATION_TYPES.has(row.location_type ?? "") ||
	(row.domain_names ?? []).some((name) => LINE_BREAK.test(name));

// the ids of the rows whose child rows bring configuration
const ownersOf = (children, key) => new Set(children.filter(hasOwnConfig).map((child) => String(child[key])));

/** What works on but wants a look here: [{ code, names }] */
const itemNotes = async (stageDir, now) => {
	const {
		proxy_host: proxies,
		npmpro_location: locations,
		npmpro_proxy_host_server: hostServers = [],
		npmpro_location_server: locationServers = [],
	} = await readData(stageDir, "proxy_hosts");
	const byHost = Map.groupBy(locations, (location) => String(location.proxy_host_id));
	const hosts = proxies.map((row) => ({ ...row, locations: byHost.get(String(row.id)) ?? [] }));
	const oddHosts = ownersOf(hostServers, "proxy_host_id");
	const oddLocations = ownersOf(locationServers, "location_id");
	const others = [];
	for (const typeId of ["redirection_hosts", "dead_hosts"]) {
		others.push(...(await readData(stageDir, typeId))[ITEMS[typeId][0]]);
	}
	const { certificate } = await readData(stageDir, "certificates");
	const { stream, npmpro_stream_server: streamServers = [] } = await readData(stageDir, "streams");
	const oddStreams = ownersOf(streamServers, "stream_id");
	const { access_list: lists, access_list_client: clients = [] } = await readData(stageDir, "access_lists");
	const oddLists = ownersOf(clients, "access_list_id");
	return [
		{
			code: "certificate-expired",
			names: certificate.filter((row) => Date.parse(row.expires_on) < now).map(ITEMS.certificates[1]),
		},
		{
			code: "custom-config",
			names: [
				...hosts
					.filter(
						(row) =>
							hasOwnConfig(row) ||
							oddHosts.has(String(row.id)) ||
							row.locations.some(
								(location) => hasOwnConfig(location) || oddLocations.has(String(location.id)),
							),
					)
					.map(hostName),
				...others.filter(hasOwnConfig).map(hostName),
				...stream.filter((row) => hasOwnConfig(row) || oddStreams.has(String(row.id))).map(streamName),
				...lists.filter((list) => oddLists.has(String(list.id))).map((list) => `access list ${list.name}`),
			],
		},
		{
			// the address of the provider came from the environment of the old container
			code: "auth-request",
			names: hosts
				.filter((host) =>
					AUTH_REQUEST_PROVIDERS.some(
						(provider) => usesProvider(host, provider) && !ownUpstream(host, provider),
					),
				)
				.map(hostName),
		},
	].filter(({ names }) => names.length > 0);
};

// every file below dir, by its path there
const listNames = async (dir) => {
	const found = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
	return found
		.filter((entry) => entry.isFile())
		.map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
		.sort((a, b) => (a < b ? -1 : 1));
};

/**
 * @param   {Object}  options
 * @param   {string}  options.stageDir
 * @param   {string}  options.project
 * @param   {Array}   options.dropped    from readDropped
 * @param   {Array}   options.notes      from buildStage
 * @param   {string[]} options.refusals  from serverRefusals
 * @param   {number}  options.skippedLinks
 * @param   {string}  options.adminEmail the signed-in administrator's address
 * @param   {number}  options.now        ms
 */
const buildPreview = async ({ stageDir, project, dropped, notes, refusals, skippedLinks, adminEmail, now }) => {
	const items = {};
	const counts = {};
	for (const [typeId, [table, name]] of Object.entries(ITEMS)) {
		const rows = (await readData(stageDir, typeId))[table];
		counts[typeId] = rows.length;
		items[typeId] = shown(rows.slice(0, MAX_NAMES).map(name));
	}
	const { user } = await readData(stageDir, "users");
	const isAdmin = (row) => (row.roles ?? []).includes("admin");
	// the administrators first: their old passwords work here, so a long list must not hide one
	const users = [...user.filter(isAdmin), ...user.filter((row) => !isAdmin(row))].slice(0, MAX_NAMES).map((row) => ({
		name: cut(row.name),
		email: cut(row.email),
		is_admin: isAdmin(row),
		is_disabled: Boolean(row.is_disabled),
		is_you: String(row.email).toLowerCase() === adminEmail.toLowerCase(),
	}));
	const customFiles = await listNames(path.join(stageDir, "files/custom_nginx"));
	return {
		project,
		counts: { ...counts, users: user.length, custom_nginx: customFiles.length },
		items: { ...items, custom_nginx: shown(customFiles) },
		users,
		notes: [...dropped, ...notes, ...(await itemNotes(stageDir, now))].map(({ code, names }) => ({
			code,
			count: names.length,
			names: shown(names),
		})),
		server_refusals: refusals,
		skipped_links: skippedLinks,
	};
};

export { buildPreview };
