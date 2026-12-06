import { canonicalIpList, isIpOrCidr } from "./IpEntry.js";

// the same rules as the backend (lib/rate-limit.js)
const RATE_MAX = 10000;
const BURST_MAX = 10000;
const CONNECTIONS_MAX = 100000;
const CONNECTIONS_DEFAULT = 10;
const MAX_EXCLUDE = 100;
const MAX_ENTRY_LENGTH = 43;
const DIGITS = /^\d+$/u;
const LINE_BREAK = /\r?\n/u;

export const RATE_LIMIT_FIELDS = [
	"npmproRateLimitEnabled",
	"npmproRateLimitRate",
	"npmproRateLimitUnit",
	"npmproRateLimitBurst",
	"npmproRateLimitExcess",
	"npmproRateLimitDelay",
	"npmproRateLimitStatus",
	"npmproRateLimitDryRun",
	"npmproRateLimitExclude",
	"npmproRateLimitPrivate",
];

export const STREAM_RATE_LIMIT_FIELDS = [
	"npmproRateLimitEnabled",
	"npmproRateLimitConnections",
	"npmproRateLimitDryRun",
];

export const PRESETS = [
	{
		id: "relaxed",
		labelId: "rate-limit.preset.relaxed",
		values: { rate: 50, unit: "s", burst: 200, excess: "nodelay", delay: 0 },
	},
	{
		id: "normal",
		labelId: "rate-limit.preset.normal",
		values: { rate: 10, unit: "s", burst: 20, excess: "nodelay", delay: 0 },
	},
	{
		id: "strict",
		labelId: "rate-limit.preset.strict",
		values: { rate: 2, unit: "s", burst: 10, excess: "nodelay", delay: 0 },
	},
	{
		id: "api",
		labelId: "rate-limit.preset.api",
		values: { rate: 5, unit: "s", burst: 10, excess: "delay", delay: 5 },
	},
];

export const UNITS = [
	{ value: "s", labelId: "rate-limit.unit.second" },
	{ value: "m", labelId: "rate-limit.unit.minute" },
];

export const EXCESS_MODES = [
	{ value: "nodelay", labelId: "rate-limit.excess.nodelay" },
	{ value: "delay", labelId: "rate-limit.excess.delay" },
	{ value: "delay_all", labelId: "rate-limit.excess.delay-all" },
];

export const STATUSES = [
	{ value: 429, labelId: "rate-limit.status.429" },
	{ value: 503, labelId: "rate-limit.status.503" },
];

export const LOCATION_MODES = [
	{ value: "host", labelId: "rate-limit.location.mode.host" },
	{ value: "own", labelId: "rate-limit.location.mode.own" },
	{ value: "off", labelId: "rate-limit.location.mode.off" },
];

const RATE_KEYS = ["Rate", "Unit", "Burst", "Excess", "Delay"].map((name) => `npmproRateLimit${name}`);

const rateDefaults = (data) => ({
	npmproRateLimitRate: String(data.npmproRateLimitRate ?? 10),
	npmproRateLimitUnit: data.npmproRateLimitUnit ?? "s",
	npmproRateLimitBurst: String(data.npmproRateLimitBurst ?? 20),
	npmproRateLimitExcess: data.npmproRateLimitExcess ?? "nodelay",
	npmproRateLimitDelay: String(data.npmproRateLimitDelay ?? 0),
});

const ratePayload = (values) => ({
	npmproRateLimitRate: Number(values.npmproRateLimitRate),
	npmproRateLimitUnit: values.npmproRateLimitUnit,
	npmproRateLimitBurst: Number(values.npmproRateLimitBurst),
	npmproRateLimitExcess: values.npmproRateLimitExcess,
	npmproRateLimitDelay: Number(values.npmproRateLimitDelay),
});

const excludeLines = (text) =>
	String(text ?? "")
		.split(LINE_BREAK)
		.map((line) => line.trim())
		.filter((line) => line !== "");

/**
 * The form values of a host (a new host: the defaults); numbers as text, the exclusions one per line
 *
 * @param   {Object}  data  the API object, camelCase
 * @returns {Object}
 */
export const rateLimitDefaults = (data) => ({
	npmproRateLimitEnabled: Boolean(data.npmproRateLimitEnabled),
	...rateDefaults(data),
	npmproRateLimitStatus: String(data.npmproRateLimitStatus ?? 429),
	npmproRateLimitDryRun: Boolean(data.npmproRateLimitDryRun),
	npmproRateLimitExclude: (data.npmproRateLimitExclude ?? []).join("\n"),
	npmproRateLimitPrivate: Boolean(data.npmproRateLimitPrivate),
});

