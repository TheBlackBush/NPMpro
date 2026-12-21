/**
 * The load balancing rules of the proxy host, location and stream windows: the extra servers of an owner (its first
 * server stays in the forward fields), the method, the hash key and the first server's options. The same rules as
 * backend/lib/upstream-servers.js, with every error on the field the user fixes.
 */

export const MAX_EXTRA_SERVERS = 31;

export const HTTP_METHODS = [
	{ value: "round_robin", labelId: "upstream.method.round-robin" },
	{ value: "least_conn", labelId: "upstream.method.least-conn" },
	{ value: "ip_hash", labelId: "upstream.method.ip-hash" },
	{ value: "hash", labelId: "upstream.method.hash" },
	{ value: "random_two", labelId: "upstream.method.random-two" },
];

export const STREAM_METHODS = [
	{ value: "round_robin", labelId: "upstream.method.round-robin" },
	{ value: "least_conn", labelId: "upstream.method.least-conn" },
	{ value: "hash", labelId: "upstream.method.hash-client" },
	{ value: "random_two", labelId: "upstream.method.random-two" },
];

export const HASH_KEYS = [
	{ value: "$remote_addr", labelId: "upstream.hash-key.remote-addr" },
	{ value: "$request_uri", labelId: "upstream.hash-key.request-uri" },
	{ value: "$http_host", labelId: "upstream.hash-key.http-host" },
];

export const LB_FIELDS = [
	"npmproServers",
	"npmproLbMethod",
	"npmproLbHashKey",
	"npmproLbWeight",
	"npmproLbMaxFails",
	"npmproLbFailTimeout",
	"npmproLbBackup",
	"npmproLbDown",
];

