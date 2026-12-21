import express from "express";
import internalSetting from "../internal/setting.js";
import jwtdecode from "../lib/express/jwt-decode.js";
import apiValidator from "../lib/validator/api.js";
import validator from "../lib/validator/index.js";
import { getValidationSchema } from "../schema/index.js";
import acmeRouter from "./settings-acme.js";
import crowdsecRouter from "./settings-crowdsec.js";
import emailRouter from "./settings-email.js";
import environmentRouter from "./settings-environment.js";
import landingPagesRouter from "./settings-landing-pages.js";
import { geoipRouter, monitoringRouter } from "./settings-monitoring.js";
import notificationsRouter from "./settings-notifications.js";
import settingsOidcRoutes from "./settings-oidc.js";
import runtimeRouter from "./settings-runtime.js";

const settingSchema = {
	type: "object",
	required: ["setting_id"],
	additionalProperties: false,
	properties: {
		setting_id: {
			type: "string",
			minLength: 1,
		},
	},
};

const router = express.Router({
	caseSensitive: true,
	strict: true,
	mergeParams: true,
});

/**
 * /api/settings
 */
router
	.route("/")
	.all(jwtdecode())

	/** GET /api/settings */
	.get(async (_, res) => {
		const rows = await internalSetting.getAll(res.locals.access);
		res.status(200).send(rows);
	});

/**
 * /api/settings/oidc has its own router (mounted before /:setting_id)
 */
router.use("/oidc", settingsOidcRoutes);
router.use("/acme", acmeRouter);
router.use("/monitoring", monitoringRouter);
router.use("/geoip", geoipRouter);
router.use("/crowdsec", crowdsecRouter);
router.use("/landing-pages", landingPagesRouter);
router.use("/runtime", runtimeRouter);
router.use("/environment", environmentRouter);
router.use("/email", emailRouter);
router.use("/notifications", notificationsRouter);

/**
 * /api/settings/something
 */
router
	.route("/:setting_id")
	.all(jwtdecode())

	/** GET /api/settings/something */
	.get(async (req, res) => {
		const data = validator(settingSchema, {
			setting_id: req.params.setting_id,
		});
		const row = await internalSetting.get(res.locals.access, {
			id: data.setting_id,
		});
		res.status(200).send(row);
	})

	/** PUT /api/settings/something */
	.put(async (req, res) => {
		const payload = apiValidator(getValidationSchema("/settings/{settingID}", "put"), req.body);
		payload.id = req.params.setting_id;
		const result = await internalSetting.update(res.locals.access, payload);
		res.status(200).send(result);
	});

export default router;
