import { isIP } from "node:net";
import errs from "./error.js";

const MAX_SERVERS = 32; // the first server and up to 31 extra
const HTTP_METHODS = ["round_robin", "least_conn", "ip_hash", "hash", "random_two"];
const STREAM_METHODS = ["round_robin", "least_conn", "hash", "random_two"];
const HASH_KEYS = ["$remote_addr", "$request_uri", "$http_host"];
const NO_BACKUP = new Set(["ip_hash", "hash", "random_two"]);
const LB_DEFAULTS = Object.freeze({
	npmpro_lb_method: "round_robin",
	npmpro_lb_hash_key: "",
	npmpro_lb_weight: 1,
	npmpro_lb_max_fails: 1,
	npmpro_lb_fail_timeout: 10,
	npmpro_lb_backup: false,
	npmpro_lb_down: false,
});
const KINDS = {
	http: { host: "forward_host", port: "forward_port", methods: HTTP_METHODS },
	stream: { host: "forwarding_host", port: "forwarding_port", methods: STREAM_METHODS },
};
const SCHEMES = ["http", "https", "grpc", "grpcs"];

const BRACKETED_RE = /^\[(?<inner>.*)\]$/u;
const UNIX_RE = /^\s*unix:/iu;
const NAME_HOST_RE = /^[A-Za-z0-9._-]+$/u;
const IPV6_HOST_RE = /^\[[0-9A-Fa-f:.]+\]$/u;
const UNIX_PATH_RE = /^unix:\/[^\s;{}#'"\\$]*$/u;

const BLOCKED = {
	scheme: ["Extra servers need the http, https, grpc or grpcs scheme.", "error.upstream.not-for-scheme"],
	custom: ["A custom upstream (cu_) takes no extra servers.", "error.upstream.custom-upstream"],
	variable: [
		"A forward host with a variable ($) takes no extra servers or balancing options.",
		"error.upstream.variable-host",
	],
	"server-port": [
		"A stream that forwards to $server_port takes no extra servers.",
		"error.upstream.server-port-variable",
	],
};

const invalid = (message, key, values) => new errs.ValidationError(message, key, values ? { values } : undefined);

const isUnix = (host) => UNIX_RE.test(host);

/** An extra server as it is stored and returned: the seven fields, defaults filled */
const normalizeServer = (server) => ({
	host: String(server?.host ?? ""),
	port: Number(server?.port) || 0,
	weight: Number(server?.weight ?? 1),
	max_fails: Number(server?.max_fails ?? 1),
	fail_timeout: Number(server?.fail_timeout ?? 10),
	backup: Boolean(server?.backup),
	down: Boolean(server?.down),
});
const normalizeServers = (servers) => (Array.isArray(servers) ? servers.map(normalizeServer) : []);

/** The first server of an owner in the same shape (the stream port stays text: "", digits or $server_port) */
const firstServer = (owner, kind) => ({
	host: String(owner[KINDS[kind].host] ?? ""),
	port: owner[KINDS[kind].port],
	weight: Number(owner.npmpro_lb_weight ?? 1),
	max_fails: Number(owner.npmpro_lb_max_fails ?? 1),
	fail_timeout: Number(owner.npmpro_lb_fail_timeout ?? 10),
	backup: Boolean(owner.npmpro_lb_backup),
	down: Boolean(owner.npmpro_lb_down),
});

/** Why an owner cannot take extra servers, or null: "scheme", "custom" (cu_), "variable" ($ in the host) or "server-port" ($server_port) */
const serversBlocked = (owner, kind) => {
	if (kind === "http" && !SCHEMES.includes(owner.forward_scheme ?? "http")) return "scheme";
	if (kind === "stream" && owner.forwarding_port === "$server_port") return "server-port";
	const host = String(owner[KINDS[kind].host] ?? "");
	if (host.startsWith("cu_")) return "custom";
	if (host.includes("$")) return "variable";
	return null;
};

/** Fills the LB fields an owner lacks with LB_DEFAULTS, normalizes npmpro_servers and the hash key (in place) */
const cleanLbFields = (owner, kind) => {
	for (const key of Object.keys(LB_DEFAULTS)) owner[key] ??= LB_DEFAULTS[key];
	owner.npmpro_servers = normalizeServers(owner.npmpro_servers);
	if (kind === "stream") {
		owner.npmpro_lb_hash_key = owner.npmpro_lb_method === "hash" ? "$remote_addr" : "";
	} else if (owner.npmpro_lb_method !== "hash") {
		owner.npmpro_lb_hash_key = "";
	}
	for (const key of ["npmpro_lb_weight", "npmpro_lb_max_fails", "npmpro_lb_fail_timeout"]) {
		owner[key] = Number(owner[key]);
	}
	owner.npmpro_lb_backup = Boolean(owner.npmpro_lb_backup);
	owner.npmpro_lb_down = Boolean(owner.npmpro_lb_down);
};

const inRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

const badOptions = (server) =>
	!(inRange(server.weight, 1, 100) && inRange(server.max_fails, 0, 100) && inRange(server.fail_timeout, 1, 3600));

const isPlain = (server) =>
	server.weight === 1 && server.max_fails === 1 && server.fail_timeout === 10 && !server.backup && !server.down;

// an extra server: a name, an IPv4 address, a bracketed IPv6 address, or unix:/path
const badHost = (host) => {
	if (host.startsWith("cu_")) return true;
	if (isUnix(host)) return !UNIX_PATH_RE.test(host);
	return !(NAME_HOST_RE.test(host) || (IPV6_HOST_RE.test(host) && isIP(host.slice(1, -1)) === 6));
};

// the host nginx connects to: "app.lan/api" (a first host with a path) is app.lan; a socket or an absolute path stays
const hostPart = (host) => (host.startsWith("/") || host.startsWith("unix") ? host : host.split("/")[0]);

const badExtra = (server) =>
	badHost(server.host) || !inRange(server.port, 0, 65535) || (isUnix(server.host) && server.port !== 0);

// nginx's stream module has no default port: a stream server that is not a socket needs one
const portless = (server) => !isUnix(server.host) && (Number(server.port) || 0) === 0;

// whether the owner renders an upstream group (more than today's single server line)
const takesGroup = (extras, method, first) => extras.length > 0 || method !== "round_robin" || !isPlain(first);

/** Throws a ValidationError for the first broken rule (order below) */
const assertServerRules = (owner, kind) => {
	const extras = normalizeServers(owner.npmpro_servers);
	const first = firstServer(owner, kind);
	const method = owner.npmpro_lb_method ?? LB_DEFAULTS.npmpro_lb_method;
	const blocked = serversBlocked(owner, kind);
	// an owner that cannot take a group keeps round robin and the default options of its one server
	if (blocked && takesGroup(extras, method, first)) {
		throw invalid(...BLOCKED[blocked]);
	}
	if (extras.length > MAX_SERVERS - 1) {
		throw invalid("At most 32 servers: the first and 31 more.", "error.upstream.too-many");
	}
	if (extras.some(badExtra)) {
		throw invalid(
			"A server is a host name or an IP address with an optional port, without a path or a custom upstream name.",
			"error.upstream.server-host",
		);
	}
	if (kind === "stream" && (extras.some(portless) || (takesGroup(extras, method, first) && portless(first)))) {
		throw invalid("A stream server needs a port from 1 to 65535.", "error.upstream.stream-port");
	}
	const all = [first, ...extras];
	if (all.some(badOptions)) {
		throw invalid(
			"A server option is out of range: weight 1 to 100, max fails 0 to 100, fail timeout 1 to 3600 seconds.",
			"error.upstream.server-option",
		);
	}
	if (!KINDS[kind].methods.includes(method)) {
		throw invalid("Choose one of the balancing methods.", "error.upstream.method");
	}
	if (kind === "http" && method === "hash" && !HASH_KEYS.includes(owner.npmpro_lb_hash_key)) {
		throw invalid("Choose the hash key.", "error.upstream.hash-key-required");
	}
	if (NO_BACKUP.has(method) && all.some((server) => server.backup)) {
		throw invalid("Backup servers cannot be used with IP hash, hash or random.", "error.upstream.backup-method");
	}
	if (all.every((server) => server.backup || server.down)) {
		throw invalid("At least one server must be neither backup nor down.", "error.upstream.no-active-server");
	}
	const seen = new Set();
	for (const server of all) {
		const port = Number(server.port) || 0;
		const name = hostPart(server.host);
		const id = `${name.toLowerCase()}:${port}`;
		if (seen.has(id)) {
			throw invalid("Two servers have the same host and port: {server}.", "error.upstream.duplicate-server", {
				server: port ? `${name}:${port}` : name,
			});
		}
		seen.add(id);
	}
};

const unbracketed = (host) => host.replace(BRACKETED_RE, "$<inner>");
const isLiteral = (host) => isIP(unbracketed(host)) !== 0;
const address = (server) => {
	const port = String(server.port ?? "");
	return port !== "" && port !== "0" ? `${server.host}:${port}` : server.host;
};
const params = (server) =>
	[
		server.weight !== 1 ? `weight=${server.weight}` : "",
		server.max_fails !== 1 ? `max_fails=${server.max_fails}` : "",
		server.fail_timeout !== 10 ? `fail_timeout=${server.fail_timeout}s` : "",
		server.backup ? "backup" : "",
		server.down ? "down" : "",
		isUnix(server.host) ? "" : "resolve",
	].filter(Boolean);
const methodLine = (owner, kind) =>
	({
		least_conn: "least_conn;",
		ip_hash: "ip_hash;",
		hash: `hash ${kind === "stream" ? "$remote_addr" : owner.npmpro_lb_hash_key} consistent;`,
		random_two: "random two least_conn;",
	})[owner.npmpro_lb_method] ?? "";

/** null when the owner renders today's single-server block (also an owner that cannot take a group), else { zone, method, servers } */
const upstreamBlock = (owner, kind) => {
	if (serversBlocked(owner, kind)) return null;
	const extras = normalizeServers(owner.npmpro_servers);
	const first = firstServer(owner, kind);
	const method = owner.npmpro_lb_method ?? "round_robin";
	if (!takesGroup(extras, method, first)) return null;
	const all = [first, ...extras];
	const hostnames = all.filter((server) => !isUnix(server.host) && !isLiteral(server.host)).length;
	return {
		zone: `${128 + 64 * Math.max(0, hostnames - 1)}k`,
		method: methodLine(owner, kind),
		servers: all.map((server) => [address(server), ...params(server)].join(" ")),
	};
};

export {
	assertServerRules,
	cleanLbFields,
	firstServer,
	HASH_KEYS,
	HTTP_METHODS,
	LB_DEFAULTS,
	MAX_SERVERS,
	normalizeServer,
	normalizeServers,
	STREAM_METHODS,
	serversBlocked,
	upstreamBlock,
};
