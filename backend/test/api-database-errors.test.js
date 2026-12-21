import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

let api;
let admin;

before(async () => {
	api = await startApi();
	admin = await api.admin();
});
after(() => api.stop());

// SQLite's own page limit gives the real "database or disk is full" error (SQLITE_FULL) once the free pages are used
const insertBlob = async () => {
	try {
		await api.db("filler").insert({ data: Buffer.alloc(65_536) });
		return null;
	} catch (err) {
		return err.code;
	}
};

const fillDatabase = async () => {
	const [{ page_count: pages }] = await api.db.raw("PRAGMA page_count");
	await api.db.raw(`PRAGMA max_page_count = ${pages + 64}`);
	await api.db.raw("CREATE TABLE filler (data BLOB)");
	let code = null;
	while (code === null) code = await insertBlob();
	return code;
};

it("names a full data folder instead of Internal Error", async () => {
	assert.equal(await fillDatabase(), "SQLITE_FULL");
	let response;
	try {
		response = await admin.put("/settings/landing-pages", {
			pages: { ban: { choice: "custom", html: `<p>${"x".repeat(900_000)}</p>` } },
		});
	} finally {
		await api.db.raw("PRAGMA max_page_count = 1073741823");
		await api.db.raw("DROP TABLE filler");
	}
	assert.equal(response.status, 507);
	assert.equal(response.body.error.message, "The data folder is full: free space and try again");
	assert.equal(response.body.error.message_i18n, "error.data-full");
});