/**
 * The API values of the form; the exclusions are sent canonical, as the backend stores them (R12). The delay is
 * hidden unless Excess is Delay after: an invalid one is replaced by 0 (the schema refuses it in every state)
 */
export const rateLimitPayload = (values) => ({
	npmproRateLimitEnabled: Boolean(values.npmproRateLimitEnabled),
	...ratePayload(
		values.npmproRateLimitExcess === "delay"
			? values
			: { ...values, npmproRateLimitDelay: textOrDefault(values.npmproRateLimitDelay, 0, BURST_MAX, 0) },
	),
	npmproRateLimitStatus: Number(values.npmproRateLimitStatus),
	npmproRateLimitDryRun: Boolean(values.npmproRateLimitDryRun),
	npmproRateLimitExclude: exclusionList(values.npmproRateLimitExclude),
	npmproRateLimitPrivate: Boolean(values.npmproRateLimitPrivate),
});

/**
 * The form values of a stream's connection limit (off, 10 connections for a new stream); the number as text
 *
 * @param   {Object}  data  the API object, camelCase
 * @returns {Object}
 */
export const streamRateLimitDefaults = (data) => ({
	npmproRateLimitEnabled: Boolean(data.npmproRateLimitEnabled),
	npmproRateLimitConnections: String(data.npmproRateLimitConnections ?? CONNECTIONS_DEFAULT),
	npmproRateLimitDryRun: Boolean(data.npmproRateLimitDryRun),
});

/**
 * The API values of a stream's connection limit; a bad number is replaced by the default (the error list refuses it
 * before a save, this keeps the request valid)
 */
export const streamRateLimitPayload = (values) => ({
	npmproRateLimitEnabled: Boolean(values.npmproRateLimitEnabled),
	npmproRateLimitConnections: Number(
		textOrDefault(values.npmproRateLimitConnections, 1, CONNECTIONS_MAX, CONNECTIONS_DEFAULT),
	),
	npmproRateLimitDryRun: Boolean(values.npmproRateLimitDryRun),
});

/**
 * The refused connections field of a stream: the range counts whatever the limit state (the schema checks it)
 *
 * @returns {Object}  field name to message
 */
export const streamRateLimitErrors = (rules, values) => {
	const error = rules.validateInteger({ required: true, min: 1, max: CONNECTIONS_MAX })(
		values.npmproRateLimitConnections,
	);
	return error ? { npmproRateLimitConnections: error } : {};
};

export const locationRateLimitDefaults = (location) => ({
	npmproRateLimitMode: location.npmproRateLimitMode ?? "host",
	...rateDefaults(location),
});

// a whole number from min to max as text, else the default: hidden fields must never cause a schema refusal
const textOrDefault = (value, min, max, fallback) => {
	const text = String(value ?? "").trim();
	return DIGITS.test(text) && Number(text) >= min && Number(text) <= max ? text : String(fallback);
};

/**
 * The API values of a location row. Rate and burst of a row that does not use its own limit (host, off) and the delay
 * of a row that does not use Delay after are hidden: an invalid one is replaced by its default (the schema refuses
 * it in every mode); an own row's rate and burst are checked by locationRateLimitErrors
 */
export const locationRateLimitPayload = (location) => {
	const own = location.npmproRateLimitMode === "own";
	const values = { ...location };
	if (!own) {
		values.npmproRateLimitRate = textOrDefault(location.npmproRateLimitRate, 1, RATE_MAX, 10);
		values.npmproRateLimitBurst = textOrDefault(location.npmproRateLimitBurst, 0, BURST_MAX, 20);
	}
	if (!own || location.npmproRateLimitExcess !== "delay") {
		values.npmproRateLimitDelay = textOrDefault(location.npmproRateLimitDelay, 0, BURST_MAX, 0);
	}
	return { npmproRateLimitMode: location.npmproRateLimitMode, ...ratePayload(values) };
};

/**
 * The preset id whose values match, else "custom"; the delay counts only with "delay"
 */
export const presetOf = ({ rate, unit, burst, excess, delay }) => {
	const found = PRESETS.find(
		(preset) =>
			preset.values.rate === Number(rate) &&
			preset.values.unit === unit &&
			preset.values.burst === Number(burst) &&
			preset.values.excess === excess &&
			(excess !== "delay" || preset.values.delay === Number(delay)),
	);
	return found ? found.id : "custom";
};

/**
 * The five rate fields of a preset as form text (for setValue), under an optional field base such as "locations.0."
 */
