import express from "express";
import internalRuntimeSetting from "../internal/runtime-setting.js";
import errs from "../lib/error.js";
import jwtdecode from "../lib/express/jwt-decode.js";
import { refuseTokenChange, sessionOnlyFor } from "../lib/express/session-only.js";
import { getRuntimeConfig } from "../lib/runtime-config.js";
import { isRuntimeGroup } from "../lib/runtime-rules.js";
import apiValidator from "../lib/validator/api.js";
import { sessionOnlyEntry } from "../lib/value-registry.js";
import { getValidationSchema } from "../schema/index.js";

/**
 * /api/settings/runtime/:group
 */
const runtimeRouter = express.Router({ caseSensitive: true, strict: true, mergeParams: true });

// the groups that decide who can sign in: an API token cannot change them, the Administrator switch included
const SESSION_ONLY_GROUPS = new Set(sessionOnlyEntry("PUT /settings/runtime/:group").groups);
const refuseToken = sessionOnlyFor("PUT /settings/runtime/:group");
const sessionOnlyGroup = (req, res, next) =>
	SESSION_ONLY_GROUPS.has(req.params.group) ? refuseToken(req, res, next) : next();

// the keys of the group whose value in this body differs from the value in use (a repeated value is no change)
const changedMarkedKeys = async (group, payload) => {
	const marked = sessionOnlyEntry("PUT /settings/runtime/:group").keys[group] ?? [];
	if (marked.length === 0) return [];
	const { values } = await getRuntimeConfig(group);
	return marked.filter((key) => key in payload && JSON.stringify(payload[key]) !== JSON.stringify(values[key]));
};

const groupOf = (req) => {
	const { group } = req.params;
	if (!isRuntimeGroup(group)) throw new errs.ItemNotFoundError(group);
	return group;
};

runtimeRouter
	.route("/:group")
	.all(jwtdecode())

	/**
	 * GET /api/settings/runtime/:group
	 */
	.get(async (req, res) => {
		res.status(200).send(await internalRuntimeSetting.getRuntime(res.locals.access, groupOf(req)));
	})

	/**
	 * PUT /api/settings/runtime/:group
	 *
	 * Fields set by environment variables are ignored
	 */
	.put(sessionOnlyGroup, async (req, res) => {
		const group = groupOf(req);
		const payload = apiValidator(getValidationSchema(`/settings/runtime/${group}`, "put"), req.body);
		refuseTokenChange(res.locals.access, "PUT /settings/runtime/:group", await changedMarkedKeys(group, payload));
		res.status(200).send(await internalRuntimeSetting.updateRuntime(res.locals.access, group, payload));
	});

export default runtimeRouter;
