import { servesAcmeChallengeOnly } from "./acme-challenge.js";
import errs from "./error.js";
import { canonicalIpList, isIpOrCidr } from "./ip-entry.js";
import { isLocationOff } from "./location-state.js";

const UNITS = ["s", "m"];
const EXCESS = ["nodelay", "delay", "delay_all"];
const STATUSES = [429, 503];
const LOCATION_MODES = ["host", "own", "off"];
const MAX_EXCLUDE = 100;
const MAX_ENTRY_LENGTH = 43; // a full IPv6 address and /128
const RATE_MAX = 10000;
const BURST_MAX = 10000;
const STREAM_CONNECTIONS_MAX = 100000;
const ZONE_SIZE = "1m";
const DIGITS = /^\d+$/u;

const RATE_LIMIT_TYPES = Object.freeze({ proxy_host: "proxy", redirection_host: "redirection", dead_host: "dead" });

const RATE_DEFAULTS = {
	npmpro_rate_limit_rate: 10,
	npmpro_rate_limit_unit: "s",
	npmpro_rate_limit_burst: 20,
	npmpro_rate_limit_excess: "nodelay",
	npmpro_rate_limit_delay: 0,
};
const RATE_LIMIT_DEFAULTS = Object.freeze({
	npmpro_rate_limit_enabled: false,
	...RATE_DEFAULTS,
	npmpro_rate_limit_status: 429,
	npmpro_rate_limit_dry_run: false,
	npmpro_rate_limit_exclude: Object.freeze([]),
	npmpro_rate_limit_private: false,
});
const STREAM_RATE_LIMIT_DEFAULTS = Object.freeze({
	npmpro_rate_limit_enabled: false,
	npmpro_rate_limit_connections: 10,
	npmpro_rate_limit_dry_run: false,
});
const LOCATION_RATE_LIMIT_DEFAULTS = Object.freeze({ npmpro_rate_limit_mode: "host", ...RATE_DEFAULTS });

// a stored row may hold integers as digit strings (some drivers) and the list as JSON text (backups)
const intOf = (value) => (typeof value === "string" && DIGITS.test(value) ? Number(value) : value);
const listOf = (value) => {
	if (value === null || value === undefined) return [];
	if (typeof value !== "string") return value;
	try {
		return JSON.parse(value);
	} catch {
		return value;
	}
};
// a stored flag is on only as true or 1: a text such as "0" or "false" must never read as on
const flagOn = (value) => value === true || value === 1;
const maxDelay = (burst) => (Number.isInteger(burst) ? Math.max(burst - 1, 0) : 0);
const isInt = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

// the values of one place: a host, or a location with its own limit
const rateOf = (owner, defaults) => {
	const pick = (key) => owner[key] ?? defaults[key];
	return {
		rate: intOf(pick("npmpro_rate_limit_rate")),
		unit: pick("npmpro_rate_limit_unit"),
		burst: intOf(pick("npmpro_rate_limit_burst")),
		excess: pick("npmpro_rate_limit_excess"),
		delay: intOf(pick("npmpro_rate_limit_delay")),
	};
};
const hostLimit = (host) => {
	const pick = (key) => host[key] ?? RATE_LIMIT_DEFAULTS[key];
	return {
		enabled: flagOn(pick("npmpro_rate_limit_enabled")),
		...rateOf(host, RATE_LIMIT_DEFAULTS),
		status: intOf(pick("npmpro_rate_limit_status")),
		dryRun: flagOn(pick("npmpro_rate_limit_dry_run")),
		exclude: listOf(host.npmpro_rate_limit_exclude),
		limitPrivate: flagOn(pick("npmpro_rate_limit_private")),
	};
};
const locationLimit = (location) => ({
	mode: location.npmpro_rate_limit_mode ?? LOCATION_RATE_LIMIT_DEFAULTS.npmpro_rate_limit_mode,
	...rateOf(location, LOCATION_RATE_LIMIT_DEFAULTS),
});
const delayOk = (values) => values.excess !== "delay" || isInt(values.delay, 1, values.burst - 1);
const isEntry = (entry) => typeof entry === "string" && entry.length <= MAX_ENTRY_LENGTH && isIpOrCidr(entry);

