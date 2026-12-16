import assert from "node:assert/strict";
import { it } from "node:test";

// Which start stores JSON as the log format: only the first one of a new install. Runs through the real start on
// SQLite (api-new-install.test.js), Postgres and MySQL (servers-*.test.js, before any other test adds a host). Pass
// the live values through ctx.

const start = async () => {
	const { prepareApp } = await import("../../startup.js");
	await prepareApp({ background: false });
};
const proxy = (name) => ({ domain_names: [name], forward_scheme: "http", forward_host: "10.0.0.1", forward_port: 80 });
const HOSTS = [
	["/nginx/proxy-hosts", proxy("new-install.example.com")],
	["/nginx/redirection-hosts", { domain_names: ["new-install.example.com"], forward_domain_name: "example.com" }],
	["/nginx/dead-hosts", { domain_names: ["new-install.example.com"] }],
	[
		"/nginx/streams",
		{ incoming_port: "9100", forwarding_host: "10.0.0.1", forwarding_port: "9100", tcp_forwarding: true },
	],
];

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

	for (const [route, body] of HOSTS) {
		it(`a database without default settings but with a host stays classic: ${route}`, async () => {
			const host = await ctx.admin.post(route, body);
			assert.equal(host.status, 201, host.text);
			await settings("default-site", "logs").delete();
			await start();
			assert.equal(await stored(), null);
			assert.equal(await shown(), "classic");
			assert.equal((await ctx.admin.delete(`${route}/${host.body.id}`)).status, 200);
		});
	}

	it("NGINX_LOG_FORMAT on the first start: classic stores nothing, json stores json", async () => {
		try {
			process.env.NGINX_LOG_FORMAT = "classic";
			await settings("default-site", "logs").delete();
			await start();
			assert.equal(await stored(), null);
			process.env.NGINX_LOG_FORMAT = "json";
			await settings("default-site", "logs").delete();
			await start();
			assert.deepEqual(await stored(), { log_format: "json" });
		} finally {
			delete process.env.NGINX_LOG_FORMAT;
		}
	});
};

export { newInstallTests };
