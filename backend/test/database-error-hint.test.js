import assert from "node:assert/strict";
import { it } from "node:test";
import { databaseErrorHint, withErrorHint } from "../lib/database/error-hint.js";
import { createRetryLog } from "../lib/retry-log.js";

const FIX = "DB_MYSQL_SSL=true";
const MYSQL_MESSAGE =
	"Server requested authentication using the RSA public key authentication method, which needs the caching_sha2_password RSA public key";

it("names DB_MYSQL_SSL for a MySQL 8 sign-in without TLS", () => {
	for (const err of [
		Object.assign(new Error("x"), { code: "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED" }),
		new Error(MYSQL_MESSAGE),
	]) {
		const hint = databaseErrorHint(err);
		assert.equal(hint.status, 503);
		assert.equal(hint.i18n, "error.database-mysql-tls");
		assert.ok(hint.message.includes(FIX));
	}
});

it("maps a full disk and a busy database", () => {
	const full = Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" });
	assert.deepEqual(databaseErrorHint(full), {
		status: 507,
		message: "The data folder is full: free space and try again",
		i18n: "error.data-full",
	});
	assert.equal(databaseErrorHint(Object.assign(new Error("x"), { code: "ENOSPC" })).i18n, "error.data-full");
	assert.deepEqual(databaseErrorHint(Object.assign(new Error("locked"), { code: "SQLITE_BUSY" })), {
		status: 503,
		message: "The database is busy, try again",
		i18n: "error.database-busy",
	});
});

it("reads the driver error inside an Objection wrapper", () => {
	const wrapped = Object.assign(new Error("update `setting` ..."), {
		nativeError: Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" }),
	});
	assert.equal(databaseErrorHint(wrapped).status, 507);
});

it("knows nothing about any other error", () => {
	assert.equal(databaseErrorHint(new Error("boom")), null);
	assert.equal(databaseErrorHint(null), null);
	assert.equal(withErrorHint("boom"), "boom");
});

it("puts the fix into the startup retry line", () => {
	const lines = [];
	let clock = 0;
	const retry = createRetryLog({ log: { warn: (l) => lines.push(l), info: () => {} }, now: () => clock });
	retry.failed(MYSQL_MESSAGE, () => {});
	clock = 30_000;
	retry.failed(MYSQL_MESSAGE, () => {});
	assert.ok(lines[0].includes(FIX));
	assert.ok(withErrorHint(MYSQL_MESSAGE).includes(FIX));
});
