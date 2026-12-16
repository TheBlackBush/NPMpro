import assert from "node:assert/strict";
import { it } from "node:test";

// Which start stores JSON as the log format: only the first one of a new install. Runs through the real start on
// SQLite (api-new-install.test.js), Postgres and MySQL (servers-*.test.js). Pass the live values through ctx.

const start = async () => {
	const { prepareApp } = await import("../../startup.js");
	await prepareApp({ background: false });
};
// a row as read back: MySQL and Postgres return JSON columns parsed and take them as text
const jsonAsText = (row) =>
	Object.fromEntries(
		Object.entries(row).map(([key, value]) => [
			key,
			value && typeof value === "object" && !(value instanceof Date) ? JSON.stringify(value) : value,
		]),
	);

const newInstallTests = (ctx) => {
	const settings = (...ids) => ctx.api.db("setting").whereIn("id", ids);
	// the stored logs settings, null without a row; MySQL and Postgres return the JSON column as an object
	const stored = async () => {
		const row = await settings("logs").first();
		if (!row) return null;
		return typeof row.meta === "string" ? JSON.parse(row.meta) : row.meta;
	};
	const shown = async () => (await ctx.admin.get("/settings/runtime/logs")).body.log_format;

	it("the first start of a new install stores json, and the API shows it unlocked", async () => {
		assert.deepEqual(await stored(), { log_format: "json" });
		const view = (await ctx.admin.get("/settings/runtime/logs")).body;
		assert.equal(view.log_format, "json");
		assert.equal(view.locked.includes("log_format"), false);
		assert.deepEqual(view.shadowed, []);
	});

	it("a later save keeps the row and the format", async () => {
		assert.equal((await ctx.admin.put("/settings/runtime/logs", { log_rotations: 5 })).status, 200);
		assert.deepEqual(await stored(), { log_format: "json", log_rotations: 5 });
	});

	it("an install with its default settings stays classic, with no logs row and with one that names no format", async () => {
		await settings("logs").delete();
		await start();
		assert.equal(await stored(), null);
		assert.equal(await shown(), "classic");

		assert.equal((await ctx.admin.put("/settings/runtime/logs", { log_rotations: 4 })).status, 200);
		await settings("default-site").delete();
		await start();
		assert.deepEqual(await stored(), { log_rotations: 4 });
		assert.equal(await shown(), "classic");
	});

	it("a database with a user but no default settings (an old import) stays classic", async () => {
		await settings("default-site", "logs").delete();
		await start();
		assert.equal(await stored(), null);
		assert.equal(await shown(), "classic");
	});

	it("NGINX_LOG_FORMAT on the first start: classic stores nothing, json stores json", async () => {
		const { storeNewInstallLogFormat } = await import("../../internal/new-install.js");
		const users = await ctx.api.db("user");
		try {
			await ctx.api.db("user").delete();
			await settings("default-site", "logs").delete();
			process.env.NGINX_LOG_FORMAT = "classic";
			assert.equal(await storeNewInstallLogFormat(), false);
			assert.equal(await stored(), null);
			process.env.NGINX_LOG_FORMAT = "json";
			assert.equal(await storeNewInstallLogFormat(), true);
			assert.deepEqual(await stored(), { log_format: "json" });
		} finally {
			delete process.env.NGINX_LOG_FORMAT;
			await ctx.api.db("user").insert(users.map(jsonAsText));
			await start();
		}
	});
};

export { newInstallTests };
