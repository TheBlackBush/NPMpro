import assert from "node:assert/strict";
import { it } from "node:test";
import { generateApiToken } from "../../lib/api-token.js";
import { newAdmin } from "./auth.js";

// The allowed proxy hosts of a user (user_permission.meta) through the real API, on each database engine. Runs on
// SQLite (api-allowed-hosts.test.js), Postgres and MySQL (servers-*.test.js). Pass the live values through ctx.
const PROXY = "/nginx/proxy-hosts";
const LEVELS = { visibility: "user", proxy_hosts: "manage", access_lists: "manage", certificates: "manage" };
const LIST_IN_ANSWER = /proxy_host_ids|"meta"/u;
let counter = 0;

const ok = (answer) => {
	// a helper, not a test: it throws instead of asserting
	if (answer.status >= 300) throw new Error(`answered ${answer.status}: ${answer.text}`);
	return answer.body;
};
const name = () => {
	counter += 1;
	return `allowed${counter}.example.com`;
};
const bodyOf = (overrides = {}) => ({
	domain_names: [name()],
	forward_scheme: "http",
	forward_host: "10.0.0.1",
	forward_port: 80,
	...overrides,
});
// the fields the window sends: everything the host has and the save schema takes
const ids = (rows) => rows.map((row) => row.id).sort((a, b) => a - b);

