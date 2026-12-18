// the access lists a restore or merge left with a user without a password, as the rows of the result window
const lockedListItems = (lists = []) =>
	lists.map((list) => ({ key: list.id, name: list.name, users: list.users.join(", ") }));

export { lockedListItems };