// stored and rendered in canonical form: host bits masked, repeats of a network dropped, so nginx prints no warning
const normalizeExclude = canonicalIpList;

/**
 * The first rate limit value a save or an import must refuse: the exclusions always (D24); among the other values
 * only those in use (spec rule 2): nothing more while the host limit is off; the delay only with "delay"; a location
 * only with its own limit
 */
const rateLimitProblem = (host) => {
	const limit = hostLimit(host);
	// the exclusions are checked whatever the limit state (D24)
	const exclude = limit.exclude;
	if (!Array.isArray(exclude) || exclude.length > MAX_EXCLUDE) {
		return {
			field: "npmpro_rate_limit_exclude",
			key: "error.rate-limit.exclude-list",
			message: "The exclusions must be a list of at most {max} IP addresses or CIDR ranges.",
			values: { max: MAX_EXCLUDE },
		};
	}
	const badIndex = exclude.findIndex((entry) => !isEntry(entry));
	if (badIndex !== -1) {
		return {
			field: "npmpro_rate_limit_exclude",
			key: "error.rate-limit.exclude",
			message: '"{entry}" is not an IPv4/IPv6 address or CIDR range.',
			values: { entry: String(exclude[badIndex]) },
		};
	}
	if (!limit.enabled) return null;
	if (!delayOk(limit)) {
		return {
			field: "npmpro_rate_limit_delay",
			key: "error.rate-limit.delay",
			message: "With Delay after, the delay must be from 1 to the burst minus 1 ({max}).",
			values: { max: maxDelay(limit.burst) },
		};
	}
	for (const [index, location] of (host.locations ?? []).entries()) {
		if (isLocationOff(location)) continue;
		const own = locationLimit(location);
		if (own.mode === "own" && !delayOk(own)) {
			return {
				field: `locations[${index}].npmpro_rate_limit_delay`,
				key: "error.rate-limit.location-delay",
				message: "Location {path}: with Delay after, the delay must be from 1 to the burst minus 1 ({max}).",
				values: { path: String(location.path ?? ""), max: maxDelay(own.burst) },
			};
		}
	}
	return null;
};

const cleanRateLimit = (host) => {
	if (Array.isArray(host.npmpro_rate_limit_exclude)) {
		host.npmpro_rate_limit_exclude = normalizeExclude(host.npmpro_rate_limit_exclude);
	}
	const problem = rateLimitProblem(host);
	if (problem) {
		const text = problem.message.replaceAll(/\{(?<name>\w+)\}/gu, (_m, name) => String(problem.values[name]));
		throw new errs.ValidationError(text, problem.key, { values: problem.values });
	}
	return host;
};

// the render repeats every rule: a value that reached the row another way never reaches nginx
const checkRate = (values, zone) => {
	if (!isInt(values.rate, 1, RATE_MAX)) throw new Error(`Rate limit ${zone}: the rate is not 1 to ${RATE_MAX}`);
	if (!UNITS.includes(values.unit)) throw new Error(`Rate limit ${zone}: unknown unit`);
	if (!isInt(values.burst, 0, BURST_MAX)) throw new Error(`Rate limit ${zone}: the burst is not 0 to ${BURST_MAX}`);
	if (!EXCESS.includes(values.excess)) throw new Error(`Rate limit ${zone}: unknown excess mode`);
	if (!delayOk(values)) throw new Error(`Rate limit ${zone}: the delay is not 1 to the burst minus 1`);
};

