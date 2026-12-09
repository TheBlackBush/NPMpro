import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

const BASE = "/nginx/dns-credentials";
const TOKEN_A = "cf-token-SOURCE-1234567890";
const TOKEN_B = "cf-token-TARGET-0987654321";

let api;
let admin;
let names = 0;
let withCertificateLock;

const create = async (token = TOKEN_A, session = admin, provider = "cloudflare") => {
	names += 1;
	const values =
		provider === "cloudflare"
			? { fields: [{ key: "dns_cloudflare_api_token", value: token }] }
			: { ini: `dns_${provider}_token = ${token}` };
	const done = await session.post(BASE, { name: `Merge ${names}`, provider, ...values });
	if (done.status !== 201) throw new Error(`create answered ${done.status}: ${done.text}`);
	return done.body;
};
const addCertificate = async (credentialId, ownerId = 1) => {
	const [id] = await api.db("certificate").insert({
		owner_user_id: ownerId,
		created_on: "2026-01-01 00:00:00",
		modified_on: "2026-01-01 00:00:00",
		provider: "letsencrypt",
		nice_name: "dns cert",
		domain_names: JSON.stringify(["*.merge.example.com"]),
		expires_on: "2099-01-01 00:00:00",
		meta: "{}",
		npmpro_dns_challenge: 1,
		npmpro_dns_provider: "cloudflare",
		npmpro_dns_credential_id: credentialId,
	});
	return id;
};
const addRecord = async (credentialId, name, ownerId = 1) => {
	const [id] = await api.db("npmpro_ddns_record").insert({
		owner_user_id: ownerId,
		dns_credential_id: credentialId,
		provider: "cloudflare",
		name,
		zone: "example.com",
		kind: "address",
		ip_version: "ipv4",
		enabled: true,
		state: "pending",
		failures: 0,
		created_on: "2026-11-25 10:00:00",
		modified_on: "2026-11-25 10:00:00",
	});
	return id;
};
const addDomain = (credentialId, name) =>
	api.db("npmpro_dns_domain").insert({
		dns_credential_id: credentialId,
		name,
		source: "typed",
		created_on: "2026-11-25 10:00:00",
		modified_on: "2026-11-25 10:00:00",
	});
const merge = (id, into, session = admin) => session.post(`${BASE}/${id}/merge`, { into });
const audit = async (id, action) => {
	const row = await api.db("audit_log").where({ object_type: "dns-credential", object_id: id, action }).first();
	return { raw: row.meta, meta: JSON.parse(row.meta) };
};

before(async () => {
	api = await startApi();
	admin = await api.admin();
	({ withCertificateLock } = await import("../internal/certificate.js"));
});
after(() => api?.stop());

it("moves certificates, DDNS records and domains, drops a clashing name and deletes the source", async () => {
	const source = await create(TOKEN_A);
	const target = await create(TOKEN_B);
	const certs = [await addCertificate(source.id), await addCertificate(source.id)];
	const record = await addRecord(source.id, "m1.example.com");
	await addDomain(source.id, "clash.merge.example");
	await addDomain(source.id, "moves.merge.example");
	await addDomain(target.id, "clash.merge.example");

	const res = await merge(source.id, target.id);
	assert.equal(res.status, 200, res.text);
	assert.equal(res.body.id, target.id);
	assert.deepEqual(res.body.merged, { certificates: 2, ddns_records: 1, domains: 2, values_differed: true });
	assert.equal(JSON.stringify(res.body).includes(TOKEN_A), false);

	assert.equal(await api.db("npmpro_dns_credential").where({ id: source.id }).first(), undefined);
	for (const id of certs) {
		assert.equal((await api.db("certificate").where({ id }).first()).npmpro_dns_credential_id, target.id);
		assert.equal(
			await api.read(`tmp/certbot-credentials/credentials-${id}`),
			`dns_cloudflare_api_token = ${TOKEN_B}\n`,
		);
	}
	assert.equal((await api.db("npmpro_ddns_record").where({ id: record }).first()).dns_credential_id, target.id);
	const domains = await api.db("npmpro_dns_domain").where({ dns_credential_id: target.id }).orderBy("name");
	assert.deepEqual(
		domains.map((row) => row.name),
		["clash.merge.example", "moves.merge.example"],
	);
	assert.equal(await api.db("npmpro_dns_domain").where({ dns_credential_id: source.id }).first(), undefined);

	const updated = await audit(target.id, "updated");
	assert.deepEqual(updated.meta.merged_from, source.id);
	assert.equal(updated.meta.certificates, 2);
	assert.equal(updated.meta.ddns_records, 1);
	assert.equal(updated.meta.domains, 2);
	assert.equal(updated.meta.values_differed, true);
	const deleted = await audit(source.id, "deleted");
	assert.equal(deleted.meta.merged_into, target.id);
	for (const entry of [updated, deleted]) {
		assert.equal(entry.raw.includes(TOKEN_A) || entry.raw.includes(TOKEN_B), false);
	}
});

