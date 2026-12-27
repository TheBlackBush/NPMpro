import { after, before, describe } from "node:test";
import knexFactory from "knex";
import { ENGINES, resetEngine } from "./support/servers.js";
import { usernameColumnTests } from "./support/username.js";

// 20261227120000_user_username on the real database servers. A file of its own (see oidc-identity-servers.test.js).
for (const [name, label] of [
	["postgres", "Postgres"],
	["mysql", "MySQL"],
]) {
	const engine = ENGINES[name];
	const ctx = {};
	describe(`Username column on ${label}`, { skip: engine.skip, timeout: 120_000 }, () => {
		before(async () => {
			await resetEngine(name);
			ctx.knex = knexFactory({ client: engine.client, connection: engine.connection() });
			await ctx.knex.schema.createTable("user", (table) => {
				table.increments().primary();
				table.string("email").notNull();
			});
			ctx.insert = (email, username) =>
				ctx.knex("user").insert(username === undefined ? { email } : { email, npmpro_username: username });
		});
		after(() => ctx.knex?.destroy());

		usernameColumnTests(ctx);
	});
}
