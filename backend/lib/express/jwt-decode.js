import Access from "../access.js";
import { bearerOf } from "../api-token.js";
import errs from "../error.js";
import { createAuthLimiter } from "./auth-limiter.js";

const COOKIE = "__Host-Http-token";

// failed bearer attempts per address, like the sign-in: only a 401 counts, only requests with a bearer, and a request
// that passes several routers is counted once
const bearerLimiter = createAuthLimiter({
	skip: (req) => req.npmproBearerSeen === true || bearerOf(req.get("authorization")) === null,
	requestWasSuccessful: (_, res) => res.statusCode !== 401,
});

// POST routes whose effect is a delete; the routers are strict and case sensitive, so these paths are exact
const DELETING_POSTS = Object.freeze([
	/^\/api\/nginx\/dns-credentials\/[^/]+\/merge$/u,
	/^\/api\/nginx\/dns-credentials\/[^/]+\/challenges\/delete$/u,
	/^\/api\/nginx\/ddns-records\/[^/]+\/remove-at-provider$/u,
	/^\/api\/nginx\/ddns-records\/[^/]+\/leave$/u,
]);
const deletes = (req) =>
	req.method === "DELETE" ||
	(req.method === "POST" && DELETING_POSTS.some((path) => path.test(`${req.baseUrl}${req.path}`)));

// a bearer acts alone: a session cookie sent with it is ignored
const decodeBearer = async (bearer, req, res, next) => {
	req.npmproBearerSeen = true;
	try {
		const access = new Access(null, { apiToken: bearer });
		await access.load();
		// without the switch no delete of a token goes through: the section permission is only asked with it
		if (deletes(req) && access.apiToken?.allow_delete !== true) {
			return res.status(403).json({ error: { message: "This API token cannot delete: turn on Allow delete" } });
		}
		res.locals.access = access;
		return next();
	} catch (error) {
		if (!(error instanceof errs.AuthError)) return next(error);
		res.set("WWW-Authenticate", 'Bearer error="invalid_token"');
		return res.status(401).json({ error: { message: error.message } });
	}
};

const decode = async (req, res, next) => {
	if (res.locals.access) return next();
	const bearer = bearerOf(req.get("authorization"));
	if (bearer !== null) return decodeBearer(bearer, req, res, next);

	const token = req.signedCookies?.[COOKIE] || null;

	try {
		const access = new Access(token);
		await access.load();
		res.locals.access = access;
		next();
	} catch {
		res.clearCookie(COOKIE, {
			httpOnly: true,
			secure: true,
			sameSite: "Strict",
		});
		if (token) {
			res.cookie("__Host-npmpro_oidc_no_redirect", "true", {
				secure: true,
				sameSite: "Strict",
				maxAge: 60 * 60 * 1000,
			});
		}
		return res.status(401).json({
			error: {
				message: "Invalid or expired token",
			},
		});
	}
};

export { COOKIE, DELETING_POSTS };
export default () => [bearerLimiter, decode];
