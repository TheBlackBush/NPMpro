import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { craftBackup } from "./backup-craft.js";

// The lists of allowed proxy hosts (user_permission.meta) in a merge and in a restore of a damaged backup, through the
// real API. Runs on SQLite (api-allowed-hosts-backup.test.js), Postgres and MySQL (servers-*.test.js): only there a
// text that is not JSON fails an insert. Pass the live values through ctx. Restores replace users: keep it the last
// suite.
const PROXY = "/nginx/proxy-hosts";
const LEVELS = { visibility: "user", proxy_hosts: "manage", access_lists: "view", certificates: "view" };
const BOTH = ["users", "proxy_hosts"];
const OCTET = { "content-type": "application/octet-stream" };
let counter = 0;

const ok = (answer) => {
	// a helper, not a test: it throws instead of asserting
	if (answer.status >= 300) throw new Error(`answered ${answer.status}: ${answer.text}`);
	return answer.body;
};

const restoreListTests = (ctx) => {
	const host = async () => {
		counter += 1;
		return ok(
			await ctx.admin.post(PROXY, {
				domain_names: [`restore-list${counter}.example.com`],
				forward_scheme: "http",
				forward_host: "10.0.0.1",
				forward_port: 80,
			}),
		);
	};
	const setMeta = (userId, meta) => ctx.api.db("user_permission").where({ user_id: userId }).update({ meta });
	const setList = (userId, ids) => setMeta(userId, JSON.stringify({ proxy_host_ids: ids }));
	const listOf = async (userId) => {
		const row = await ctx.api.db("user_permission").where({ user_id: userId }).first();
		const meta = typeof row.meta === "string" ? JSON.parse(row.meta) : (row.meta ?? {});
		return meta.proxy_host_ids ?? [];
	};
	const userWith = async (ids) => {
		const user = await ctx.api.limited(LEVELS);
		await setList(user.user.id, ids);
		return user;
	};
	const keep = async (types) =>
		ok(await ctx.admin.post("/backups", { types, secrets: false, keep: true })).entry.name;
	const merge = async (name, types, choices = {}) => {
		const { token } = ok(await ctx.admin.post(`/backups/${name}/inspect`, {}));
		const body = { mode: "merge", types, choices };
		const plan = ok(await ctx.admin.post(`/backups/restore/${token}/plan`, body));
		return ok(await ctx.admin.post(`/backups/restore/${token}`, { ...body, plan_hash: plan.hash }));
	};
	const idOfDomain = async (domain) => {
		const rows = await ctx.api.db("proxy_host").select("id", "domain_names");
		return rows.find((row) => String(row.domain_names).includes(domain)).id;
	};

	it("a merge that replaces a user takes the list of the backup, mapped to the new host ids", async () => {
		const [one, other] = [await host(), await host()];
		const user = await userWith([one.id]);
		const name = await keep(BOTH);
		// the host of the list is gone here, so the merge adds it again under a new id
		ok(await ctx.admin.delete(`${PROXY}/${one.id}`));
		await setList(user.user.id, [other.id]);
		await merge(name, BOTH, { [`users:${user.user.id}`]: "replace" });
		const added = await idOfDomain(one.domain_names[0]);
		assert.notEqual(added, one.id);
		assert.deepEqual(await listOf(user.user.id), [added]);
	});

	it("a merge that replaces hosts whose ids are swapped: each list follows the host, not the id", async () => {
		const [first, second] = [await host(), await host()];
		const user = await userWith([first.id]);
		const name = await keep(BOTH);
		const table = () => ctx.api.db("proxy_host");
		await table().where({ id: first.id }).update({ id: 900_001 });
		await table().where({ id: second.id }).update({ id: first.id });
		await table().where({ id: 900_001 }).update({ id: second.id });
		await setList(user.user.id, [first.id]);
		await merge(name, BOTH, {
			[`users:${user.user.id}`]: "replace",
			[`proxy_hosts:${first.id}`]: "replace",
			[`proxy_hosts:${second.id}`]: "replace",
		});
		// the instance row of the first host now has the id of the second one
		assert.equal(await idOfDomain(first.domain_names[0]), second.id);
		assert.deepEqual(await listOf(user.user.id), [second.id]);
	});

	it("a merge of users only adds the user with an empty list and leaves the lists of others", async () => {
		const one = await host();
		const [kept, gone] = [await userWith([one.id]), await userWith([one.id])];
		const name = await keep(BOTH);
		ok(await ctx.admin.delete(`/users/${gone.user.id}`));
		await merge(name, ["users"]);
		const added = await ctx.api.db("user").where({ email: gone.user.email }).first("id");
		assert.ok(added, "the user is added");
		assert.deepEqual(await listOf(added.id), []);
		assert.deepEqual(await listOf(kept.user.id), [one.id]);
	});

	it("a restore of damaged, over-long and wrong-type lists stores them empty", async () => {
		const one = await host();
		const users = [await userWith([one.id]), await userWith([one.id]), await userWith([one.id])];
		const name = await keep(BOTH);
		const damaged = [
			"{not json",
			JSON.stringify({ proxy_host_ids: Array.from({ length: 20_000 }, (_, index) => index + 1) }),
			JSON.stringify({ proxy_host_ids: ["x", -1] }),
		];
		const dir = await mkdtemp(path.join(os.tmpdir(), "list-restore-"));
		try {
			const raw = await ctx.admin.get(`/backups/${name}`);
			assert.equal(raw.status, 200, raw.text);
			const source = path.join(dir, "backup.npmpro");
			await writeFile(source, raw.bytes);
			const crafted = await craftBackup(source, path.join(dir, "crafted.npmpro"), async ({ data, writeData }) => {
				const found = await data("users");
				counter += 1;
				for (const [index, user] of users.entries()) {
					for (const row of found.user_permission) {
						if (Number(row.user_id) === Number(user.user.id)) row.meta = damaged[index];
					}
				}
				await writeData("users", found);
			});
			const uploaded = await ctx.admin.send(
				"POST",
				`/backups/upload?name=npmpro-backup-crafted-2026010${(counter % 9) + 1}-000000.npmpro`,
				{ form: await readFile(crafted), headers: OCTET },
			);
			assert.equal(uploaded.status, 200, uploaded.text);
			const { token } = ok(await ctx.admin.post(`/backups/${uploaded.body.entry.name}/inspect`, {}));
			const done = await ctx.admin.post(`/backups/restore/${token}`, { types: BOTH, confirm: true });
			assert.equal(done.status, 200, done.text);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
		for (const user of users) assert.deepEqual(await listOf(user.user.id), []);
	});
};

export { restoreListTests };