const SCHEMES = ["http", "https", "grpc", "grpcs"];
const NO_BACKUP = ["ip_hash", "hash", "random_two"];
const NAME_HOST = /^[A-Za-z0-9._-]+$/u;
const IPV6_HOST = /^\[[0-9A-Fa-f:.]+\]$/u;
const UNIX_PATH = /^unix:\/[^\s;{}#'"\\$]*$/u;
const UNIX = /^\s*unix:/iu;
const PORT = /^\d+$/u;
const RANGES = {
	weight: { min: 1, max: 100 },
	maxFails: { min: 0, max: 100 },
	failTimeout: { min: 1, max: 3600 },
};
// the first server's options live on the owner under these names
const FIRST_OPTIONS = {
	weight: "npmproLbWeight",
	maxFails: "npmproLbMaxFails",
	failTimeout: "npmproLbFailTimeout",
	backup: "npmproLbBackup",
	down: "npmproLbDown",
};
const OPTION_DEFAULTS = { weight: 1, maxFails: 1, failTimeout: 10, backup: false, down: false };
// the form keeps the number options as text (what a text field writes), so typing the same value again changes nothing
const optionText = (value, fallback) => String(value ?? fallback);
// the form's field names of the first server per kind
const FORWARD = {
	http: { host: "forwardHost", port: "forwardPort" },
	stream: { host: "forwardingHost", port: "forwardingPort" },
};

const serverValues = (server = {}) => ({
	host: String(server.host ?? ""),
	port: server.port ? String(server.port) : "",
	weight: optionText(server.weight, OPTION_DEFAULTS.weight),
	maxFails: optionText(server.maxFails, OPTION_DEFAULTS.maxFails),
	failTimeout: optionText(server.failTimeout, OPTION_DEFAULTS.failTimeout),
	backup: Boolean(server.backup),
	down: Boolean(server.down),
});

/** a new extra server row: empty host and port, the default options (as text, as the fields write them) */
export const newServer = () => serverValues();

/** the first server's options at their defaults, as the form keeps them */
export const firstServerDefaults = () => ({
	npmproLbWeight: String(OPTION_DEFAULTS.weight),
	npmproLbMaxFails: String(OPTION_DEFAULTS.maxFails),
	npmproLbFailTimeout: String(OPTION_DEFAULTS.failTimeout),
	npmproLbBackup: false,
	npmproLbDown: false,
});

/** the form values of an owner (API data in camelCase): ports and options as text, defaults for missing fields */
export const lbDefaults = (data = {}) => ({
	npmproServers: Array.isArray(data.npmproServers) ? data.npmproServers.map(serverValues) : [],
	npmproLbMethod: data.npmproLbMethod ?? "round_robin",
	npmproLbHashKey: data.npmproLbHashKey ?? "",
	npmproLbWeight: optionText(data.npmproLbWeight, OPTION_DEFAULTS.weight),
	npmproLbMaxFails: optionText(data.npmproLbMaxFails, OPTION_DEFAULTS.maxFails),
	npmproLbFailTimeout: optionText(data.npmproLbFailTimeout, OPTION_DEFAULTS.failTimeout),
	npmproLbBackup: Boolean(data.npmproLbBackup),
	npmproLbDown: Boolean(data.npmproLbDown),
});

const hashKeyOf = (values, kind) => {
	if (values.npmproLbMethod !== "hash") return "";
	return kind === "stream" ? "$remote_addr" : (values.npmproLbHashKey ?? "");
};

/** the request fields: ports and options as numbers, the hash key empty unless the method is hash (HTTP) */
export const lbPayload = (values, kind = "http") => ({
	npmproServers: (values.npmproServers ?? []).map((server) => ({
		host: String(server.host ?? "").trim(),
		port: Number(server.port) || 0,
		weight: Number(server.weight),
		maxFails: Number(server.maxFails),
		failTimeout: Number(server.failTimeout),
		backup: Boolean(server.backup),
		down: Boolean(server.down),
	})),
	npmproLbMethod: values.npmproLbMethod ?? "round_robin",
	npmproLbHashKey: hashKeyOf(values, kind),
	npmproLbWeight: Number(values.npmproLbWeight),
	npmproLbMaxFails: Number(values.npmproLbMaxFails),
	npmproLbFailTimeout: Number(values.npmproLbFailTimeout),
	npmproLbBackup: Boolean(values.npmproLbBackup),
	npmproLbDown: Boolean(values.npmproLbDown),
});

/**
 * null, "scheme", "custom" (cu_), "variable" ($ in the host) or "server-port" (stream on $server_port), as the backend;
 * the port is compared trimmed, as the request validator trims it
 */
export const serversBlocked = ({ scheme, host, port }, kind = "http") => {
	if (kind === "http" && !SCHEMES.includes(scheme ?? "http")) return "scheme";
	if (kind === "stream" && String(port ?? "").trim() === "$server_port") return "server-port";
	const text = String(host ?? "");
	if (text.startsWith("cu_")) return "custom";
	if (text.includes("$")) return "variable";
	return null;
};

export const BLOCKED_MESSAGE = {
	scheme: "error.upstream.not-for-scheme",
	custom: "error.upstream.custom-upstream",
	variable: "error.upstream.variable-host",
	"server-port": "error.upstream.server-port-variable",
};

/** the small labels of a server row: [{ id, values }] for weight, max fails, fail timeout, backup, down that differ */
export const serverBadges = (server) => {
	const badges = [];
	if (Number(server.weight) !== 1)
		badges.push({ id: "upstream.badge.weight", values: { weight: Number(server.weight) } });
	if (Number(server.maxFails) !== 1) {
		badges.push({ id: "upstream.badge.max-fails", values: { count: Number(server.maxFails) } });
	}
	if (Number(server.failTimeout) !== 10) {
		badges.push({ id: "upstream.badge.fail-timeout", values: { seconds: Number(server.failTimeout) } });
	}
	if (server.backup) badges.push({ id: "upstream.badge.backup", values: {} });
	if (server.down) badges.push({ id: "upstream.badge.down", values: {} });
	return badges;
};

const hostBad = (host) => {
	if (host.startsWith("cu_")) return true;
	if (UNIX.test(host)) return !UNIX_PATH.test(host);
	if (NAME_HOST.test(host)) return false;
	if (!IPV6_HOST.test(host)) return true;
	try {
		return new URL(`http://${host}`).hostname === "";
	} catch {
		return true;
	}
};

// an extra server's port as typed: "" or "0" is none (the backend stores 0 for none)
const portText = (port) => {
	const text = String(port ?? "").trim();
	return text === "0" ? "" : text;
};

const portBad = (port) => {
	const text = portText(port);
	return text !== "" && !(PORT.test(text) && Number(text) >= 1 && Number(text) <= 65535);
};

const optionBad = (value, { min, max }) => {
	const text = String(value ?? "").trim();
	return !(text !== "" && Number.isInteger(Number(text)) && Number(text) >= min && Number(text) <= max);
};

// the host nginx connects to: a first host "app.lan/api" is app.lan; a socket or an absolute path stays
const hostPart = (host) => (host.startsWith("/") || host.startsWith("unix") ? host : host.split("/")[0]);

// whether the owner renders an upstream group: extra servers, a method or a first-server option that is not the default
const takesGroup = (values, extras, method) =>
	extras.length > 0 || method !== "round_robin" || Object.keys(firstServerReset(values)).length > 0;

/**
 * The errors of the balancing fields, or undefined: { npmproServers: [row errors, undefined for a clean row],
 * forwardingPort (a stream group without a first port), npmproLbMethod, npmproLbHashKey, npmproLbWeight,
 * npmproLbMaxFails, npmproLbFailTimeout }, as the backend's assertServerRules but every broken field and on the
 * field the user fixes.
 *
 * @param   {Object} rules   createValidations(intl)
 * @param   {Object} values  the window values: the forward fields (forwardScheme, forwardHost, forwardPort; a stream
 *                           forwardingHost, forwardingPort) and the balancing fields
 * @param   {string} [kind]  "http" or "stream"
 * @returns {Object|undefined}
 */
export function serverErrors(rules, values, kind = "http") {
	const errors = {};
	const extras = values.npmproServers ?? [];
	const names = FORWARD[kind];
	const firstHost = String(values[names.host] ?? "").trim();
	const firstPort = values[names.port];
	const method = values.npmproLbMethod ?? "round_robin";
	const rows = extras.map(() => ({}));
	const blocked = serversBlocked({ scheme: values.forwardScheme, host: firstHost, port: firstPort }, kind);
	if (blocked) {
		const message = rules.message(BLOCKED_MESSAGE[blocked]);
		if (extras.length > 0) rows[0].host = message;
		if (method !== "round_robin") errors.npmproLbMethod = message;
		for (const [option, field] of Object.entries(FIRST_OPTIONS)) {
			if (
				Boolean(values[field]) !== Boolean(OPTION_DEFAULTS[option]) ||
				Number(values[field]) !== Number(OPTION_DEFAULTS[option])
			) {
				errors[field] = message;
			}
		}
	} else {
		extras.forEach((server, index) => {
			const host = String(server.host ?? "").trim();
			if (host === "") rows[index].host = rules.message("error.required");
			else if (hostBad(host) || index >= MAX_EXTRA_SERVERS) {
				rows[index].host = rules.message(
					index >= MAX_EXTRA_SERVERS ? "error.upstream.too-many" : "error.upstream.server-host",
				);
			}
			if (portBad(server.port)) rows[index].port = rules.message("error.number-range", { min: 1, max: 65535 });
			else if (UNIX.test(host) && portText(server.port) !== "") {
				rows[index].port = rules.message("error.upstream.server-host");
			} else if (kind === "stream" && !UNIX.test(host) && portText(server.port) === "") {
				// nginx's stream module has no default port
				rows[index].port = rules.message("error.upstream.stream-port");
			}
			for (const option of Object.keys(RANGES)) {
				if (optionBad(server[option], RANGES[option]))
					rows[index][option] = rules.message("error.number-range", RANGES[option]);
			}
		});
		if (
			kind === "stream" &&
			!UNIX.test(firstHost) &&
			portText(firstPort) === "" &&
			takesGroup(values, extras, method)
		) {
			errors.forwardingPort = rules.message("error.upstream.stream-port");
		}
		for (const option of Object.keys(RANGES)) {
			if (optionBad(values[FIRST_OPTIONS[option]], RANGES[option])) {
				errors[FIRST_OPTIONS[option]] = rules.message("error.number-range", RANGES[option]);
			}
		}
		const methods = kind === "stream" ? STREAM_METHODS : HTTP_METHODS;
		const all = [
			{ backup: Boolean(values.npmproLbBackup), down: Boolean(values.npmproLbDown) },
			...extras.map((server) => ({ backup: Boolean(server.backup), down: Boolean(server.down) })),
		];
		if (!methods.some((entry) => entry.value === method))
			errors.npmproLbMethod = rules.message("error.upstream.method");
		else if (NO_BACKUP.includes(method) && all.some((server) => server.backup)) {
			errors.npmproLbMethod = rules.message("error.upstream.backup-method");
		} else if (all.every((server) => server.backup || server.down)) {
			// with extra servers the method's message; with the first server alone on the switch that turned it off
			const field =
				extras.length > 0 ? "npmproLbMethod" : values.npmproLbDown ? "npmproLbDown" : "npmproLbBackup";
			errors[field] = rules.message("error.upstream.no-active-server");
		}
		if (kind === "http" && method === "hash" && !HASH_KEYS.some((key) => key.value === values.npmproLbHashKey)) {
			errors.npmproLbHashKey = rules.message("error.upstream.hash-key-required");
		}
		const seen = new Set([`${hostPart(firstHost).toLowerCase()}:${Number(firstPort) || 0}`]);
		extras.forEach((server, index) => {
			const host = String(server.host ?? "").trim();
			if (host === "" || rows[index].host) return;
			const name = hostPart(host);
			const port = Number(server.port) || 0;
			const id = `${name.toLowerCase()}:${port}`;
			if (seen.has(id)) {
				rows[index].host = rules.message("error.upstream.duplicate-server", {
					server: port ? `${name}:${port}` : name,
				});
			}
			seen.add(id);
		});
	}
	if (rows.some((row) => Object.keys(row).length > 0)) {
		errors.npmproServers = rows.map((row) => (Object.keys(row).length > 0 ? row : undefined));
	}
	return Object.keys(errors).length > 0 ? errors : undefined;
}

const hostsOf = (owner) =>
	Array.isArray(owner?.npmproServers) ? owner.npmproServers.map((server) => server.host) : [];

/** every server host of a row and its locations, for the list search */
export const serversSearchText = (row) =>
	[...hostsOf(row), ...(Array.isArray(row?.locations) ? row.locations.flatMap(hostsOf) : [])].join(" ");

/** a clone by a non-admin drops the servers whose host holds $ or starts with unix: (the backend would refuse them) */
export const clonedServers = (servers, { dropAdminOnly }) =>
	(servers ?? []).filter(
		(server) => !dropAdminOnly || !(UNIX.test(String(server.host)) || String(server.host).includes("$")),
	);

/** what removing the last extra server resets: the method and the hash key (a method balances nothing on one server) */
export const lbResetWithoutServers = (values) => {
	const reset = {};
	if ((values.npmproLbMethod ?? "round_robin") !== "round_robin") reset.npmproLbMethod = "round_robin";
	if ((values.npmproLbHashKey ?? "") !== "") reset.npmproLbHashKey = "";
	return reset;
};

/** the first server's options that differ from the defaults, set back to them */
export const firstServerReset = (values) => {
	const defaults = firstServerDefaults();
	const reset = {};
	for (const [option, field] of Object.entries(FIRST_OPTIONS)) {
		const current =
			typeof OPTION_DEFAULTS[option] === "boolean"
				? Boolean(values[field])
				: Number(values[field] ?? OPTION_DEFAULTS[option]);
		if (current !== OPTION_DEFAULTS[option]) reset[field] = defaults[field];
	}
	return reset;
};

// what an owner that cannot take servers loses: the extra servers, the method and the first server's options
const lbResetAll = (values) => ({
	...((values.npmproServers ?? []).length > 0 ? { npmproServers: [] } : {}),
	...lbResetWithoutServers(values),
	...firstServerReset(values),
});

/**
 * what a scheme change resets: the extra servers, the method and the first server's options, when the new scheme
 * cannot take servers
 */
export const lbResetByScheme = (values, scheme) =>
	serversBlocked({ scheme, host: "", port: "" }, "http") ? lbResetAll(values) : {};

/** what a stream's forward port change resets: the same as a scheme change, when the port is $server_port */
export const lbResetByPort = (values, port) => (serversBlocked({ host: "", port }, "stream") ? lbResetAll(values) : {});
