import express from "express";
import { checkNow, ddnsStatus, providers } from "../../internal/ddns.js";
import { applySuggestions, suggestions } from "../../internal/ddns-suggestions.js";
import jwtdecode from "../../lib/express/jwt-decode.js";
import apiValidator from "../../lib/validator/api.js";
import { getValidationSchema } from "../../schema/index.js";

const router = express.Router({ caseSensitive: true, strict: true, mergeParams: true });

/**
 * /api/nginx/ddns/status
 */
router
	.route("/status")
	.all(jwtdecode())
	.get(async (_req, res) => {
		res.status(200).send(await ddnsStatus(res.locals.access));
	});

/**
 * /api/nginx/ddns/check
 */
router
	.route("/check")
	.all(jwtdecode())
	.post(async (_req, res) => {
		res.status(200).send(await checkNow(res.locals.access));
	});

/**
 * /api/nginx/ddns/providers
 */
router
	.route("/providers")
	.all(jwtdecode())
	.get((_req, res) => {
		res.status(200).send(providers(res.locals.access));
	});

/**
 * /api/nginx/ddns/suggestions
 */
router
	.route("/suggestions")
	.all(jwtdecode())
	.get(async (_req, res) => {
		res.status(200).send(await suggestions(res.locals.access));
	});

/**
 * /api/nginx/ddns/suggestions/apply
 */
router
	.route("/suggestions/apply")
	.all(jwtdecode())
	.post(async (req, res) => {
		const payload = apiValidator(getValidationSchema("/nginx/ddns/suggestions/apply", "post"), req.body);
		res.status(200).send(await applySuggestions(res.locals.access, payload));
	});

export default router;
