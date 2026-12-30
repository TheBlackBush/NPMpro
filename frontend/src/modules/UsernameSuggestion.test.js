import assert from "node:assert/strict";
import { test as it } from "node:test";
import { suggestUsername, suggestUsernames, takenUsernames, usernameRows } from "./UsernameSuggestion.js";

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

it("the own username of the edited user does not count as taken", () => {
	const users = [
		{ id: 1, npmproUsername: "john" },
		{ id: 2, npmproUsername: "jane" },
		{ id: 3, npmproUsername: null },
	];
	assert.deepEqual(takenUsernames(users), ["john", "jane"]);
	assert.deepEqual(takenUsernames(users, 1), ["jane"]);
	assert.equal(suggestUsername("john@example.com", takenUsernames(users, 1)), "john");
});

it("a row whose save was tried stays until its user has a username or is gone", () => {
	const john = { id: 2, email: "john@example.com", npmproUsername: null };
	const jane = { id: 3, email: "jane@example.com", npmproUsername: null };
	const error = new Error("in use");
	const kept = new Map([[2, { suggestion: "john", error }]]);
	const shown = (users, held = kept) =>
		usernameRows(users, held).map((row) => [row.user.id, row.suggestion, row.error]);
	assert.deepEqual(shown([john, jane], new Map()), [
		[2, "john", undefined],
		[3, "jane", undefined],
	]);
	// the refused name is taken by now: the row and its error stay, in the order of the users
	const other = { id: 4, email: "x@example.com", npmproUsername: "john" };
	assert.deepEqual(shown([john, jane, other]), [
		[2, "john", error],
		[3, "jane", undefined],
	]);
	assert.deepEqual(shown([{ ...john, npmproUsername: "johnny" }, jane]), [[3, "jane", undefined]]);
	assert.deepEqual(shown([jane]), [[3, "jane", undefined]]);
});
