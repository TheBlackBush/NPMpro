import { after, before, describe } from "node:test";
import knexFactory from "knex";
import { usernameColumnTests } from "./support/username.js";

// 20261227120000_user_username on SQLite; test/user-username-servers.test.js runs the same on Postgres and MySQL
const ctx = {};
describe("Username column on SQLite", () => {
	before(async () => {
		ctx.knex = knexFactory({
			client: "better-sqlite3",
			connection: { filename: ":memory:" },
			useNullAsDefault: true,
		});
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