export const presetFields = (id, base = "") => {
	const preset = PRESETS.find((item) => item.id === id);
	if (!preset) return {};
	const text = rateDefaults({
		npmproRateLimitRate: preset.values.rate,
		npmproRateLimitUnit: preset.values.unit,
		npmproRateLimitBurst: preset.values.burst,
		npmproRateLimitExcess: preset.values.excess,
		npmproRateLimitDelay: preset.values.delay,
	});
	return Object.fromEntries(RATE_KEYS.map((key) => [`${base}${key}`, text[key]]));
};

const maxDelay = (burst) => (DIGITS.test(burst) ? Math.max(Number(burst) - 1, 0) : 0);

// rate, burst and the delay of one place (a host or a location), by the field names of values
const rateErrors = (rules, values, withDelay = true) => {
	const errors = {};
	const check = (key, rule) => {
		const error = rule(values[key]);
		if (error) errors[key] = error;
	};
	check("npmproRateLimitRate", rules.validateInteger({ required: true, min: 1, max: RATE_MAX }));
	check("npmproRateLimitBurst", rules.validateInteger({ required: true, min: 0, max: BURST_MAX }));
	if (withDelay && values.npmproRateLimitExcess === "delay" && !errors.npmproRateLimitBurst) {
		const delay = String(values.npmproRateLimitDelay ?? "").trim();
		const max = maxDelay(String(values.npmproRateLimitBurst).trim());
		if (!(DIGITS.test(delay) && Number(delay) >= 1 && Number(delay) <= max)) {
			errors.npmproRateLimitDelay = rules.message("error.rate-limit.delay", { max });
		}
	}
	// the schema takes a delay of 0 to 10000 in every state, so a shown delay is checked for that at least
	if (!withDelay && values.npmproRateLimitExcess === "delay") {
		const error = rules.validateInteger({ required: true, min: 0, max: BURST_MAX })(values.npmproRateLimitDelay);
		if (error) errors.npmproRateLimitDelay = error;
	}
	return errors;
};

/**
 * The exclusions of the textarea as the API takes them: canonical entries, repeats of a network dropped, so the count
 * rule and the schema's maxItems agree
 *
 * @param   {string}  text  one entry per line
 * @returns {string[]}
 */
export const exclusionList = (text) => canonicalIpList(excludeLines(text));

// the backend canonicalises first, then counts and checks each entry (lib/rate-limit.js)
const excludeError = (rules, text) => {
	const list = exclusionList(text);
	if (list.length > MAX_EXCLUDE) return rules.message("error.rate-limit.exclude-list", { max: MAX_EXCLUDE });
	const bad = list.find((entry) => entry.length > MAX_ENTRY_LENGTH || !isIpOrCidr(entry));
	if (bad !== undefined) return rules.message("error.rate-limit.exclude", { entry: bad });
};

/**
 * The refused fields of the host values: the exclusions whatever the limit state (D24), the rest only while on
 *
 * @returns {Object}  field name to message
 */
export const rateLimitErrors = (rules, values) => {
	// the schema refuses a rate or burst out of range whatever the limit state; the delay counts only while on
	const errors = rateErrors(rules, values, Boolean(values.npmproRateLimitEnabled));
	const exclude = excludeError(rules, values.npmproRateLimitExclude);
	if (exclude) errors.npmproRateLimitExclude = exclude;
	return errors;
};

/**
 * The refused fields of a location row: the rate and burst ranges of an own limit always (the schema), the delay only
 * for a switched-on location under a host that is on
 */
export const locationRateLimitErrors = (rules, hostEnabled, row) =>
	row.npmproRateLimitMode === "own" ? rateErrors(rules, row, hostEnabled && row.npmproEnabled !== false) : {};

/**
 * The list badge of a host, null while the limit is off
 */
export const rateLimitBadge = (host) => {
	if (!host.npmproRateLimitEnabled) return null;
	// a stream has a connection limit and no rate
	if (host.npmproRateLimitConnections !== undefined) {
		return {
			textId: "rate-limit.badge.connections",
			titleId: "rate-limit.badge.connections-title",
			values: { connections: host.npmproRateLimitConnections },
			dryRun: Boolean(host.npmproRateLimitDryRun),
		};
	}
	return {
		textId: host.npmproRateLimitUnit === "m" ? "rate-limit.badge.per-minute" : "rate-limit.badge.per-second",
		titleId: "rate-limit.badge.title",
		values: { rate: host.npmproRateLimitRate, burst: host.npmproRateLimitBurst },
		dryRun: Boolean(host.npmproRateLimitDryRun),
	};
};

