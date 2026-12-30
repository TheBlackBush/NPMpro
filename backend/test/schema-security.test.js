import assert from "node:assert/strict";
import { it } from "node:test";
import { SESSION_ONLY as REGISTRY } from "../lib/value-registry.js";
import { getCompiledSchema } from "../schema/index.js";

const SESSION_ONLY = new Set([
	"get /migration",
	"post /migration/upload",
	"post /migration/folder",
	"post /migration/{token}/apply",
	"delete /migration/{token}",
	"post /settings/acme/replace",
	"delete /settings/acme/accounts/{accountID}",
	"get /tokens",
	"put /users/{userID}/auth",
	"put /users/me/language",
	"get /users/{userID}/mfa",
	"delete /users/{userID}/mfa",
	"post /users/{userID}/mfa/totp",
	"post /users/{userID}/mfa/totp/enable",
	"post /users/{userID}/mfa/totp/disable",
	"post /users/{userID}/mfa/backup-codes",
	"delete /users/{userID}/sessions",
	"delete /users/{userID}/oidc",
	"post /users/{userID}/avatar",
	"delete /users/{userID}/avatar",
	"get /users/{userID}/api-tokens",
	"post /users/{userID}/api-tokens",
	"delete /users/{userID}/api-tokens/{tokenID}",
	"get /api-tokens",
	"delete /api-tokens/{tokenID}",
	// no token manages users
	"get /users",
	"post /users",
	"put /users/{userID}",
	"delete /users/{userID}",
	"put /users/{userID}/permissions",
	// an invitation link sets a password: a session of an administrator only
	"post /users/{userID}/invite",
	// the settings that decide who can sign in (Administrator switch included)
	"put /settings/oidc",
	// where the stored CrowdSec key and the GeoIP account and license key are sent
	"put /settings/crowdsec",
	"post /settings/crowdsec/test",
	"put /settings/geoip",
	// a test connects to a server the request chooses; a move sends every table to the target
	"post /database/test",
	"post /database/move",
	// where mail and its login go
	"put /settings/email",
	"put /settings/notifications",
	// where webhook events go and who may read their secrets
	"post /webhooks",
	"put /webhooks/{id}",
	"post /webhooks/{id}/rotate-secret",
	"post /settings/oidc/test",
	"post /settings/oidc/icon",
	"delete /settings/oidc/icon",
	"post /settings/oidc/icon/url",
	"put /settings/runtime/forward-auth",
	// the nginx auth_request checks serve browser pages
	"get /auth",
	"get /auth/admin",
]);

const operations = (schema) =>
	Object.entries(schema.paths).flatMap(([path, methods]) =>
		Object.entries(methods).map(([method, op]) => ({ key: `${method} ${path}`, op })),
	);
const schemes = (op) => (op.security ?? []).flatMap((entry) => Object.keys(entry));

it("defines a bearer scheme next to the cookie", async () => {
	const schema = await getCompiledSchema();
	assert.deepEqual(schema.components.securitySchemes.bearerAuth, {
		type: "http",
		scheme: "bearer",
		description: "An API token (npmpro_...), created in the user menu, Account, API tokens",
	});
});

it("every operation with the cookie accepts a bearer, except the session-only ones", async () => {
	const schema = await getCompiledSchema();
	const wrong = operations(schema)
		.filter(({ op }) => schemes(op).includes("cookieAuth"))
		.filter(({ key, op }) => schemes(op).includes("bearerAuth") === SESSION_ONLY.has(key))
		.map(({ key }) => key);
	assert.deepEqual(wrong, []);
	for (const key of SESSION_ONLY) {
		assert.ok(
			operations(schema).some((entry) => entry.key === key),
			`${key} exists`,
		);
	}
});

const PARAM = /[:{][^/}]+\}?/gu;
const shape = (path) => path.replace(PARAM, "{}");
const registryKeys = (entry, methods) => {
	const [verb, ...rest] = entry.route.split(" ");
	const path = rest.join(" ");
	const paths = entry.groups ? entry.groups.map((group) => path.replace(":group", group)) : [path];
	return paths.flatMap((one) => methods.map((method) => ({ method, path: shape(one), verb })));
};

it("lists every registry session-only route that has an operation", async () => {
	const schema = await getCompiledSchema();
	const known = operations(schema).map(({ key }) => {
		const [method, path] = key.split(" ");
		return { key, method, path: shape(path) };
	});
	const missing = [];
	// an entry with keys, types or a guard is not a whole-route refusal: a token may use the route
	for (const entry of REGISTRY.filter((one) => !(one.keys || one.types || one.guard))) {
		const verbs = ["get", "post", "put", "delete"];
		for (const { verb, path } of registryKeys(entry, verbs)) {
			for (const op of known.filter((item) => item.path === path)) {
				const covered = verb === "ALL" || verb.toLowerCase() === op.method;
				if (covered && !SESSION_ONLY.has(op.key)) missing.push(`${entry.route} -> ${op.key}`);
			}
		}
	}
	assert.deepEqual(missing, []);
});

it("the MCP endpoint takes a bearer only", async () => {
	const schema = await getCompiledSchema();
	assert.deepEqual(schema.paths["/mcp"].post.security, [{ bearerAuth: [] }]);
});
