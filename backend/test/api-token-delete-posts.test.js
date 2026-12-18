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
	assert.equal(done.status, 201, done.text);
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

it("the other deleting POST routes answer 403 first, before any provider call", async () => {
	const id = await credential();
	for (const url of [
		`/nginx/ddns-records/${id}/remove-at-provider`,
		`/nginx/dns-credentials/${id}/challenges/delete`,
	]) {
		const refused = await plain.post(url, { items: [], into: id });
		assert.equal(refused.status, 403, url);
		assert.equal(refused.body.error.message, REFUSED, url);
	}
});

it("with the switch these routes reach their handler, and routes that do not delete stay open", async () => {
	const id = await credential();
	const open = await plain.post(`/nginx/dns-credentials/${id}/test`, {});
	assert.notEqual(open.status, 403);
	const reached = await allowed.post("/nginx/ddns-records/999999/remove-at-provider", {});
	assert.equal(reached.status, 404, reached.text);
	assert.equal((await plain.get("/nginx/dns-credentials")).status, 200);
});
