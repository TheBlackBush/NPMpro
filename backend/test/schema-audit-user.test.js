import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";

// components/audit-log-user-object.json is the user object with a nullable email and name (an API token reads them as
// null). allOf cannot relax a type, so it is a copy: this test fails when the user object changes and the copy
// does not.

const read = async (name) => JSON.parse(await readFile(`${import.meta.dirname}/../schema/components/${name}`, "utf8"));

it("the audit log user object is the user object with a nullable email and name", async () => {
	const user = await read("user-object.json");
	const audit = await read("audit-log-user-object.json");
	const expected = structuredClone(user);
	expected.description = audit.description;
	expected.required = user.required.filter((key) => key !== "email" && key !== "name");
	for (const key of ["email", "name"]) {
		const { description, example } = user.properties[key];
		expected.properties[key] = {
			type: ["string", "null"],
			description: `${description}, null for an API token`,
			example,
		};
	}
	assert.deepEqual(audit, expected);
});
