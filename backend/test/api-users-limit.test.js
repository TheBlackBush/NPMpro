import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { PASSWORD, startApi } from "./support/api.js";

let api;
let admin;

before(async () => {
	api = await startApi();
	admin = await api.admin();
});
after(() => api?.stop());

const from = (ip) => ({ headers: { "x-forwarded-for": ip } });

it("does not lock user management for the administrator when another user is refused from the same address", async () => {
	const user = await api.limited({ visibility: "user" });
	const other = await api.limited({ visibility: "user" });
	const shared = from("203.0.113.10");
	for (let attempt = 1; attempt <= 6; attempt += 1) {
		const refused = await user.put(`/users/${other.user.id}/permissions`, { visibility: "all" }, shared);
		assert.equal(refused.status, 403, `attempt ${attempt}`);
	}
	const allowed = await admin.put(`/users/${other.user.id}/permissions`, { visibility: "all" }, shared);
	assert.equal(allowed.status, 200);
});

it("still limits the sixth wrong current password on the own password change", async () => {
	const user = await api.limited({ visibility: "user" });
	const shared = from("203.0.113.11");
	for (let attempt = 1; attempt <= 5; attempt += 1) {
		const wrong = await user.put(
			"/users/me/auth",
			{ type: "password", current: "not-my-password-1", secret: "a-brand-new-password-7" },
			shared,
		);
		assert.equal(wrong.status, 403, `attempt ${attempt}`);
	}
	const limited = await user.put(
		"/users/me/auth",
		{ type: "password", current: PASSWORD, secret: "a-brand-new-password-7" },
		shared,
	);
	assert.equal(limited.status, 429);
});

it("still limits the sixth wrong code on the own second factor routes", async () => {
	const paths = ["/users/me/mfa/totp/disable", "/users/me/mfa/totp/enable", "/users/me/mfa/backup-codes"];
	for (const path of paths) {
		const user = await api.limited({ visibility: "user" });
		const shared = from(`203.0.113.${20 + paths.indexOf(path)}`);
		for (let attempt = 1; attempt <= 5; attempt += 1) {
			const wrong = await user.post(path, { code: "000000" }, shared);
			assert.ok(wrong.status >= 400 && wrong.status < 429, `${path} attempt ${attempt}: ${wrong.status}`);
		}
		const limited = await user.post(path, { code: "000000" }, shared);
		assert.equal(limited.status, 429, path);
	}
});
