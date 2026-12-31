import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import knexFactory from "knex";
import { up } from "../migrations/20261023120000_dns_credentials.js";

const setup = async () => {
	const dir = await mkdtemp(path.join(tmpdir(), "dns-mig-"));
	const knex = knexFactory({
		client: "better-sqlite3",
		connection: { filename: path.join(dir, "db.sqlite") },
		useNullAsDefault: true,
	});
	await knex.schema.createTable("certificate", (t) => {
		t.increments("id");
		t.integer("owner_user_id").notNull();
		t.integer("npmplus_dns_challenge").notNull().defaultTo(0);
		t.string("npmplus_dns_provider").notNull().defaultTo("");
		t.text("npmplus_dns_provider_credentials").notNull().defaultTo("");
	});
	return knex;
};

const encrypt = (obj) => `enc:${JSON.stringify(obj)}`;

it("groups certificates per owner, provider and credentials text", async () => {
	const knex = await setup();
	await knex("certificate").insert([
		{
			owner_user_id: 1,
			npmplus_dns_challenge: 1,
			npmplus_dns_provider: "cloudflare",
			npmplus_dns_provider_credentials: "token=a",
		},
		{
			owner_user_id: 1,
			npmplus_dns_challenge: 1,
			npmplus_dns_provider: "cloudflare",
			npmplus_dns_provider_credentials: "token=a",
		},
		{
			owner_user_id: 1,
			npmplus_dns_challenge: 1,
			npmplus_dns_provider: "cloudflare",
			npmplus_dns_provider_credentials: "token=b",
		},
		{
			owner_user_id: 2,
			npmplus_dns_challenge: 1,
			npmplus_dns_provider: "cloudflare",
			npmplus_dns_provider_credentials: "token=a",
		},
		{ owner_user_id: 1, npmplus_dns_challenge: 0, npmplus_dns_provider: "", npmplus_dns_provider_credentials: "" },
	]);

	await up(knex, { encrypt });

	const credentials = await knex("npmplus_dns_credential").orderBy("id");
	assert.deepEqual(
		credentials.map(({ owner_user_id, name, provider, values }) => ({ owner_user_id, name, provider, values })),
		[
			{ owner_user_id: 1, name: "Cloudflare", provider: "cloudflare", values: 'enc:{"ini":"token=a"}' },
			{ owner_user_id: 1, name: "Cloudflare 2", provider: "cloudflare", values: 'enc:{"ini":"token=b"}' },
			{ owner_user_id: 2, name: "Cloudflare", provider: "cloudflare", values: 'enc:{"ini":"token=a"}' },
		],
	);
	const links = (await knex("certificate").orderBy("id")).map((row) => row.npmplus_dns_credential_id);
	assert.deepEqual(links, [credentials[0].id, credentials[0].id, credentials[1].id, credentials[2].id, null]);
	assert.equal(await knex.schema.hasColumn("certificate", "npmplus_dns_provider_credentials"), false);
	await knex.destroy();
});

it("numbers very many credentials of one name without starting over for each", async () => {
	const knex = await setup();
	const count = 10_000;
	await knex.raw("pragma synchronous = off");
	await knex.raw("pragma journal_mode = memory");
	await knex.raw(
		"with recursive n(i) as (select 1 union all select i + 1 from n where i < ?) insert into certificate (owner_user_id, npmplus_dns_challenge, npmplus_dns_provider, npmplus_dns_provider_credentials) select 1, 1, 'cloudflare', 'token=' || i from n",
		[count],
	);
	const started = performance.now();
	await up(knex, { encrypt });
	const took = performance.now() - started;
	const names = await knex("npmplus_dns_credential").orderBy("id").pluck("name");
	assert.deepEqual(names.slice(0, 3), ["Cloudflare", "Cloudflare 2", "Cloudflare 3"]);
	assert.equal(names.at(-1), `Cloudflare ${count}`);
	await knex.destroy();
	// one search from the start for each takes more than ten seconds
	assert.ok(took < 8000, `${Math.round(took)} ms`);
});

it("works with no DNS certificates", async () => {
	const knex = await setup();
	await up(knex, { encrypt });
	assert.equal((await knex("npmplus_dns_credential")).length, 0);
	await knex.destroy();
});

it("is safe to run twice", async () => {
	const knex = await setup();
	await knex("certificate").insert({
		owner_user_id: 1,
		npmplus_dns_challenge: 1,
		npmplus_dns_provider: "cloudflare",
		npmplus_dns_provider_credentials: "token=a",
	});
	await up(knex, { encrypt });
	await up(knex, { encrypt });
	assert.equal((await knex("npmplus_dns_credential")).length, 1);
	assert.equal((await knex("certificate").first()).npmplus_dns_credential_id, 1);
	await knex.destroy();
});