const allowedHostTests = (ctx) => {
	const host = async (overrides) => ok(await ctx.admin.post(PROXY, bodyOf(overrides)));
	const allow = async (user, hostIds, extra = {}) =>
		ok(await ctx.admin.put(`/users/${user.user.id}/permissions`, { ...extra, meta: { proxy_host_ids: hostIds } }));
	const storedList = async (user) => {
		const row = await ctx.api.db("user_permission").where({ user_id: user.user.id }).first();
		return typeof row.meta === "string" ? JSON.parse(row.meta) : row.meta;
	};
	const token = async (userId, levels) => {
		const made = generateApiToken();
		await ctx.api.db("npmpro_api_token").insert({
			user_id: userId,
			name: `allowed ${made.lookupId}`,
			lookup_id: made.lookupId,
			secret_hash: made.secretHash,
			created_on: Math.floor(Date.now() / 1000),
			expires_on: Math.floor(Date.now() / 1000) + 3600,
			visibility: "user",
			proxy_hosts: "hidden",
			redirection_hosts: "hidden",
			dead_hosts: "hidden",
			streams: "hidden",
			access_lists: "hidden",
			certificates: "hidden",
			is_admin: false,
			allow_delete: true,
			...levels,
		});
		const headers = { authorization: `Bearer ${made.token}` };
		const client = ctx.api.client();
		return {
			get: (url) => client.get(url, { headers }),
			put: (url, body) => client.put(url, body, { headers }),
			post: (url, body) => client.post(url, body, { headers }),
		};
	};

	it("an allowed host is in the list, the window, the counts and every action; another stays 404", async () => {
		const user = await ctx.api.limited(LEVELS);
		const [one, two] = [await host(), await host()];
		assert.deepEqual((await user.get(PROXY)).body, []);
		assert.equal((await user.get(`${PROXY}/${one.id}`)).status, 404);
		await allow(user, [one.id]);
		assert.deepEqual(ids(ok(await user.get(PROXY))), [one.id]);
		assert.deepEqual(ids(ok(await user.get(`${PROXY}?query=${one.domain_names[0]}`))), [one.id]);
		assert.deepEqual(ok(await user.get(`${PROXY}?query=${two.domain_names[0]}`)), []);
		assert.equal(ok(await user.get("/reports/hosts")).proxy, 1);
		assert.equal(ok(await user.get(`${PROXY}/${one.id}`)).id, one.id);
		const saved = ok(await user.put(`${PROXY}/${one.id}`, { npmpro_description: "by the user" }));
		assert.equal(saved.npmpro_description, "by the user");
		assert.equal(saved.owner_user_id, 1);
		assert.equal(ok(await user.post(`${PROXY}/${one.id}/disable`)).enabled, false);
		assert.equal(ok(await user.post(`${PROXY}/${one.id}/enable`)).enabled, true);
		assert.equal(ok(await user.post(`${PROXY}/${one.id}/retry`)).id, one.id);
		for (const answer of [
			await user.get(`${PROXY}/${two.id}`),
			await user.put(`${PROXY}/${two.id}`, { npmpro_description: "x" }),
			await user.post(`${PROXY}/${two.id}/disable`),
			await user.post(`${PROXY}/${two.id}/retry`),
			await user.delete(`${PROXY}/${two.id}`),
		]) {
			assert.equal(answer.status, 404, answer.text);
		}
		await ctx.api.db("proxy_host").whereIn("id", [one.id, two.id]).update({ npmpro_nginx_online: 0 });
		assert.equal(ok(await user.get("/reports/hosts")).errors.proxy, 1);
		const retried = ok(await user.post("/nginx/retry-failed", {}));
		assert.deepEqual(
			[...retried.fixed, ...retried.failed].map((entry) => entry.id),
			[one.id],
		);
		assert.equal((await user.delete(`${PROXY}/${one.id}`)).status, 200);
		assert.deepEqual(await storedList(user), { proxy_host_ids: [] });
	});

	it("a removed host closes with the next request", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		await allow(user, [one.id]);
		assert.equal((await user.get(`${PROXY}/${one.id}`)).status, 200);
		await allow(user, []);
		assert.equal((await user.get(`${PROXY}/${one.id}`)).status, 404);
		assert.equal((await user.put(`${PROXY}/${one.id}`, { npmpro_description: "x" })).status, 404);
		assert.deepEqual((await user.get(PROXY)).body, []);
	});

	it("View Only looks and gets 403 on every write", async () => {
		const user = await ctx.api.limited({ ...LEVELS, proxy_hosts: "view" });
		const one = await host();
		await allow(user, [one.id]);
		assert.equal((await user.get(`${PROXY}/${one.id}`)).status, 200);
		for (const answer of [
			await user.put(`${PROXY}/${one.id}`, { npmpro_description: "x" }),
			await user.post(`${PROXY}/${one.id}/disable`),
			await user.post(`${PROXY}/${one.id}/retry`),
			await user.delete(`${PROXY}/${one.id}`),
		]) {
			assert.equal(answer.status, 403, answer.text);
		}
	});

	it("the list opens no other host type with the same id", async () => {
		const user = await ctx.api.limited({ ...LEVELS, dead_hosts: "manage" });
		const one = await host();
		const dead = ok(await ctx.admin.post("/nginx/dead-hosts", { domain_names: [name()] }));
		await allow(user, [one.id, dead.id]);
		// also a list that holds the id of a 404 host
		await ctx.api
			.db("user_permission")
			.where({ user_id: user.user.id })
			.update({ meta: JSON.stringify({ proxy_host_ids: [one.id, dead.id] }) });
		assert.equal((await user.get(`/nginx/dead-hosts/${dead.id}`)).status, 404);
		assert.deepEqual((await user.get("/nginx/dead-hosts")).body, []);
		assert.equal(ok(await user.get("/reports/hosts")).dead, 0);
	});

	it("a token reaches the allowed hosts, never above its own level or with it hidden", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		const viewer = await token(user.user.id, { proxy_hosts: "view", access_lists: "view", certificates: "view" });
		const blind = await token(user.user.id, { dead_hosts: "manage", certificates: "view" });
		await allow(user, [one.id]);
		assert.deepEqual(ids(ok(await viewer.get(PROXY))), [one.id]);
		assert.equal((await viewer.put(`${PROXY}/${one.id}`, { npmpro_description: "x" })).status, 403);
		assert.equal((await blind.get(PROXY)).status, 403);
		assert.equal(ok(await blind.get("/reports/hosts")).proxy, 0);
		await allow(user, []);
		assert.equal((await viewer.get(`${PROXY}/${one.id}`)).status, 404);
	});

	it("page export stays with the own hosts", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		await allow(user, [one.id]);
		const exported = await user.post("/backups/export", {
			kind: "proxy_hosts",
			ids: [one.id],
			linked: {},
			secrets: false,
		});
		assert.notEqual(exported.status, 200, exported.text.slice(0, 200));
	});

	it("drops unknown ids and duplicates, keeps the list without meta, empties it with All Items or Hidden", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		await allow(user, [one.id, one.id, 2_000_000_000]);
		assert.deepEqual(await storedList(user), { proxy_host_ids: [one.id] });
		ok(await ctx.admin.put(`/users/${user.user.id}/permissions`, { streams: "view" }));
		assert.deepEqual(await storedList(user), { proxy_host_ids: [one.id] });
		ok(await ctx.admin.put(`/users/${user.user.id}/permissions`, { visibility: "all" }));
		assert.deepEqual(await storedList(user), { proxy_host_ids: [] });
		await allow(user, [one.id], { visibility: "user" });
		ok(await ctx.admin.put(`/users/${user.user.id}/permissions`, { proxy_hosts: "hidden" }));
		assert.deepEqual(await storedList(user), { proxy_host_ids: [] });
		await allow(user, [one.id]);
		assert.deepEqual(await storedList(user), { proxy_host_ids: [] });
		// five refusals per address: every body from an administrator of its own
		for (const meta of [
			{},
			{ proxy_host_ids: "1" },
			{ proxy_host_ids: [0] },
			{ proxy_host_ids: ["x"] },
			{ proxy_host_ids: [1], x: 1 },
			[1],
			null,
			{ proxy_host_ids: [2_147_483_648] },
		]) {
			const strict = await newAdmin(ctx.api, ctx.admin);
			assert.equal(
				(await strict.put(`/users/${user.user.id}/permissions`, { meta })).status,
				400,
				JSON.stringify(meta),
			);
		}
	});

	it("more than 10000 ids answer 400, and ids sent with All Items store an empty list", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		const tooMany = Array.from({ length: 10_001 }, (_, i) => i + 1);
		assert.equal(
			(await ctx.admin.put(`/users/${user.user.id}/permissions`, { meta: { proxy_host_ids: tooMany } })).status,
			400,
		);
		await allow(user, [one.id], { visibility: "all" });
		assert.deepEqual(await storedList(user), { proxy_host_ids: [] });
	});

	it("only administrators see the list", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		await allow(user, [one.id]);
		const seen = ok(await ctx.admin.get(`/users/${user.user.id}?expand=permissions`));
		assert.deepEqual(seen.permissions.meta, { proxy_host_ids: [one.id] });
		for (const answer of [
			await user.get("/users/me?expand=permissions"),
			await user.get(`/users/${user.user.id}?expand=permissions`),
			await (await token(user.user.id, { proxy_hosts: "view" })).get("/users/me?expand=permissions"),
		]) {
			ok(answer);
			assert.equal(LIST_IN_ANSWER.test(answer.text), false);
		}
		const entry = await ctx.api
			.db("audit_log")
			.where({ object_type: "user", object_id: user.user.id })
			.orderBy("id", "desc")
			.first();
		const meta = typeof entry.meta === "string" ? JSON.parse(entry.meta) : entry.meta;
		assert.deepEqual(meta.permissions.meta, { proxy_host_ids: [one.id] });
		assert.equal(
			(await user.put(`/users/${user.user.id}/permissions`, { meta: { proxy_host_ids: [one.id] } })).status,
			403,
		);
	});

	it("a damaged list counts as empty and locks nobody out", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		const own = ok(await user.post(PROXY, bodyOf()));
		const damaged = [
			null,
			"{}",
			'"abc"',
			"[1]",
			"7",
			JSON.stringify({ proxy_host_ids: `${one.id}` }),
			JSON.stringify({ proxy_host_ids: [one.id, "x"] }),
			JSON.stringify({ proxy_host_ids: [one.id, 3_000_000_000] }),
			JSON.stringify({ proxy_host_ids: Array.from({ length: 10_001 }, (_, i) => i + 1) }),
		];
		if (ctx.plainText) damaged.push("{broken", "");
		for (const meta of damaged) {
			await ctx.api.db("user_permission").where({ user_id: user.user.id }).update({ meta });
			assert.deepEqual(ids(ok(await user.get(PROXY))), [own.id], String(meta).slice(0, 40));
			assert.equal((await user.get(`${PROXY}/${one.id}`)).status, 404);
		}
		const many = Array.from({ length: 10_000 }, (_, i) => i + 1_000_000);
		many[0] = one.id;
		await ctx.api
			.db("user_permission")
			.where({ user_id: user.user.id })
			.update({ meta: JSON.stringify({ proxy_host_ids: many }) });
		assert.deepEqual(
			ids(ok(await user.get(PROXY))),
			[one.id, own.id].sort((a, b) => a - b),
		);
	});

	it("the list has no effect for an administrator and works again after the role goes", async () => {
		const user = await ctx.api.limited(LEVELS);
		const one = await host();
		await allow(user, [one.id]);
		const bearer = await token(user.user.id, { proxy_hosts: "view" });
		await ctx.api
			.db("user")
			.where({ id: user.user.id })
			.update({ roles: JSON.stringify(["admin"]) });
		assert.deepEqual(ok(await bearer.get(PROXY)), []);
		assert.deepEqual(await storedList(user), { proxy_host_ids: [one.id] });
		await ctx.api.db("user").where({ id: user.user.id }).update({ roles: "[]" });
		assert.deepEqual(ids(ok(await bearer.get(PROXY))), [one.id]);
	});
};

export { allowedHostTests };
