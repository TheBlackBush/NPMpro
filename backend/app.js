import cookieParser from "cookie-parser";
import express from "express";
import multer from "multer";
import { cookieSecret } from "./lib/cookie-secret.js";
import { databaseErrorHint } from "./lib/database/error-hint.js";
import { maintenance } from "./lib/database/maintenance.js";
import errs from "./lib/error.js";
import { jsonReplacer } from "./lib/helpers.js";
import { parseErrorHandler } from "./lib/mcp/server.js";
import { express as logger } from "./logger.js";
import mainRoutes from "./routes/main.js";

Object.assign(multer.MulterError.prototype, { public: true, status: 400 });

const app = express();

app.set("trust proxy", 1);
app.disable("x-powered-by");
app.set("json spaces", 2);
app.set("json replacer", jsonReplacer);

// COOKIE_SECRET, or a secret made once and kept in the data folder (lib/cookie-secret.js)
app.use(cookieParser(cookieSecret()));
// custom landing pages (up to 1 MiB each) travel in these bodies; every other route keeps the 100 kB default
app.use(
	["/api/settings/landing-pages", "/api/nginx/proxy-hosts", "/api/nginx/dead-hosts", "/api/nginx/access-lists"],
	express.json({ limit: "16mb" }),
);
// a DNS credential's domain list (up to 10000 names) travels in its save body: 1 MB, the cap nginx puts on /api
app.use("/api/nginx/dns-credentials", express.json({ limit: "1mb" }));
// the MCP endpoint answers an unparsable body as a JSON-RPC parse error
app.use("/api/mcp", express.json(), parseErrorHandler);
app.use(express.json());

// reject a cross-origin request; the OIDC callback's top-level navigation from the identity provider is let through
app.use((req, res, next) => {
	if (
		req.method === "GET" &&
		req.path === "/api/oidc/callback" &&
		req.get("sec-fetch-mode") === "navigate" &&
		req.get("sec-fetch-dest") === "document"
	) {
		return next();
	}

	if (req.get("origin") && req.get("origin") !== `${req.protocol}://${req.host}`) {
		return res.status(403).json({
			error: { message: "Rejected Origin." },
		});
	}
	if (["same-origin", "none", undefined].includes(req.get("sec-fetch-site"))) {
		return next();
	}

	res.status(403).json({
		error: { message: "Rejected Sec-Fetch-Site Value." },
	});
});

// a database move refuses writes until the backend restarts on the new database
app.use(maintenance.guard);
app.use("/", mainRoutes);

const COMMAND_OUTPUT_MAX = 8000;

// error handler: no stack traces reach the client
app.use((err, req, res, _) => {
	const hint = err.status || err.public || err.expose ? null : databaseErrorHint(err);
	const status = hint?.status ?? (err.status || 500);
	const exposed = hint || err.public || err.expose;
	let message = "Internal Error";
	if (hint) message = hint.message;
	else if (exposed) message = err.message;
	const payload = { error: { code: status, message } };

	if (hint) {
		payload.error.message_i18n = hint.i18n;
	} else if (err.message_i18n) {
		payload.error.message_i18n = err.message_i18n;
	}
	if (err.message_values) payload.error.message_values = err.message_values;

	// a save that is stored although nginx did not reload: the window keeps the row (and its certificate)
	if (err instanceof errs.ReloadError) {
		if (err.savedId !== undefined) payload.error.saved_id = err.savedId;
		if (err.certificateId !== undefined && err.certificateId !== null) {
			payload.error.saved_certificate_id = err.certificateId;
		}
	}

	// the checks of a refused CrowdSec save (one line per check, never a key)
	if (err instanceof errs.ConnectionTestError) {
		payload.error.checks = err.checks;
		if (err.forceBlocked) payload.error.force_blocked = err.forceBlocked;
	}

	// on purpose, although the error is not public: the UI shows the certbot or nginx output so a failed certificate
	// request or config can be fixed (DNS, rate limits, a rejected directive). Only the end, where the cause is.
	if (err instanceof errs.CommandError) {
		payload.error.output =
			err.message.length > COMMAND_OUTPUT_MAX ? `…${err.message.slice(-COMMAND_OUTPUT_MAX)}` : err.message;
	}

	// the driver or verification message of a database move error, shown under the translated message
	if (exposed && typeof err.details === "string" && err.details !== "") {
		payload.error.output =
			err.details.length > COMMAND_OUTPUT_MAX ? `…${err.details.slice(-COMMAND_OUTPUT_MAX)}` : err.details;
	}

	// errors that are not exposed are logged
	if (err.stack && (!exposed || hint)) logger.warn(`${req.method} ${req.originalUrl}: ${err}`);

	res.status(status).send(payload);
});

export default app;