it("completes a partially applied run", async () => {
	const knex = await setup();
	await knex.schema.createTable("npmplus_dns_credential", (t) => {
		t.increments();
		t.dateTime("created_on").notNull();
		t.dateTime("modified_on").notNull();
		t.integer("owner_user_id").notNull().unsigned();
		t.string("name", 255).notNull();
		t.string("provider", 255).notNull();
		t.text("values").notNull();
		t.unique(["owner_user_id", "name"]);
	});
	await knex.schema.alterTable("certificate", (t) => {
		t.integer("npmplus_dns_credential_id").unsigned().nullable().defaultTo(null);
	});
	await knex("certificate").insert({
		owner_user_id: 1,
		npmplus_dns_challenge: 1,
		npmplus_dns_provider: "cloudflare",
		npmplus_dns_provider_credentials: "token=a",
	});
	await up(knex, { encrypt });
	const credentials = await knex("npmplus_dns_credential");
	assert.equal(credentials.length, 1);
	assert.equal((await knex("certificate").first()).npmplus_dns_credential_id, credentials[0].id);
	assert.equal(await knex.schema.hasColumn("certificate", "npmplus_dns_provider_credentials"), false);
	await knex.destroy();
});

const insertCertificates = (knex, rows) =>
	knex("certificate").insert(
		rows.map(([owner, ini]) => ({
			owner_user_id: owner,
			npmplus_dns_challenge: 1,
			npmplus_dns_provider: "cloudflare",
			npmplus_dns_provider_credentials: ini,
		})),
	);

it("groups certificates by their parsed key values, whatever the spelling", async () => {
	const knex = await setup();
	await insertCertificates(knex, [
		[1, "dns_cloudflare_api_token = abc\n"],
		[1, "# comment\r\ndns_cloudflare_api_token='abc' # inline\r\n"],
		[1, '; x\n\ndns_cloudflare_api_token="abc"\n'],
		[1, "dns_cloudflare_api_token = def\n"],
		[2, "dns_cloudflare_api_token = abc\n"],
	]);
	await up(knex, { encrypt });

	const credentials = await knex("npmplus_dns_credential").orderBy("id");
	assert.deepEqual(
		credentials.map(({ owner_user_id, values }) => ({ owner_user_id, values })),
		[
			{ owner_user_id: 1, values: `enc:${JSON.stringify({ ini: "dns_cloudflare_api_token = abc\n" })}` },
			{ owner_user_id: 1, values: `enc:${JSON.stringify({ ini: "dns_cloudflare_api_token = def\n" })}` },
			{ owner_user_id: 2, values: `enc:${JSON.stringify({ ini: "dns_cloudflare_api_token = abc\n" })}` },
		],
	);
	const links = (await knex("certificate").orderBy("id")).map((row) => row.npmplus_dns_credential_id);
	assert.deepEqual(links, [
		credentials[0].id,
		credentials[0].id,
		credentials[0].id,
		credentials[1].id,
		credentials[2].id,
	]);
	await knex.destroy();
});

it("groups two key orders into one credential", async () => {
	const knex = await setup();
	await insertCertificates(knex, [
		[1, "a=1\nb=2"],
		[1, "b=2\na=1"],
	]);
	await up(knex, { encrypt });
	assert.equal((await knex("npmplus_dns_credential")).length, 1);
	await knex.destroy();
});

it("groups quoted values with a space and # the way the value parser reads them", async () => {
	const knex = await setup();
	await insertCertificates(knex, [
		[1, 'token = "a #b"'],
		[1, "token = 'a #b'"],
		[1, "token = a #b"],
	]);
	await up(knex, { encrypt });
	const credentials = await knex("npmplus_dns_credential");
	assert.equal(credentials.length, 2);
	const links = (await knex("certificate").orderBy("id")).map((row) => row.npmplus_dns_credential_id);
	assert.deepEqual(links, [credentials[0].id, credentials[0].id, credentials[1].id]);
	await knex.destroy();
});

it("groups a triple-quoted value with the same value unquoted", async () => {
	const knex = await setup();
	await insertCertificates(knex, [
		[1, 'token = """abc"""'],
		[1, "token = abc"],
	]);
	await up(knex, { encrypt });
	assert.equal((await knex("npmplus_dns_credential")).length, 1);
	await knex.destroy();
});

it("cuts an unquoted value at a # with no space before it", async () => {
	const knex = await setup();
	await insertCertificates(knex, [
		[1, "token = abc#def"],
		[1, "token = abc"],
	]);
	await up(knex, { encrypt });
	assert.equal((await knex("npmplus_dns_credential")).length, 1);
	await knex.destroy();
});

it("keeps the last value of a duplicate key", async () => {
	const knex = await setup();
	await insertCertificates(knex, [
		[1, "a=1\na=2"],
		[1, "a=2"],
	]);
	await up(knex, { encrypt });
	assert.equal((await knex("npmplus_dns_credential")).length, 1);
	await knex.destroy();
});
