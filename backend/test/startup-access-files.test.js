import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, it } from "node:test";
import bcrypt from "bcryptjs";
import { startApi } from "./support/api.js";
import { created } from "./support/hosts.js";

const CLEAR_LINE = "bob:bobpass\n";
const BOB = [{ username: "bob", password: "first-pass-1" }];
const HASH_LINE = /^bob:\$2[aby]\$\d{2}\$/u;

let api;
let admin;
const startAgain = async (regenerateAll) => {
	process.env.REGENERATE_ALL = String(regenerateAll);
	const { prepareApp } = await import("../startup.js");
	await prepareApp({ background: false });
};

// a single-list file saved before the update from a clear text row, the row hashed since by the migration
const clearFileList = async (name) => {
	const list = await created(await admin.post("/nginx/access-lists", { name, items: BOB }), "list");
	const hash = await bcrypt.hash("bobpass", 5);
	await api.db("access_list_auth").where({ access_list_id: list.id }).update({ password: hash });
	await writeFile(path.join(api.root, `data/access/${list.id}`), CLEAR_LINE);
	return `data/access/${list.id}`;
};

before(async () => {
	api = await startApi({ env: { ENV_SHA512SUM: "access-sha" } });
	admin = await api.admin();
});
after(() => api?.stop());

it("a start without REGENERATE_ALL leaves the access list files as they are", async () => {
	const file = await clearFileList("kept list");
	await startAgain(false);
	assert.equal(await api.read(file), CLEAR_LINE);
});

it("a start with REGENERATE_ALL rewrites a clear text access list file from the hashed row", async () => {
	const file = await clearFileList("rebuilt list");
	await startAgain(true);
	assert.match(await api.read(file), HASH_LINE);
});

it("an access list file that cannot be rebuilt does not stop the start", async () => {
	const list = await created(await admin.post("/nginx/access-lists", { name: "broken list", items: BOB }), "list");
	await rm(path.join(api.root, `data/access/${list.id}`), { force: true });
	await mkdir(path.join(api.root, `data/access/${list.id}`));
	await rm(path.join(api.root, "data/npmpro/env.sha512sum"), { force: true });
	await startAgain(true);
	assert.equal(await api.read("data/npmpro/env.sha512sum"), "access-sha");
});