it("reports values_differed false for the same key", async () => {
	const source = await create(TOKEN_A);
	const target = await create(TOKEN_A);
	const res = await merge(source.id, target.id);
	assert.equal(res.status, 200, res.text);
	assert.deepEqual(res.body.merged, { certificates: 0, ddns_records: 0, domains: 0, values_differed: false });
});

it("merges an empty source as a delete with zeros", async () => {
	const source = await create(TOKEN_A);
	const target = await create(TOKEN_B);
	const res = await merge(source.id, target.id);
	assert.equal(res.status, 200, res.text);
	assert.equal(res.body.merged.certificates + res.body.merged.ddns_records + res.body.merged.domains, 0);
	assert.equal(await api.db("npmpro_dns_credential").where({ id: source.id }).first(), undefined);
});

it("refuses the same id, another provider and another owner", async () => {
	const own = await api.limited({ visibility: "all", certificates: "manage" });
	const source = await create(TOKEN_A);
	const self = await merge(source.id, source.id);
	assert.equal(self.status, 400, self.text);
	assert.equal(self.body.error.message_i18n, "error.dns-credential-merge-self");
	assert.equal(self.body.error.message, "A DNS credential cannot be merged into itself");

	const other = await create(TOKEN_A, admin, "acmedns");
	const provider = await merge(source.id, other.id);
	assert.equal(provider.status, 400, provider.text);
	assert.equal(provider.body.error.message_i18n, "error.dns-credential-merge-provider");
	assert.equal(provider.body.error.message, "Both DNS credentials need the same DNS provider");

	const theirs = await create(TOKEN_B, own);
	const owner = await merge(source.id, theirs.id);
	assert.equal(owner.status, 400, owner.text);
	assert.equal(owner.body.error.message_i18n, "error.dns-credential-merge-owner");
	assert.equal(owner.body.error.message, "Both DNS credentials need the same owner");
	assert.ok(await api.db("npmpro_dns_credential").where({ id: source.id }).first());
});

it("answers 404 for a missing or invisible source or target", async () => {
	const own = await api.limited({ visibility: "user", certificates: "manage" });
	const mine = await create(TOKEN_A, own);
	const foreign = await create(TOKEN_B);
	assert.equal((await merge(foreign.id, mine.id, own)).status, 404);
	assert.equal((await merge(mine.id, foreign.id, own)).status, 404);
	assert.equal((await merge(mine.id, 999999, own)).status, 404);
	assert.equal((await merge(999999, mine.id, own)).status, 404);
});

it("needs the manage permission", async () => {
	const viewer = await api.limited({ visibility: "all", certificates: "view" });
	const source = await create(TOKEN_A);
	const target = await create(TOKEN_B);
	assert.equal((await merge(source.id, target.id, viewer)).status, 403);
	assert.ok(await api.db("npmpro_dns_credential").where({ id: source.id }).first());
});

it("waits for the certificate lock of a moved certificate", async () => {
	const source = await create(TOKEN_A);
	const target = await create(TOKEN_B);
	const certificate = await addCertificate(source.id);
	const order = [];
	let release;
	const held = withCertificateLock(
		certificate,
		() =>
			new Promise((resolve) => {
				release = resolve;
			}),
	);
	const merging = merge(source.id, target.id).then((answer) => {
		order.push("merged");
		return answer;
	});
	await new Promise((resolve) => setTimeout(resolve, 300));
	assert.deepEqual(order, []);
	assert.ok(await api.db("npmpro_dns_credential").where({ id: source.id }).first());
	order.push("released");
	release();
	await held;
	const merged = await merging;
	assert.equal(merged.status, 200, merged.text);
	assert.deepEqual(order, ["released", "merged"]);
});

it("documents the merge endpoint in the schema", async () => {
	const schema = await admin.get("/schema");
	assert.ok(schema.body.paths["/nginx/dns-credentials/{credentialID}/merge"]?.post);
});
