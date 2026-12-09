import express from "express";
import internalDnsChallenges from "../../internal/dns-challenges.js";
import internalDnsCredential from "../../internal/dns-credential.js";
import { mergeCredential } from "../../internal/dns-credential-merge.js";
import internalDnsProviderDomains from "../../internal/dns-provider-domains.js";
import jwtdecode from "../../lib/express/jwt-decode.js";
import pathId from "../../lib/express/path-id.js";
import apiValidator from "../../lib/validator/api.js";
import validator from "../../lib/validator/index.js";
import { getValidationSchema } from "../../schema/index.js";

const listSchema = {
	type: "object",
	additionalProperties: false,
	properties: {
		expand: { $ref: "common#/properties/expand", items: { enum: ["owner", "certificates", "domains"] } },
		query: { $ref: "common#/properties/query" },
	},
};

const credentialSchema = {
	type: "object",
	required: ["credential_id"],
	additionalProperties: false,
	properties: {
		credential_id: { $ref: "common#/properties/id" },
		expand: { $ref: "common#/properties/expand", items: { enum: ["owner", "certificates", "domains"] } },
	},
};

const router = express.Router({ caseSensitive: true, strict: true, mergeParams: true });

router.param("credential_id", pathId);

/**
 * /api/nginx/dns-credentials
 */
router
	.route("/")
	.all(jwtdecode())
	.get(async (req, res) => {
		const data = validator(listSchema, {
			expand: typeof req.query.expand === "string" ? req.query.expand.split(",") : null,
			query: typeof req.query.query === "string" ? req.query.query : null,
		});
		res.status(200).send(await internalDnsCredential.getAll(res.locals.access, data.expand, data.query));
	})
	.post(async (req, res) => {
		const payload = apiValidator(getValidationSchema("/nginx/dns-credentials", "post"), req.body);
		res.status(201).send(await internalDnsCredential.create(res.locals.access, payload));
	});

/**
 * /api/nginx/dns-credentials/test and /provider-domains: Test and Load domains with the credential window's values
 * (nothing stored); declared before /:credential_id, whose id check would refuse the word
 */
router
	.route("/test")
	.all(jwtdecode())
	.post(async (req, res) => {
		const payload = apiValidator(getValidationSchema("/nginx/dns-credentials/test", "post"), req.body);
		res.status(200).send(await internalDnsCredential.testValues(res.locals.access, payload));
	});
router
	.route("/provider-domains")
	.all(jwtdecode())
	.post(async (req, res) => {
		const payload = apiValidator(getValidationSchema("/nginx/dns-credentials/provider-domains", "post"), req.body);
		res.status(200).send(await internalDnsProviderDomains.getForValues(res.locals.access, payload));
	});

/**
 * /api/nginx/dns-credentials/123
 */
router
	.route("/:credential_id")
	.all(jwtdecode())
	.get(async (req, res) => {
		const data = validator(credentialSchema, {
			credential_id: req.params.credential_id,
			expand: typeof req.query.expand === "string" ? req.query.expand.split(",") : null,
		});
		res.status(200).send(
			await internalDnsCredential.getPublic(res.locals.access, {
				id: Number.parseInt(data.credential_id, 10),
				expand: data.expand,
			}),
		);
	})
	.put(async (req, res) => {
		const payload = apiValidator(getValidationSchema("/nginx/dns-credentials/{credentialID}", "put"), req.body);
		payload.id = Number.parseInt(req.params.credential_id, 10);
		res.status(200).send(await internalDnsCredential.update(res.locals.access, payload));
	})
	.delete(async (req, res) => {
		res.status(200).send(
			await internalDnsCredential.delete(res.locals.access, {
				id: Number.parseInt(req.params.credential_id, 10),
			}),
		);
	});

/**
 * /api/nginx/dns-credentials/123/provider-domains
 */
router
	.route("/:credential_id/provider-domains")
	.all(jwtdecode())
	.get(async (req, res) => {
		res.status(200).send(
			await internalDnsProviderDomains.get(res.locals.access, {
				id: Number.parseInt(req.params.credential_id, 10),
			}),
		);
	});

/**
 * /api/nginx/dns-credentials/123/test
 */
router
	.route("/:credential_id/test")
	.all(jwtdecode())
	.post(async (req, res) => {
		res.status(200).send(
			await internalDnsCredential.test(res.locals.access, {
				id: Number.parseInt(req.params.credential_id, 10),
			}),
		);
	});

/**
 * /api/nginx/dns-credentials/123/merge
 */
router
	.route("/:credential_id/merge")
	.all(jwtdecode())
	.post(async (req, res) => {
		const payload = apiValidator(
			getValidationSchema("/nginx/dns-credentials/{credentialID}/merge", "post"),
			req.body,
		);
		res.status(200).send(
			await mergeCredential(res.locals.access, {
				id: Number.parseInt(req.params.credential_id, 10),
				into: payload.into,
			}),
		);
	});

/**
 * /api/nginx/dns-credentials/123/challenges
 */
router
	.route("/:credential_id/challenges")
	.all(jwtdecode())
	.get(async (req, res) => {
		res.status(200).send(
			await internalDnsChallenges.get(res.locals.access, {
				id: Number.parseInt(req.params.credential_id, 10),
			}),
		);
	});

/**
 * /api/nginx/dns-credentials/123/challenges/delete
 */
router
	.route("/:credential_id/challenges/delete")
	.all(jwtdecode())
	.post(async (req, res) => {
		const payload = apiValidator(
			getValidationSchema("/nginx/dns-credentials/{credentialID}/challenges/delete", "post"),
			req.body,
		);
		res.status(200).send(
			await internalDnsChallenges.delete(res.locals.access, {
				id: Number.parseInt(req.params.credential_id, 10),
				items: payload.items,
			}),
		);
	});

export default router;
