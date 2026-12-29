import errs from "../error.js";
import validator from "../validator/index.js";
import { SOURCES } from "./sources.js";

const TYPES = ["proxy", "redirection", "dead", "stream"];
const CLASS = "(?:2xx|3xx|4xx|5xx|other)";
const KEYS = ["source", "host", "status", "q", "redact", "hide_local", "history"];
// status and q only make sense for lines with columns / text; status needs a parsed status code
const STATUS_SOURCES = ["access", "stream"];

// host keys: a numbered host of a type, the default site or the admin UI
const HOST_KEY = `^(?:(?:${TYPES.join("|")})-[1-9]\\d{0,9}|default|npmpro)$`;

const querySchema = {
	type: "object",
	additionalProperties: false,
	required: ["source"],
	properties: {
		source: { type: "string", enum: SOURCES },
		host: { type: "string", pattern: HOST_KEY },
		status: { type: "string", pattern: `^${CLASS}(?:,${CLASS})*$` },
		q: { type: "string", maxLength: 200 },
		redact: { type: "string", enum: ["0", "1"] },
		hide_local: { type: "string", enum: ["0", "1"] },
		history: { type: "string", pattern: "^(?:0|[1-9]\\d{0,5})$" },
	},
};

/**
 * Validates the query string of GET /api/monitoring/logs/stream (ValidationError, public message, on a bad
 * or not applicable parameter).
 *
 * @param   {Object}  query  req.query
 * @param   {Object}  options
 * @param   {number}  options.historyMax  the live_log_history setting
 * @returns {{source: string, host?: string, status?: string[], q?: string, redact: boolean,
 *   hideLocal: boolean, history: number}}  hideLocal false: also the lines the settings leave out
 */
const parseLiveLogQuery = (query, { historyMax }) => {
	const payload = {};
	for (const [key, value] of Object.entries(query ?? {})) {
		if (!KEYS.includes(key)) {
			throw new errs.ValidationError(`Unknown parameter: ${key}`);
		}
		if (typeof value !== "string") {
			throw new errs.ValidationError(`Parameter ${key} must be given once`);
		}
		payload[key] = key === "q" ? value.trim() : value;
	}
	if (payload.q === "") {
		delete payload.q;
	}
	const data = validator(querySchema, payload);
	if (data.source === "backend") {
		for (const key of ["host", "status", "redact", "hide_local"]) {
			if (data[key] !== undefined) {
				throw new errs.ValidationError(`The ${key} parameter does not apply to the backend source`);
			}
		}
	}
	if (data.status !== undefined && !STATUS_SOURCES.includes(data.source)) {
		throw new errs.ValidationError(`The status filter does not apply to the ${data.source} source`);
	}
	if (data.host !== undefined && data.host.startsWith("stream-") !== (data.source === "stream")) {
		throw new errs.ValidationError(`The host does not apply to the ${data.source} source`);
	}
	const history = data.history === undefined ? historyMax : Number(data.history);
	if (history > historyMax) {
		throw new errs.ValidationError(`history must be at most ${historyMax}`);
	}
	return {
		source: data.source,
		...(data.host === undefined ? {} : { host: data.host }),
		...(data.status === undefined ? {} : { status: [...new Set(data.status.split(","))] }),
		...(data.q === undefined ? {} : { q: data.q }),
		redact: data.redact !== "0",
		hideLocal: data.hide_local !== "0",
		history,
	};
};

export { parseLiveLogQuery };
