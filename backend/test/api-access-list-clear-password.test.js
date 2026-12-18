import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

const HTPASSWD_LINE = /^bob:\$(?:2[aby]?|apr1)\$/u;

let api;
let admin;
before(async () => {
	api = await startApi({});
	admin = await api.admin();
});
after(() => api?.stop());

it("DB-1: a list row with a clear text password (as nginx-proxy-manager stores it) is written as clear text on the next save", async () => {
	const list = await admin.post("/nginx/access-lists", {
		name: "npm list",
		items: [{ username: "bob", password: "first-pass-1" }],
	});
	assert.equal(list.status, 201, list.text);
	// what nginx-proxy-manager leaves in the table: the password itself
	await api.db("access_list_auth").where({ access_list_id: list.body.id }).update({ password: "bobpass" });
	const saved = await admin.put(`/nginx/access-lists/${list.body.id}`, { name: "npm list renamed" });
	assert.equal(saved.status, 200, saved.text);
	const file = await readFile(path.join(api.root, `data/access/${list.body.id}`), "utf8");
	assert.match(file, HTPASSWD_LINE, `htpasswd line is ${JSON.stringify(file)}`);
});
