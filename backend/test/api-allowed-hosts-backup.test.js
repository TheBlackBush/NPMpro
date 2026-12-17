import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { restoreListTests } from "./support/allowed-hosts-restore.js";
import { startApi } from "./support/api.js";

// The lists of allowed proxy hosts in a restore, a merge and a rollback: a list never points at another host than the
// administrator chose

const PROXY = "/nginx/proxy-hosts";
const LEVELS = { visibility: "user", proxy_hosts: "manage", access_lists: "view", certificates: "view" };
let api;
let admin;
const ctx = {};
let count = 0;

before(async () => {
	api = await startApi();
	admin = await api.admin();
	ctx.api = api;
	ctx.admin = admin;
});
after(() => api?.stop());

const ok = (answer) => {
	// a helper, not a test: it throws instead of asserting
	if (answer.status >= 300) throw new Error(`answered ${answer.status}: ${answer.text}`);
	return answer.body;
};
const host = async (session = admin) => {
	count += 1;
	return ok(
		await session.post(PROXY, {
			domain_names: [`list${count}.example.com`],
			forward_scheme: "http",
			forward_host: "10.0.0.1",
			forward_port: 80,
		}),
	);
};
const setList = (userId, ids) =>
	api
		.db("user_permission")
		.where({ user_id: userId })
		.update({ meta: JSON.stringify({ proxy_host_ids: ids }) });
const listOf = async (userId) => {
	const row = await api.db("user_permission").where({ user_id: userId }).first();
	return JSON.parse(row.meta ?? "{}").proxy_host_ids ?? [];
};
const userWith = async (ids) => {
	const user = await api.limited(LEVELS);
	await setList(user.user.id, ids);
	return user;
};
const keep = async (types) => ok(await admin.post("/backups", { types, secrets: false, keep: true })).entry;
const restore = async (entry, types, extra = {}) => {
	const { token } = ok(await admin.post(`/backups/${entry.name}/inspect`, {}));
	return await admin.post(`/backups/restore/${token}`, { types, confirm: true, ...extra });
};
const BOTH = ["users", "proxy_hosts"];

it("users and proxy hosts together: the lists stay, ids of hosts the backup does not hold are dropped", async () => {
	const [one, gone] = [await host(), await host()];
	const user = await userWith([one.id, gone.id]);
	// the list of the backup names a host that is not in it
	await api.db("proxy_host").where({ id: gone.id }).del();
	const entry = await keep(BOTH);
	await setList(user.user.id, []);
	const done = ok(await restore(entry, BOTH));
	assert.deepEqual(await listOf(user.user.id), [one.id]);
	assert.equal(done.changedHostLists, 1);
});

it("users and proxy hosts together: the restoring administrator's own list is emptied", async () => {
	const one = await host();
	const adminId = ok(await admin.get("/users/me")).id;
	const entry = await keep(BOTH);
	// their kept row belongs to the hosts from before, so the id may mean another host now
	await setList(adminId, [one.id]);
	ok(await restore(entry, BOTH));
	assert.equal((await admin.get(`${PROXY}/${one.id}`)).status, 200);
	assert.deepEqual(await listOf(adminId), []);
});

it("only users, or only proxy hosts: the lists are emptied and the result counts the users", async () => {
	const one = await host();
	const user = await userWith([one.id]);
	const adminId = ok(await admin.get("/users/me")).id;
	// the lists of the other tests do not count
	await api.db("user_permission").whereNotIn("user_id", [adminId, user.user.id]).update({ meta: null });
	const entry = await keep(BOTH);
	await setList(adminId, [one.id]);
	assert.equal(ok(await restore(entry, ["users"])).changedHostLists, 1);
	assert.deepEqual(await listOf(user.user.id), []);
	// the restoring administrator's own row belongs to the hosts that stayed
	assert.deepEqual(await listOf(adminId), [one.id]);
	await setList(user.user.id, [one.id]);
	assert.equal(ok(await restore(entry, ["proxy_hosts"])).changedHostLists, 2);
	assert.deepEqual(await listOf(user.user.id), []);
	assert.deepEqual(await listOf(adminId), []);
	// other types leave the lists alone
	await setList(user.user.id, [one.id]);
	const settings = await keep(["settings_landing_pages"]);
	assert.equal(ok(await restore(settings, ["settings_landing_pages"])).changedHostLists, 0);
	assert.deepEqual(await listOf(user.user.id), [one.id]);
});

it("a failed restore of the proxy hosts puts every list back", async () => {
	const one = await host();
	const user = await userWith([one.id]);
	const entry = await keep(["proxy_hosts"]);
	api.outside.control.failNext = "boom";
	const failed = await restore(entry, ["proxy_hosts"]);
	assert.notEqual(failed.status, 200, failed.text);
	assert.deepEqual(await listOf(user.user.id), [one.id]);
	assert.equal((await user.get(`${PROXY}/${one.id}`)).status, 200);
});

it("a merge maps the list to the new ids: never another host with an old id, never a skipped host", async () => {
	const [one, skipped] = [await host(), await host()];
	const bystander = await userWith([one.id]);
	const user = await userWith([one.id, skipped.id]);
	const entry = await keep(BOTH);
	const email = user.user.email;
	assert.equal((await admin.delete(`/users/${user.user.id}`)).status, 200);
	// the other host stays, so the merge skips it (its name is in use)
	assert.equal((await admin.delete(`${PROXY}/${one.id}`)).status, 200);
	// another host takes the old id
	const other = await host();
	await api.db("proxy_host").where({ id: other.id }).update({ id: one.id });
	await setList(bystander.user.id, [one.id]);
	const { token } = ok(await admin.post(`/backups/${entry.name}/inspect`, {}));
	const body = { mode: "merge", types: BOTH };
	const plan = ok(await admin.post(`/backups/restore/${token}/plan`, body));
	ok(await admin.post(`/backups/restore/${token}`, { ...body, plan_hash: plan.hash }));
	const merged = await api.db("user").where({ email }).first("id");
	const hosts = await api.db("proxy_host").select("id", "domain_names");
	const added = hosts.find((row) => row.domain_names.includes(one.domain_names[0]));
	assert.notEqual(added.id, one.id);
	assert.deepEqual(await listOf(merged.id), [added.id]);
	assert.deepEqual(await listOf(bystander.user.id), [one.id]);
});

it("a failed page import of a user puts the lists of everybody back", async () => {
	const one = await host();
	const user = await userWith([one.id]);
	const own = await host(user);
	const exported = ok(
		await user.post("/backups/export", { kind: "proxy_hosts", ids: [own.id], linked: {}, secrets: false }),
	);
	const file = await user.get(`/backups/pending/${exported.pending}`);
	assert.equal(file.status, 200, file.text);
	ok(await user.delete(`${PROXY}/${own.id}`));
	const imported = ok(
		await user.send("POST", "/backups/import?kind=proxy_hosts", {
			form: file.bytes,
			headers: { "content-type": "application/octet-stream" },
		}),
	);
	const { token } = ok(await user.post(`/backups/import/${imported.id}/open`, {}));
	const body = { mode: "merge", types: ["proxy_hosts"] };
	const plan = ok(await user.post(`/backups/restore/${token}/plan`, body));
	api.outside.control.failNext = "boom";
	const failed = await user.post(`/backups/restore/${token}`, { ...body, plan_hash: plan.hash });
	assert.notEqual(failed.status, 200, failed.text);
	assert.deepEqual(await listOf(user.user.id), [one.id]);
});

restoreListTests(ctx);
