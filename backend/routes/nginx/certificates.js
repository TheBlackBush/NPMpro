import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import dnsPlugins from "../../certbot/dns-plugins.json" with { type: "json" };
import internalAcmeAccount from "../../internal/acme-account.js";
import internalCertificate from "../../internal/certificate.js";
import internalCertificateCaa from "../../internal/certificate-caa.js";
import { CERTIFICATE_REQUEST_TIMEOUT_MS } from "../../lib/certificate-timeouts.js";
import { cleansChallenges, listsDomains, updaterFor } from "../../lib/ddns/providers/index.js";
import { getFieldDefinition } from "../../lib/dns-credential-values.js";
import errs from "../../lib/error.js";
import jwtdecode from "../../lib/express/jwt-decode.js";
import pathId from "../../lib/express/path-id.js";
import requireLogin from "../../lib/express/require-login.js";
import apiValidator from "../../lib/validator/api.js";
import validator from "../../lib/validator/index.js";
import { getValidationSchema } from "../../schema/index.js";

const listSchema = {
	type: "object",
	additionalProperties: false,
	properties: {
		expand: {
			$ref: "common#/properties/expand",
			items: {
				enum: [
					"owner",
					"proxy_hosts",
					"redirection_hosts",
					"dead_hosts",
					"streams",
					"mtls_proxy_hosts",
					"mtls_redirection_hosts",
					"mtls_dead_hosts",
					"mtls_streams",
				],
			},
		},
		query: {
			$ref: "common#/properties/query",
		},
	},
};

const certificateSchema = {
	type: "object",
	required: ["certificate_id"],
	additionalProperties: false,
	properties: {
		certificate_id: {
			$ref: "common#/properties/id",
		},
	},
};

const router = express.Router({
	caseSensitive: true,
	strict: true,
	mergeParams: true,
});

router.param("certificate_id", pathId);

const downloadLimiter = rateLimit({
	windowMs: 10 * 60 * 1000,
	limit: 10,
	message: { error: { message: "Too many requests, please try again later." } },
	standardHeaders: "draft-8",
	legacyHeaders: false,
	ipv6Subnet: 48,
});

const uploadCerts = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, fields: 0 } }).fields([
	{ name: "certificate", maxCount: 1 },
	{ name: "certificate_key", maxCount: 1 },
]);

/**
 * /api/nginx/certificates
 */
router
	.route("/")
	.all(jwtdecode())

	/** GET /api/nginx/certificates */
	.get(async (req, res) => {
		const data = validator(listSchema, {
			expand: typeof req.query.expand === "string" ? req.query.expand.split(",") : null,
			query: typeof req.query.query === "string" ? req.query.query : null,
		});
		const rows = await internalCertificate.getAll(res.locals.access, data.expand, data.query);
		res.status(200).send(rows);
	})

	/** POST /api/nginx/certificates */
	.post(async (req, res) => {
		const payload = apiValidator(getValidationSchema("/nginx/certificates", "post"), req.body);
		req.setTimeout(CERTIFICATE_REQUEST_TIMEOUT_MS);
		const result = await internalCertificate.create(res.locals.access, payload);
		res.status(201).send(result);
	});

/**
 * /api/nginx/certificates/dns-providers
 */
router
	.route("/dns-providers")
	.all(requireLogin())

	/** GET /api/nginx/certificates/dns-providers */
	.get((_, res) => {
		res.status(200).send(
			Object.entries(dnsPlugins)
				.map(([id, { name, credentials, deprecated }]) => ({
					id,
					name,
					credentials,
					deprecated: deprecated === true,
					fields: getFieldDefinition(id)?.fields ?? null,
					one_of: getFieldDefinition(id)?.one_of ?? null,
					lists_domains: listsDomains(id),
					ddns: updaterFor(id) !== null,
					cleans_challenges: cleansChallenges(id),
				}))
				.sort((a, b) => a.name.localeCompare(b.name)),
		);
	});

/**
 * /api/nginx/certificates/acme-servers
 */
router
	.route("/acme-servers")
	.all(jwtdecode())

	/** GET /api/nginx/certificates/acme-servers */
	.get(async (_, res) => {
		res.status(200).send(await internalAcmeAccount.acmeServersList(res.locals.access));
	});

/**
 * /api/nginx/certificates/test-http
 */
router
	.route("/test-http")
	.all(jwtdecode())

	/** POST /api/nginx/certificates/test-http */
	.post(async (req, res) => {
		const payload = apiValidator(getValidationSchema("/nginx/certificates/test-http", "post"), req.body);
		req.setTimeout(60000); // 1 minute timeout

		const result = await internalCertificate.testHttpsChallenge(res.locals.access, payload);
		res.status(200).send(result);
	});

/**
 * /api/nginx/certificates/caa-check
 */
router
	.route("/caa-check")
	.all(jwtdecode())

	/** POST /api/nginx/certificates/caa-check */
	.post(async (req, res) => {
		const payload = apiValidator(getValidationSchema("/nginx/certificates/caa-check", "post"), req.body);
		res.status(200).send(await internalCertificateCaa.check(res.locals.access, payload));
	});

