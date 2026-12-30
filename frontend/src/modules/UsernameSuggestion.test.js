import assert from "node:assert/strict";
import { test as it } from "node:test";
import { suggestUsername, suggestUsernames } from "./UsernameSuggestion.js";

it("the part before the @ when it is a valid, free username", () => {
	for (const [email, wanted] of [
		["John.Doe@example.com", "john.doe"],
		["a@example.com", null],
		["john+npm@example.com", null],
		["@example.com", null],
		["", null],
		[undefined, null],
	]) {
		assert.equal(suggestUsername(email), wanted, String(email));
	}
	assert.equal(suggestUsername("john@example.com", ["John"]), null);
	assert.equal(suggestUsername("john@example.com", [null, "jane"]), "john");
});

it("users with a username are left alone and a shared name goes to nobody", () => {
	const users = [
		{ id: 1, email: "admin@example.com", npmproUsername: "admin" },
		{ id: 2, email: "john@example.com", npmproUsername: null },
		{ id: 3, email: "john@example.org", npmproUsername: "" },
		{ id: 4, email: "admin@example.org", npmproUsername: null },
		{ id: 5, email: "jane@example.com", npmproUsername: null },
	];
	assert.deepEqual(
		suggestUsernames(users).map(({ user, suggestion }) => [user.id, suggestion]),
		[[5, "jane"]],
	);
});
