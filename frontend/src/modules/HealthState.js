// the answers of a proxy in front of a backend that is not listening yet
const STARTING_STATUSES = [502, 503, 504];

const HEALTHY_REFETCH_MS = 15 * 1000;
const RECOVERY_REFETCH_MS = 2 * 1000;
// a start that lasts longer than this counts as unhealthy (the checks go on in the background)
const STARTING_LIMIT_MS = 3 * 60 * 1000;

/**
 * What a failed health check says: no answer (a network error) or a 502, 503 or 504 means the backend is still
 * starting, any other status is a fault.
 *
 * @param   {{status?: number}|null|undefined} error
 * @returns {"starting"|"unhealthy"}
 */
const classifyError = (error) => {
	const status = error?.status;
	if (status === undefined || status === null) return "starting";
	return STARTING_STATUSES.includes(status) ? "starting" : "unhealthy";
};

/**
 * The state of the health check without the clock. A failure still being retried counts only on the first load: once
 * the app has an answer, one failed check (a network blip) must not swap the page and lose an open form; the final
 * error, after the retry, does.
 *
 * @param   {{data?: {status?: string}, error?: object|null, failureReason?: object|null}} query
 * @returns {"loading"|"starting"|"unhealthy"|"ok"}
 */
const rawHealthState = ({ data, error, failureReason }) => {
	const failure = error ?? (data === undefined ? failureReason : null);
	if (failure) return classifyError(failure);
	if (data === undefined) return "loading";
	return data?.status === "OK" ? "ok" : "unhealthy";
};

/**
 * The state shown: a start that lasted longer than the limit shows as unhealthy.
 *
 * @param   {"loading"|"starting"|"unhealthy"|"ok"} raw
 * @param   {number|null} startingSince  when the first failure of this start happened
 * @param   {number}      now
 * @returns {"loading"|"starting"|"unhealthy"|"ok"}
 */
const healthStateAt = (raw, startingSince, now) =>
	raw === "starting" && startingSince !== null && now - startingSince > STARTING_LIMIT_MS ? "unhealthy" : raw;

/**
 * The time the current start began: kept while the state stays starting, reset otherwise.
 *
 * @param   {number|null} previous
 * @param   {"loading"|"starting"|"unhealthy"|"ok"} raw
 * @param   {number} now
 * @returns {number|null}
 */
const nextStartingSince = (previous, raw, now) => {
	if (raw !== "starting") return null;
	return previous ?? now;
};

/**
 * The state to show after a check: loading only before the first answer. A refetch while the backend has never
 * answered OK resets the query to pending (no data, no error), which must not swap the starting or unhealthy page for
 * the loading page on every check.
 *
 * @param   {"loading"|"starting"|"unhealthy"|"ok"|null} previous  the state shown before, null on the first render
 * @param   {"loading"|"starting"|"unhealthy"|"ok"} state
 * @returns {"loading"|"starting"|"unhealthy"|"ok"}
 */
const nextShownState = (previous, state) => (state === "loading" && previous !== null ? previous : state);

/**
 * The refetch interval: fast while the backend is not answering OK, slow otherwise.
 *
 * @param   {{status?: string, data?: {status?: string}}} state  the query state
 * @returns {number}
 */
const healthRefetchInterval = (state) =>
	state.status === "error" || state.data?.status !== "OK" ? RECOVERY_REFETCH_MS : HEALTHY_REFETCH_MS;

export {
	classifyError,
	HEALTHY_REFETCH_MS,
	healthRefetchInterval,
	healthStateAt,
	nextShownState,
	nextStartingSince,
	RECOVERY_REFETCH_MS,
	rawHealthState,
	STARTING_LIMIT_MS,
};
