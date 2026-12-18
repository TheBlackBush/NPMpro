import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { adminToken } from "./support/admin-token.js";
import { startApi } from "./support/api.js";

// an API token without Allow delete cannot delete through the POST routes that delete (item 58, SEC-1)

const REFUSED = "This API token cannot delete: turn on Allow delete";

let api;
let admin;
let plain;
let allowed;
let names = 0;

before(async () => {
	api = await startApi();
	admin = await api.admin();
	plain = await adminToken(api);
	allowed = await adminToken(api, { allowDelete: true });
});
after(async () => {
	await api?.stop();
});

const credential = async () => {
	names += 1;
	const done = await admin.post("/nginx/dns-credentials", {
		name: `Delete post ${names}`,
		provider: "cloudflare",
		fields: [{ key: "dns_cloudflare_api_token", value: `cf-token-delete-post-${names}-1234567890` }],
	});
	if (done.status !== 201) throw new Error(`credential create answered ${done.status}: ${done.text}`);
	return done.body.id;
};
const exists = async (id) => (await api.db("npmpro_dns_credential").where({ id }).first()) !== undefined;

it("a token without Allow delete cannot merge credentials, the source stays", async () => {
	const into = await credential();
	const source = await credential();
	const refused = await plain.post(`/nginx/dns-credentials/${source}/merge`, { into });
	assert.equal(refused.status, 403);
	assert.equal(refused.body.error.message, REFUSED);
	assert.ok(await exists(source));
	const done = await allowed.post(`/nginx/dns-credentials/${source}/merge`, { into });
	assert.equal(done.status, 200, done.text);
	assert.equal(await exists(source), false);
});

// one case per entry of DELETING_POSTS: the path, a body, and what the handler answers when the guard lets it through
const CASES = [
	{ path: (id) => `/nginx/dns-credentials/${id}/merge`, body: (id) => ({ into: id }), through: 400 },
	{ path: (id) => `/nginx/dns-credentials/${id}/challenges/delete`, body: () => ({ items: [] }), through: 400 },
	{ path: () => "/nginx/ddns-records/999999/remove-at-provider", body: () => ({}), through: 404 },
	{ path: () => "/nginx/ddns-records/999999/leave", body: () => ({}), through: 404 },
];

it("every entry of the deleting POST list has a case", async () => {
	// loaded after startApi: the module reads the paths of the test root
	const { DELETING_POSTS } = await import("../lib/express/jwt-decode.js");
	assert.equal(CASES.length, DELETING_POSTS.length);
	for (const [index, pattern] of DELETING_POSTS.entries()) {
		assert.match(`/api${CASES[index].path(1)}`, pattern, `case ${index}`);
	}
});

it("every deleting POST route: 403 without the switch, the handler answers with it", async () => {
	const id = await credential();
	for (const item of CASES) {
		for (const query of ["", "?x=1"]) {
			const refused = await plain.post(`${item.path(id)}${query}`, item.body(id));
			assert.equal(refused.status, 403, item.path(id) + query);
			assert.equal(refused.body.error.message, REFUSED);
		}
		const through = await allowed.post(item.path(id), item.body(id));
		assert.equal(through.status, item.through, `${item.path(id)}: ${through.text}`);
	}
});

it("routes that do not delete stay open to a token without the switch", async () => {
	const id = await credential();
	const open = await plain.post(`/nginx/dns-credentials/${id}/test`, {});
	assert.notEqual(open.status, 403);
	assert.equal((await plain.get("/nginx/dns-credentials")).status, 200);
});
