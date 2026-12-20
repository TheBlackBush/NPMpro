import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { after, before, test as it } from "node:test";
import { fileURLToPath } from "node:url";
import { SESSION_ONLY, sessionOnlyEntry } from "../lib/value-registry.js";
import { adminToken } from "./support/admin-token.js";
import { startApi } from "./support/api.js";

const backendDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const routesDir = join(backendDir, "routes");
// the places that may refuse a token: the routes, their shared middleware and the internal modules
// (names relative to routes/)
const SCANNED = [routesDir, join(backendDir, "lib", "express"), join(backendDir, "internal")];
const callOf = (name) => new RegExp(`\\b${name}\\((?:[^,()]+,\\s*)?"(?<id>[^"]+)"`, "gu");
const USES = {
	sessionOnlyFor: callOf("sessionOnlyFor"),
	refuseTokenChange: callOf("refuseTokenChange"),
	sessionOnlyEntry: callOf("sessionOnlyEntry"),
};
const EXPORT_DEFAULT = /export default/u;
const EXPORTS = /export \{ refuseTokenChange, sessionOnlyFor \}/u;
const BARE_CALL = /\bsessionOnly\(\)/u;

const filesOf = (dir, item) => {
	if (item.isDirectory()) return listFiles(join(dir, item.name));
	return item.name.endsWith(".js") ? [join(dir, item.name)] : [];
};

const listFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((item) => filesOf(dir, item));

const sources = SCANNED.flatMap(listFiles).map((path) => ({
	name: relative(routesDir, path),
	text: readFileSync(path, "utf8"),
}));

const usedIds = (kind) =>
	sources.flatMap(({ name, text }) => [...text.matchAll(USES[kind])].map((match) => ({ name, id: match.groups.id })));

// how an entry is used: a guard or the backup types are read with sessionOnlyEntry; keys alone (no groups) are
// enforced by refuseTokenChange; groups or no keys by sessionOnlyFor; the runtime entry has groups and keys, so both
const kindsOf = (entry) => {
	if (entry.guard === true || entry.types) return ["sessionOnlyEntry"];
	const kinds = [];
	if (entry.groups || !entry.keys) kinds.push("sessionOnlyFor");
	if (entry.keys) kinds.push("refuseTokenChange");
	return kinds;
};

const REFUSED = "API tokens cannot be used for this request";
let api;
let admin;
let token;

before(async () => {
	api = await startApi();
	admin = await api.admin();
	token = await adminToken(api);
	// the first use of a token is audited: do it before a test compares the audit rows
	await token.get("/users/me");
});
after(async () => {
	await api?.stop();
});

it("no route file calls the bare sessionOnly()", () => {
	for (const { name, text } of sources) {
		assert.doesNotMatch(text, BARE_CALL, name);
	}
});

it("every sessionOnlyFor and refuseTokenChange id has a registry entry for that file", () => {
	for (const kind of ["sessionOnlyFor", "refuseTokenChange"]) {
		for (const { name, id } of usedIds(kind)) {
			const entry = sessionOnlyEntry(id);
			assert.ok(entry, `${id} has no registry entry`);
			assert.equal(entry.file, name, id);
			assert.ok(kindsOf(entry).includes(kind), `${id} is not enforced through ${kind}`);
		}
	}
});

it("every registry entry is used exactly once through each call its shape needs", () => {
	for (const entry of SESSION_ONLY) {
		for (const kind of kindsOf(entry)) {
			const count = usedIds(kind).filter(({ id, name }) => id === entry.route && name === entry.file).length;
			assert.equal(count, 1, `${entry.route} used ${count} times through ${kind}`);
		}
	}
});

it("the middleware file exports no bare sessionOnly", () => {
	const text = readFileSync(join(backendDir, "lib", "express", "session-only.js"), "utf8");
	assert.doesNotMatch(text, EXPORT_DEFAULT);
	assert.match(text, EXPORTS);
});

it("POST /database/test and POST /database/move refuse an Administrator token before they run", async () => {
	for (const path of ["/database/test", "/database/move"]) {
		const res = await token.post(path, {});
		assert.equal(res.status, 403, `${path}: ${res.text}`);
		assert.equal(res.body.error.message, REFUSED, path);
		const passed = await admin.post(path, {});
		assert.notEqual(passed.status, 403, `${path}: a session gets past the guard`);
	}
});
