import assert from "node:assert/strict";
import { it } from "node:test";
import { lockedListItems } from "./LockedLists.js";

it("joins the users of each list and keys the rows by id", () => {
	assert.deepEqual(
		lockedListItems([
			{ id: 3, name: "Office", users: ["dan", "eve"] },
			{ id: 4, name: "Guests", users: ["sam"] },
		]),
		[
			{ key: 3, name: "Office", users: "dan, eve" },
			{ key: 4, name: "Guests", users: "sam" },
		],
	);
});

it("gives no rows when the answer has none", () => {
	assert.deepEqual(lockedListItems([]), []);
	assert.deepEqual(lockedListItems(undefined), []);
});
