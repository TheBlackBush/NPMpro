// What each of the four dashboard monitoring cards shows. Pure functions, no React.
import { topCountryRows } from "./DashboardCards.js";

const CARDS = ["requests", "errors", "bans", "countries"];
// where a card's "Turn on in Settings" link goes (the Logs & monitoring and the CrowdSec sections)
const SETTINGS_PATH = {
	requests: "/settings/monitoring",
	errors: "/settings/monitoring",
	countries: "/settings/monitoring",
	bans: "/settings/crowdsec",
};
const known = (value) => value !== null && value !== undefined;

/**
 * The state of the four cards from the summary of the API.
 *
 * - "hidden": the user may not see the monitoring row at all (`canView` false), or there is no summary yet
 * - "off": the feature behind the card is off (traffic statistics, or the CrowdSec bouncer not configured)
 * - "empty": the feature is on and has no number yet (no GeoIP database, CrowdSec not reachable, no country seen)
 * - "data": the card shows its numbers
 *
 * @param {object} summary  the monitoring summary (camelCase)
 * @param {{canView?: boolean}} [options]
 * @returns {Record<"requests"|"errors"|"bans"|"countries", "hidden"|"off"|"empty"|"data">}
 */
function cardStates(summary, { canView = true } = {}) {
	if (!canView || !summary) return Object.fromEntries(CARDS.map((card) => [card, "hidden"]));
	const traffic = (hasData) => {
		if (!summary.trafficEnabled) return "off";
		return hasData ? "data" : "empty";
	};
	let bans = "off";
	if (summary.crowdsecEnabled) bans = known(summary.activeBans) ? "data" : "empty";
	return {
		requests: traffic(known(summary.requestsToday)),
		errors: traffic(known(summary.errorRateToday)),
		bans,
		countries: traffic(topCountryRows(summary.topCountriesToday).length > 0),
	};
}

/**
 * Whether the row has a card to show.
 *
 * @param {ReturnType<typeof cardStates>} states
 */
const hasVisibleCard = (states) => CARDS.some((card) => states[card] !== "hidden");

export { CARDS, cardStates, hasVisibleCard, SETTINGS_PATH };
