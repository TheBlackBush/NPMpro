#!/usr/bin/env node

// based on: https://github.com/jlesage/docker-nginx-proxy-manager/blob/796734a3f9a87e0b1561b47fd418f82216359634/rootfs/opt/nginx-proxy-manager/bin/reset-password

import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import db from "./db.js";
import { hash } from "./lib/argon2.js";
import { configGet } from "./lib/config.js";
import { needsChange } from "./lib/password-rules.js";

const ENGINE_NAMES = { sqlite: "SQLite", mysql: "MySQL or MariaDB", postgres: "PostgreSQL" };

// knex puts the query with its bound values (the new hash) before the driver's text: "<sql> - <driver text>"
const driverError = (error) => {
	const message = String(error?.message ?? error);
	const at = message.lastIndexOf(" - ");
	const text = (at === -1 ? message : message.slice(at + 3)).split("\n")[0].slice(0, 200);
	return error?.code ? `${error.code}: ${text}` : text;
};

function usage() {
	console.log(`usage: ${process.argv[1]} USER_EMAIL [--disable-mfa]

	Set or reset the password and/or disable MFA of a NPMpro user.
	The new password is read from stdin, leave it empty to keep the current one.

	Arguments:
	USER_EMAIL      Email address of the user.

	Options:
	--disable-mfa   Disable TOTP and delete the backup codes of the user.`);
	process.exit(1);
}

let parsed;
try {
	parsed = parseArgs({ allowPositionals: true, options: { "disable-mfa": { type: "boolean" } } });
} catch (error) {
	console.error(`ERROR: ${error.message}`);
	usage();
}
const {
	values: { "disable-mfa": DISABLE_MFA },
	positionals: [email, ...rest],
} = parsed;
const EMAIL = email?.toLowerCase().trim();

if (!EMAIL || rest.length > 0) {
	if (!EMAIL) console.error("ERROR: User email address must be set.");
	usage();
}

// the database the backend opens: DB_* variables, then database.json, then the default SQLite file
const { connection } = configGet("database");
// checked before the prompt; knex would create an empty SQLite file and end in "no such table"
if (connection.engine === "sqlite" && !existsSync(connection.file)) {
	console.error(`ERROR: Cannot connect to the sqlite database ${connection.file}: the file does not exist.`);
	process.exit(1);
}

process.stdout.write("New password: ");
const rl = createInterface({
	input: process.stdin,
	output: new Writable({ write: (_chunk, _encoding, callback) => callback() }),
	terminal: process.stdin.isTTY,
});
rl.on("SIGINT", () => process.exit(130));
const { value: PASSWORD = "" } = await rl[Symbol.asyncIterator]().next();
rl.close();
process.stdout.write("\n");

if (!PASSWORD && !DISABLE_MFA) {
	console.error("ERROR: Password and/or --disable-mfa must be set.");
	usage();
}

if (PASSWORD && (PASSWORD.length < 8 || PASSWORD.length > 255)) {
	console.error("ERROR: Password must be between 8 and 255 characters long.");
	process.exit(1);
}

const knex = db();
const engine = ENGINE_NAMES[connection.engine] ?? "the database";
const now = knex.raw(connection.engine === "sqlite" ? "datetime('now','localtime')" : "NOW()");

try {
	// every column: this may run before the migrations, on a database without the username column
	const user = await knex("user").where({ email: EMAIL }).first();

	if (user) {
		if (PASSWORD) {
			const secret = await hash(PASSWORD);
			const changes = await knex("auth")
				.where({ user_id: user.id, type: "password" })
				.update({ secret, modified_on: now });
			if (!changes) {
				await knex("auth").insert({
					created_on: now,
					modified_on: now,
					user_id: user.id,
					type: "password",
					secret,
					meta: "{}",
				});
			}
			await knex("user")
				.where({ id: user.id })
				.update({ npmpro_token_valid_after: Math.floor(Date.now() / 1000) });
			// the reset links still out would set the password again (the table is missing before its migration ran)
			if (await knex.schema.hasTable("npmpro_password_token")) {
				await knex("npmpro_password_token").where({ user_id: user.id }).delete();
			}
			console.log(`Password for user ${EMAIL} has been ${changes ? "reset" : "set"} (${engine}).`);
			if (await needsChange(PASSWORD, { email: EMAIL, username: user.npmpro_username, name: user.name })) {
				console.log("Warning: this password is not safe, set another one.");
			}
		}

		if (DISABLE_MFA) {
			await knex("auth")
				.where({ user_id: user.id })
				.whereIn("type", ["totp", "totp_pending", "backup_code"])
				.delete();
			console.log(`MFA for user ${EMAIL} has been disabled (${engine}).`);
		}
	} else {
		console.log(`No user found with email ${EMAIL} (${engine}).`);
		process.exitCode = 1;
	}
} catch (error) {
	console.error(`Password reset failed: ${driverError(error)}`);
	process.exitCode = 1;
} finally {
	await knex.destroy();
}
