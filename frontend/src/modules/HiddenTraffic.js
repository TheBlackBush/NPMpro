/**
 * What the monitoring pages say about the traffic they leave out (Settings, Monitoring, Local traffic), from the
 * `hidden` object of the API answers. Pure functions, no React.
 */

const withTailscale = (hidden) => hidden.classes.includes("tailscale");
const hides = (hidden) => (hidden?.classes?.length ?? 0) > 0;

/**
 * The line under the toolbar of Traffic.
 *
 * @param   {{classes: string[], requests: number, splitSince: ?string}} [hidden]
 * @param   {number} shownRequests  the requests the page shows
 * @returns {{id: string, count: number, since: ?string, all: boolean}|null}  null: nothing is hidden; `since`: until
 *   then the numbers still include local traffic; `all`: every request of the range is hidden
 */
const hiddenNote = (hidden, shownRequests) => {
	if (!hides(hidden)) return null;
	return {
		id: withTailscale(hidden) ? "monitoring.hidden.local-tailscale" : "monitoring.hidden.local",
		count: hidden.requests,
		since: hidden.splitSince ?? null,
		all: hidden.requests > 0 && shownRequests === 0,
	};
};

/** The short form in the hint of the dashboard's requests card, null when nothing is hidden. */
const hiddenShortId = (hidden) => {
	if (!hides(hidden)) return null;
	return withTailscale(hidden) ? "dashboard.monitoring.hidden.local-tailscale" : "dashboard.monitoring.hidden.local";
};

/**
 * The label of the Live log's checkbox that hides these lines. Null, so no checkbox: the settings hide nothing, or the
 * backend log, which has no clients.
 */
const hideLinesId = (hidden, source) => {
	if (!hides(hidden) || source === "backend") return null;
	return withTailscale(hidden) ? "monitoring.live.hide-local-tailscale" : "monitoring.live.hide-local";
};

export { hiddenNote, hiddenShortId, hideLinesId };
