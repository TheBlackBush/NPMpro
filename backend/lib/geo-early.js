import { servesAcmeChallengeOnly } from "./acme-challenge.js";
import { isLocationOff } from "./location-state.js";

// a location block written in custom nginx config (comment lines ignored): NPMpro cannot see its rules, and a nested
// location does not inherit the gates of the location around it
const LOCATION_DIRECTIVE = /(?:^|[;{}])\s*location\b/u;
const definesLocation = (config) =>
	String(config ?? "")
		.split("\n")
		.some((line) => !line.trimStart().startsWith("#") && LOCATION_DIRECTIVE.test(line));

const gateIds = (accessList) => new Set((accessList?.geo_gates ?? []).map((gate) => gate.id));

/**
 * The country gates a proxy host answers at server level on plain http, before its Force HTTPS redirect
 * (_common.conf): the gates of location / that every enabled custom location has too, so the refusal is never
 * stricter than the location that would serve the request. Locations of the ACME challenge path only and disabled
 * locations do not count; custom nginx config with location blocks of its own leaves nothing early.
 *
 * @param   {Object}  host  as renderConfig prepared it: access_list built, each location's access_list set, the
 *                          locations not rendered yet
 * @returns {{ id: number, drop: boolean }[]}  in the order of location /
 */
const earlyGeoGates = (host) => {
	const own = host.access_list?.geo_gates ?? [];
	if (own.length === 0 || definesLocation(host.advanced_config) || definesLocation(host.npmpro_location_config)) {
		return [];
	}
	const counted = (host.locations ?? []).filter(
		(location) => !(isLocationOff(location) || servesAcmeChallengeOnly(location)),
	);
	if (counted.some((location) => definesLocation(location.advanced_config))) return [];
	return own
		.filter((gate) => counted.every((location) => gateIds(location.access_list).has(gate.id)))
		.map(({ id, drop }) => ({ id, drop }));
};

export { earlyGeoGates };
