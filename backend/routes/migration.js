import express from "express";
import internalMigration from "../internal/migration-service.js";
import jwtdecode from "../lib/express/jwt-decode.js";
import { sessionOnlyFor } from "../lib/express/session-only.js";
import apiValidator from "../lib/validator/api.js";
import { getValidationSchema } from "../schema/index.js";

/**
 * /api/migration
 */
const router = express.Router({ caseSensitive: true, strict: true, mergeParams: true });

const DIGITS = /^\d{1,15}$/u;

// a client that left while the files were read has no token to give up: it goes at once, with its stage. The response is
// ended all the same, until then the request counts as a running write and a database move waits for it
const sendOpened = (res, opened) => {
	if (res.destroyed) {
		internalMigration.cancel(res.locals.access, opened.token);
		res.end();
	} else res.status(200).send(opened);
};

/**
 * GET /api/migration
 */
router.get("/", jwtdecode(), sessionOnlyFor("GET /migration"), async (_req, res) => {
	res.status(200).send(await internalMigration.status(res.locals.access));
});

/**
 * POST /api/migration/upload
 *
 * The raw archive is the body, streamed to disk by the service
 */
router.post("/upload", jwtdecode(), sessionOnlyFor("POST /migration/upload"), async (req, res) => {
	const length = req.headers["content-length"];
	const size = DIGITS.test(length ?? "") ? Number(length) : null;
	sendOpened(res, await internalMigration.upload(res.locals.access, req, { size }));
});

/**
 * POST /api/migration/folder
 */
router.post("/folder", jwtdecode(), sessionOnlyFor("POST /migration/folder"), async (_req, res) => {
	sendOpened(res, await internalMigration.openFolder(res.locals.access));
});

/**
 * POST /api/migration/:token/apply
 */
router.post("/:token/apply", jwtdecode(), sessionOnlyFor("POST /migration/:token/apply"), async (req, res) => {
	const payload = apiValidator(getValidationSchema("/migration/{token}/apply", "post"), req.body);
	const result = await internalMigration.apply(res.locals.access, req.params.token, {
		users: payload.users,
		customNginx: payload.custom_nginx,
	});
	res.status(200).send({
		counts: result.counts,
		skipped_users: result.skippedUsers,
		offline_hosts: result.offlineHosts,
		locked_access_lists: result.lockedAccessLists,
		runtime_failed: result.runtimeFailed,
		automatic_backup: result.automaticBackup,
	});
});

/**
 * DELETE /api/migration/:token
 */
router.delete("/:token", jwtdecode(), sessionOnlyFor("DELETE /migration/:token"), (req, res) => {
	internalMigration.cancel(res.locals.access, req.params.token);
	res.status(200).send(true);
});

export default router;