/**
 * /api/nginx/certificates/caa
 */
router
	.route("/caa")
	.all(jwtdecode())

	/** GET /api/nginx/certificates/caa */
	.get(async (_, res) => {
		res.status(200).send(await internalCertificateCaa.list(res.locals.access));
	});

/**
 * /api/nginx/certificates/validate
 */
router
	.route("/validate")
	.all(jwtdecode())

	/** POST /api/nginx/certificates/validate */
	.post(uploadCerts, (req, res) => {
		if (!req.files?.certificate) throw new errs.ValidationError("certificate file is required");

		const result = internalCertificate.validate(res.locals.access, {
			files: req.files,
		});
		res.status(200).send(result);
	});

/**
 * /api/nginx/certificates/123
 */
router
	.route("/:certificate_id")
	.all(jwtdecode())

	/** GET /api/nginx/certificates/123 */
	.get(async (req, res) => {
		const data = validator(certificateSchema, {
			certificate_id: req.params.certificate_id,
		});
		const row = await internalCertificate.get(res.locals.access, {
			id: Number.parseInt(data.certificate_id, 10),
		});
		res.status(200).send(row);
	})

	/** DELETE /api/nginx/certificates/123 */
	.delete(async (req, res) => {
		const result = await internalCertificate.delete(res.locals.access, {
			id: Number.parseInt(req.params.certificate_id, 10),
		});
		res.status(200).send(result);
	});

/**
 * /api/nginx/certificates/123/dns-credential
 */
router
	.route("/:certificate_id/dns-credential")
	.all(jwtdecode())

	/**
	 * PUT /api/nginx/certificates/123/dns-credential
	 */
	.put(async (req, res) => {
		const payload = apiValidator(
			getValidationSchema("/nginx/certificates/{certID}/dns-credential", "put"),
			req.body,
		);
		const result = await internalCertificate.setDnsCredential(res.locals.access, {
			id: Number.parseInt(req.params.certificate_id, 10),
			npmpro_dns_credential_id: payload.npmpro_dns_credential_id,
		});
		res.status(200).send(result);
	});

/**
 * /api/nginx/certificates/123/upload
 */
router
	.route("/:certificate_id/upload")
	.all(jwtdecode())

	/** POST /api/nginx/certificates/123/upload */
	.post(uploadCerts, async (req, res) => {
		if (!req.files?.certificate) throw new errs.ValidationError("certificate file is required");

		const result = await internalCertificate.upload(res.locals.access, {
			id: Number.parseInt(req.params.certificate_id, 10),
			files: req.files,
		});
		res.status(200).send(result);
	});

/**
 * /api/nginx/certificates/123/renew
 */
router
	.route("/:certificate_id/renew")
	.all(jwtdecode())

	/** POST /api/nginx/certificates/123/renew */
	.post(async (req, res) => {
		req.setTimeout(CERTIFICATE_REQUEST_TIMEOUT_MS);
		const result = await internalCertificate.renew(res.locals.access, {
			id: Number.parseInt(req.params.certificate_id, 10),
		});
		res.status(200).send(result);
	});

/**
 * /api/nginx/certificates/123/reissue
 */
router
	.route("/:certificate_id/reissue")
	.all(jwtdecode())

	/** POST /api/nginx/certificates/123/reissue */
	.post(async (req, res) => {
		const payload = apiValidator(getValidationSchema("/nginx/certificates/{certID}/reissue", "post"), req.body);
		req.setTimeout(CERTIFICATE_REQUEST_TIMEOUT_MS);
		const result = await internalCertificate.reissue(res.locals.access, {
			id: Number.parseInt(req.params.certificate_id, 10),
			npmpro_acme_server: payload.npmpro_acme_server,
		});
		res.status(200).send(result);
	});

/**
 * /api/nginx/certificates/123/domains
 */
router
	.route("/:certificate_id/domains")
	.all(jwtdecode())

	/** PUT /api/nginx/certificates/123/domains */
	.put(async (req, res) => {
		const payload = apiValidator(getValidationSchema("/nginx/certificates/{certID}/domains", "put"), req.body);
		req.setTimeout(CERTIFICATE_REQUEST_TIMEOUT_MS);
		const result = await internalCertificate.setDomains(res.locals.access, {
			id: Number.parseInt(req.params.certificate_id, 10),
			domain_names: payload.domain_names,
		});
		res.status(200).send(result);
	});

/**
 * /api/nginx/certificates/123/download
 */
router
	.route("/:certificate_id/download")
	.all(jwtdecode())

	/** GET /api/nginx/certificates/123/download */
	.get(downloadLimiter, async (req, res) => {
		await using dir = await mkdtempDisposable(path.join(tmpdir(), "npm-"));
		const result = await internalCertificate.download(
			res.locals.access,
			{ id: Number.parseInt(req.params.certificate_id, 10) },
			dir.path,
		);
		await new Promise((resolve, reject) =>
			res.status(200).download(result.fileName, (err) => (err && !res.headersSent ? reject(err) : resolve())),
		);
	});

export default router;
