import errs from "../error.js";
import { sessionOnlyEntry } from "../value-registry.js";

const REFUSED = "API tokens cannot be used for this request";

// routes that act on the signed-in account itself (password, MFA, sessions, avatar, OIDC link, API tokens), the
// settings that decide who can sign in (OIDC, forward authentication) and the nginx auth_request checks: an API token
// is refused there, so a script cannot take over or widen an account (spec rule 3)
const refuseWhenToken = () => (_, res, next) =>
	next(res.locals.access?.apiToken ? new errs.PermissionError(REFUSED) : undefined);

const entryOf = (routeId) => {
	const entry = sessionOnlyEntry(routeId);
	if (!entry) throw new Error(`No session-only registry entry for ${routeId}`);
	return entry;
};

// the middleware for a route the registry names as session-only (SESSION_ONLY in lib/value-registry.js)
const sessionOnlyFor = (routeId) => {
	entryOf(routeId);
	return refuseWhenToken();
};

/**
 * Refuses an API token whose request changes a value the registry entry marks (its keys): the handler names the keys
 * whose new value differs from the value in use; a body that repeats the value in use passes
 *
 * @param {Access}   access
 * @param {string}   routeId       the SESSION_ONLY route of the entry
 * @param {string[]} changedKeys   the marked keys this request changes
 */
const refuseTokenChange = (access, routeId, changedKeys) => {
	entryOf(routeId);
	if (access?.apiToken && changedKeys.length > 0) throw new errs.PermissionError(REFUSED);
};

export { refuseTokenChange, sessionOnlyFor };