export const locationRateLimitSummary = (row) => {
	if (row.npmproRateLimitMode === "own") {
		return {
			id: "rate-limit.location.summary.own",
			values: { rate: row.npmproRateLimitRate, unit: row.npmproRateLimitUnit === "m" ? "r/m" : "r/s" },
		};
	}
	return { id: `rate-limit.location.summary.${row.npmproRateLimitMode === "off" ? "off" : "host"}` };
};

// the defaults of a new host, which the More options line compares with
const DEFAULTS = rateLimitDefaults({});

const OFF_BADGE = () => ({ key: "state", variant: "outline", parts: [{ id: "rate-limit.card.off" }] });
const ON_BADGE = () => ({ key: "state", variant: "secondary", parts: [{ id: "rate-limit.card.on" }] });
const DRY_RUN_BADGE = () => ({ key: "dry-run", variant: "outline", parts: [{ id: "rate-limit.badge.dry-run" }] });

/**
 * The badges in the title line of a host's Rate limit card: Off; or On, the rate with its burst ("10/s · burst 20"),
 * the status and the dry run. A badge is its parts joined with " · "; a part is a text or a message id with values.
 *
 * @param   {Object}  values  the form values (rateLimitDefaults)
 * @returns {{ key: string, variant: string, parts: Object[] }[]}
 */
export const rateLimitCardBadges = (values) => {
	const badge = rateLimitBadge(values);
	if (!badge) return [OFF_BADGE()];
	return [
		ON_BADGE(),
		{
			key: "rate",
			variant: "secondary",
			parts: [
				{ id: badge.textId, values: badge.values },
				{ id: "rate-limit.badge.burst", values: { burst: values.npmproRateLimitBurst } },
			],
		},
		{ key: "status", variant: "outline", parts: [{ text: String(values.npmproRateLimitStatus) }] },
		...(badge.dryRun ? [DRY_RUN_BADGE()] : []),
	];
};

/**
 * The badges in the title line of a stream's Connection limit card: Off; or On, the connections and the dry run
 *
 * @param   {Object}  values  the form values (streamRateLimitDefaults)
 * @returns {{ key: string, variant: string, parts: Object[] }[]}
 */
export const streamLimitCardBadges = (values) => {
	const badge = rateLimitBadge(values);
	if (!badge) return [OFF_BADGE()];
	return [
		ON_BADGE(),
		{ key: "connections", variant: "secondary", parts: [{ id: badge.textId, values: badge.values }] },
		...(badge.dryRun ? [DRY_RUN_BADGE()] : []),
	];
};

/**
 * The excess handling in a More options summary: "serve at once", "delay after 5" or "delay all"
 */
export const excessSummary = (values) => {
	if (values.npmproRateLimitExcess === "delay") {
		return { id: "rate-limit.more.excess.delay", values: { delay: values.npmproRateLimitDelay } };
	}
	return {
		id:
			values.npmproRateLimitExcess === "delay_all"
				? "rate-limit.more.excess.delay-all"
				: "rate-limit.more.excess.nodelay",
	};
};

/**
 * The muted summary of a host card's More options line: status, excess, the number of exclusions (as saved), and
 * "count and log only" and "private addresses too" when on
 *
 * @returns {{ id: string, values?: Object }[]}
 */
export const moreOptionsSummary = (values) => [
	{ id: "rate-limit.more.status", values: { status: values.npmproRateLimitStatus } },
	excessSummary(values),
	{ id: "rate-limit.more.exclusions", values: { count: exclusionList(values.npmproRateLimitExclude).length } },
	...(values.npmproRateLimitDryRun ? [{ id: "rate-limit.more.dry-run" }] : []),
	...(values.npmproRateLimitPrivate ? [{ id: "rate-limit.more.private" }] : []),
];

/**
 * Whether the excess handling is not the default (Serve at once): a location's More options opens for it
 */
export const excessChanged = (values) => values.npmproRateLimitExcess !== DEFAULTS.npmproRateLimitExcess;

/**
 * Whether a value under a host card's More options differs from a new host's: the line opens for it when the window
 * opens. Exclusions count as saved (blank lines and repeats are none), the delay only through Delay after.
 */
export const moreOptionsChanged = (values) =>
	excessChanged(values) ||
	String(values.npmproRateLimitStatus) !== DEFAULTS.npmproRateLimitStatus ||
	Boolean(values.npmproRateLimitDryRun) ||
	exclusionList(values.npmproRateLimitExclude).length > 0 ||
	Boolean(values.npmproRateLimitPrivate);

/**
 * Whether choosing the preset sets a More options value other than the default (the API preset's Delay after)
 */
export const presetOpensMoreOptions = (presetId) => {
	const preset = PRESETS.find((item) => item.id === presetId);
	return Boolean(preset) && preset.values.excess !== DEFAULTS.npmproRateLimitExcess;
};
