import assert from "node:assert/strict";
import { after, before, it, mock } from "node:test";
import { startApi } from "./support/api.js";

const FAILED_UPDATE = /update `user` set .* - boom/u;
const VALUES = /secretname|changed\.value|logged\.value/u;

let api;
let admin;

before(async () => {
	api = await startApi();
	admin = await api.admin();
});
after(() => api.stop());

// knex writes the failed statement into the error message; the values must not come with it into the log
it("logs a failed write without the values it was saving", async () => {
	const created = await admin.post("/users", { name: "Logged", email: "logged.value@example.com" });
	assert.equal(created.status, 201, created.text);
	await api.db.raw("CREATE TRIGGER refuse BEFORE UPDATE ON user BEGIN SELECT raise(abort, 'boom'); END");
	const lines = [];
	const log = mock.method(console, "log", (...args) => lines.push(args.join(" ")));
	let response;
	try {
		response = await admin.put(`/users/${created.body.id}`, {
			email: "changed.value@example.com",
			npmpro_username: "secretname",
		});
	} finally {
		log.mock.restore();
		await api.db.raw("DROP TRIGGER refuse");
	}
	assert.equal(response.status, 500, response.text);
	assert.equal(response.body.error.message, "Internal Error");
	const logged = lines.join("\n");
	assert.match(logged, FAILED_UPDATE);
	assert.doesNotMatch(logged, VALUES);
});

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
