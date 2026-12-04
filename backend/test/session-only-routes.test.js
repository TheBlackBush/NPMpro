import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test as it } from "node:test";
import { fileURLToPath } from "node:url";
import { SESSION_ONLY, sessionOnlyEntry } from "../lib/value-registry.js";

const routesDir = join(dirname(fileURLToPath(import.meta.url)), "..", "routes");
const ID_CALL = /sessionOnlyFor\("(?<id>[^"]+)"\)/gu;
const BARE_CALL = /\bsessionOnly\(\)/u;

const filesOf = (dir, item) => {
	if (item.isDirectory()) return listFiles(join(dir, item.name));
	return item.name.endsWith(".js") ? [join(dir, item.name)] : [];
};

const listFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((item) => filesOf(dir, item));

const sources = listFiles(routesDir).map((path) => ({
	name: relative(routesDir, path),
	text: readFileSync(path, "utf8"),
}));

const usedIds = sources.flatMap(({ name, text }) =>
	[...text.matchAll(ID_CALL)].map((match) => ({ name, id: match.groups.id })),
);

it("no route file calls the bare sessionOnly()", () => {
	for (const { name, text } of sources) {
		assert.doesNotMatch(text, BARE_CALL, name);
	}
});

it("every sessionOnlyFor id has a registry entry for that file", () => {
	for (const { name, id } of usedIds) {
		const entry = sessionOnlyEntry(id);
		assert.ok(entry, `${id} has no registry entry`);
		assert.equal(entry.file, name, id);
	}
});

it("every registry entry is used exactly once in the route files", () => {
	for (const entry of SESSION_ONLY) {
		const count = usedIds.filter(({ id }) => id === entry.route).length;
		assert.equal(count, 1, `${entry.route} used ${count} times`);
	}
});
