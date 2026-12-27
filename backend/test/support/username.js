import assert from "node:assert/strict";
import { it } from "node:test";
import { Model } from "objection";
import { isUniqueViolation } from "../../lib/database/unique-violation.js";
import { up } from "../../migrations/20261227120000_user_username.js";

/**
 * The column and unique index of 20261227120000_user_username on one engine
 *
 * @param {Object} ctx  { knex, insert }: a database whose user table has no username yet, and insert(email, username?)
 *                      that adds a user (without the column when username is undefined)
 */
const usernameColumnTests = (ctx) => {
	it("adds the nullable column and its unique index, keeps old users without a username, and a rerun is harmless", async () => {
		const { knex, insert } = ctx;
		await insert("old1@example.com");
		await insert("old2@example.com");
		await up(knex);
		await up(knex);
		assert.deepEqual(await knex("user").pluck("npmpro_username"), [null, null]);
		const column = (await knex("user").columnInfo()).npmpro_username;
		assert.equal(column.nullable, true);
		assert.equal(Number(column.maxLength), 32);
	});

	it("finishes a run that stopped between the column and the index", async () => {
		const { knex } = ctx;
		await knex.schema.alterTable("user", (table) =>
			table.dropUnique(["npmpro_username"], "user_npmpro_username_uq"),
		);
		await up(knex);
		await ctx.insert("first@example.com", "first");
		await assert.rejects(ctx.insert("again@example.com", "first"), isUniqueViolation);
	});

	it("refuses the username of another user with a code isUniqueViolation knows, and allows many users without one", async () => {
		const { knex, insert } = ctx;
		await insert("jane@example.com", "jane");
		await assert.rejects(insert("other@example.com", "jane"), isUniqueViolation);
		await insert("none1@example.com", null);
		await insert("none2@example.com", null);
		await assert.rejects(
			knex("user").where({ email: "none1@example.com" }).update({ npmpro_username: "jane" }),
			isUniqueViolation,
		);
		// a write through a model throws a wrapper around the driver's error
		class User extends Model {
			static tableName = "user";
		}
		const wrapped = await User.query(knex)
			.where({ email: "none1@example.com" })
			.patch({ npmpro_username: "jane" })
			.catch((error) => error);
		assert.ok(wrapped.nativeError);
		assert.equal(isUniqueViolation(wrapped), true);
		assert.equal(isUniqueViolation(new Error("other")), false);
		assert.equal(isUniqueViolation(undefined), false);
	});
};

export { usernameColumnTests };
