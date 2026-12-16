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
};

export { allowedHostTests };
