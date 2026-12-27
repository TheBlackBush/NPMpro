import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { PASSWORD, startApi } from "./support/api.js";

// POST /backups/restore/{token} with usernames: both modes name the users who came back without theirs

const EMAIL = "taken@example.com";
const TAKEN = "zzclash";

let api;
let admin;
let adminId;

before(async () => {
	api = await startApi();
	admin = await api.admin();
	adminId = (await api.db("user").where({ email: "admin@example.com" }).first("id")).id;
});
after(() => api?.stop());

const ok = (response) => {
	if (response.status >= 300) throw new Error(response.text);
	return response.body;
};

// a backup of a user whose username the administrator has when it comes back
const comeBack = async (mode) => {
	await api.db("user").whereNot({ id: adminId }).del();
	await api.db("auth").whereNot({ user_id: adminId }).del();
	await api.db("user_permission").whereNot({ user_id: adminId }).del();
	await api.db("user").where({ id: adminId }).update({ npmpro_username: null });
	const user = ok(
		await admin.post("/users", {
			name: "Taken",
			email: EMAIL,
			npmpro_username: TAKEN,
			roles: [],
			auth: { type: "password", secret: PASSWORD },
		}),
	);
	const { entry } = ok(await admin.post("/backups", { types: ["users"], secrets: false, keep: true }));
	// after the backup the name moves to the administrator
	await api.db("user").where({ id: user.id }).update({ npmpro_username: null });
	await api.db("user").where({ id: adminId }).update({ npmpro_username: TAKEN });
	const { token } = ok(await admin.post(`/backups/${entry.name}/inspect`, {}));
	let body = { types: ["users"], confirm: true };
	if (mode === "merge") {
		const choices = { [`users:${user.id}`]: "replace" };
		const plan = ok(await admin.post(`/backups/restore/${token}/plan`, { mode, types: ["users"], choices }));
		body = { mode, types: ["users"], choices, plan_hash: plan.hash };
	}
	const done = await admin.post(`/backups/restore/${token}`, body);
	const action = mode === "merge" ? "merged" : "restored";
	const audit = await api.db("audit_log").where({ object_type: "backup", action }).first("meta");
	return { id: user.id, done, meta: audit?.meta };
};

for (const mode of ["replace", "merge"]) {
	it(`answers a ${mode} with the user whose username is taken, and audits the count`, async () => {
		const { id, done, meta } = await comeBack(mode);
		assert.deepEqual(ok(done).droppedUsernames, [{ id, email: EMAIL, name: "Taken" }]);
		assert.equal(done.text.includes(TAKEN), false);
		assert.equal(JSON.parse(meta).dropped_usernames, 1);
		assert.equal(meta.includes(TAKEN), false);
	});
}
