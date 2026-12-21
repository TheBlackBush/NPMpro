import express from "express";
import { retryFailed } from "../../internal/host-retry-all.js";
import jwtdecode from "../../lib/express/jwt-decode.js";
import apiValidator from "../../lib/validator/api.js";
import { getValidationSchema } from "../../schema/index.js";

const router = express.Router({ caseSensitive: true, strict: true, mergeParams: true });

/**
 * /api/nginx/retry-failed
 */
router
	.route("/")
	.all(jwtdecode())
	.post(async (req, res) => {
		const payload = apiValidator(getValidationSchema("/nginx/retry-failed", "post"), req.body ?? {});
		res.status(200).send(await retryFailed(res.locals.access, { types: payload.types }));
	});

export default router;
