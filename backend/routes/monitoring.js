import express from "express";
import internalLiveLog from "../internal/live-log.js";
import { parseTrafficQuery } from "../internal/monitoring.js";
import { internalMonitoring } from "../internal/monitoring-services.js";
import jwtdecode from "../lib/express/jwt-decode.js";

const router = express.Router({
	caseSensitive: true,
	strict: true,
	mergeParams: true,
});

/**
 * GET /api/monitoring/traffic?range=24h&host=example.com
 * GET /api/monitoring/traffic?range=24h&host_type=proxy&host_id=3
 */
router
	.route("/traffic")
	.all(jwtdecode())
	.get(async (req, res) => {
		const query = parseTrafficQuery(req.query);
		res.status(200).send(await internalMonitoring.getTraffic(res.locals.access, query));
	});

/**
 * GET /api/monitoring/crowdsec
 */
router
	.route("/crowdsec")
	.all(jwtdecode())
	.get(async (_, res) => {
		res.status(200).send(await internalMonitoring.getCrowdsec(res.locals.access));
	});

/**
 * GET /api/monitoring/summary
 */
router
	.route("/summary")
	.all(jwtdecode())
	.get(async (_, res) => {
		res.status(200).send(await internalMonitoring.getSummary(res.locals.access));
	});

/**
 * GET /api/monitoring/logs/sources
 */
router
	.route("/logs/sources")
	.all(jwtdecode())
	.get(async (_, res) => {
		res.status(200).send(await internalLiveLog.getSources(res.locals.access));
	});

/**
 * GET /api/monitoring/logs/stream?source=access&host=proxy-3&status=4xx,5xx&q=text&redact=1&history=200
 */
router
	.route("/logs/stream")
	.all(jwtdecode())
	.get(async (req, res) => {
		await internalLiveLog.openStream(res.locals.access, { req, res, query: req.query });
	});

export default router;