const renderRateLimit = (hostType, host) => {
	const type = RATE_LIMIT_TYPES[hostType];
	if (!type) throw new Error(`No rate limit for host type ${hostType}`);
	const locations = (host.locations ?? []).map(() => null);
	const limit = hostLimit(host);
	if (!limit.enabled) return { zones: "", place: null, locations };
	if (!Number.isInteger(host.id) || host.id < 1) throw new Error(`The host id is not a positive integer: ${host.id}`);
	const name = `npmpro_rl_${type}_${host.id}`;
	checkRate(limit, name);
	if (!STATUSES.includes(limit.status)) throw new Error(`Rate limit ${name}: the status is not 429 or 503`);
	const exclude = normalizeExclude(limit.exclude);
	if (!Array.isArray(exclude) || exclude.length > MAX_EXCLUDE || !exclude.every(isEntry)) {
		throw new Error(`Rate limit ${name}: an exclusion is not an IP address or CIDR range`);
	}
	const place = (zone, values) => ({
		zone,
		burst: values.burst,
		excess: values.excess,
		delay: values.excess === "delay" ? values.delay : 0,
		status: limit.status,
		dry_run: limit.dryRun,
	});
	const zoneLines = [`limit_req_zone $${name} zone=${name}:${ZONE_SIZE} rate=${limit.rate}r/${limit.unit};`];
	for (const [index, location] of (host.locations ?? []).entries()) {
		if (isLocationOff(location)) continue;
		const own = locationLimit(location);
		if (!LOCATION_MODES.includes(own.mode)) throw new Error(`Rate limit ${name}: unknown location mode`);
		if (own.mode === "own") {
			const zone = `${name}_loc_${index}`;
			checkRate(own, zone);
			zoneLines.push(`limit_req_zone $${name} zone=${zone}:${ZONE_SIZE} rate=${own.rate}r/${own.unit};`);
			locations[index] = place(zone, own);
		} else if (own.mode === "host" && !servesAcmeChallengeOnly(location)) {
			locations[index] = place(name, limit);
		}
	}
	const zones = [
		"# rate limit (Advanced tab)",
		`geo $${name}_skip {`,
		"  default 0;",
		...exclude.map((entry) => `  ${entry} 1;`),
		"}",
		`map "$${name}_skip:$npmpro_geo_private" $${name} {`,
		"  default $binary_remote_addr;",
		'  "~^1:" "";',
		...(limit.limitPrivate ? [] : ['  "0:1" "";']),
		"}",
		...zoneLines,
	];
	return { zones: `${zones.join("\n")}\n`, place: place(name, limit), locations };
};

const renderStreamRateLimit = (stream) => {
	if (!flagOn(stream.npmpro_rate_limit_enabled)) return { zones: "", place: null };
	if (!Number.isInteger(stream.id) || stream.id < 1) {
		throw new Error(`The stream id is not a positive integer: ${stream.id}`);
	}
	const zone = `npmpro_rl_stream_${stream.id}`;
	const connections = intOf(
		stream.npmpro_rate_limit_connections ?? STREAM_RATE_LIMIT_DEFAULTS.npmpro_rate_limit_connections,
	);
	if (!isInt(connections, 1, STREAM_CONNECTIONS_MAX)) {
		throw new Error(`Rate limit ${zone}: connections not 1 to ${STREAM_CONNECTIONS_MAX}`);
	}
	return {
		// $protocol in the key: TCP connections and UDP sessions of one client count apart in one zone
		zones: `# connection limit (Advanced tab)\nlimit_conn_zone $protocol$binary_remote_addr zone=${zone}:${ZONE_SIZE};\n`,
		place: { zone, connections, dry_run: flagOn(stream.npmpro_rate_limit_dry_run) },
	};
};

const rateLimitSummary = (host) => {
	if (host.npmpro_rate_limit_connections !== undefined) {
		if (!flagOn(host.npmpro_rate_limit_enabled)) return null;
		const dryRun = flagOn(host.npmpro_rate_limit_dry_run) ? " (dry run)" : "";
		return `${intOf(host.npmpro_rate_limit_connections)} connections${dryRun}`;
	}
	const limit = hostLimit(host);
	if (!limit.enabled) return null;
	return `${limit.rate}r/${limit.unit} burst ${limit.burst}${limit.dryRun ? " (dry run)" : ""}`;
};

export {
	cleanRateLimit,
	LOCATION_RATE_LIMIT_DEFAULTS,
	normalizeExclude,
	RATE_LIMIT_DEFAULTS,
	RATE_LIMIT_TYPES,
	rateLimitProblem,
	rateLimitSummary,
	renderRateLimit,
	renderStreamRateLimit,
	STREAM_RATE_LIMIT_DEFAULTS,
};
