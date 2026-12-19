import { spawnSync } from "node:child_process";
import { hash, verify } from "../../lib/argon2.js";
import { fillRow } from "./database.js";

const SCRIPT = new URL("../../password-reset.js", import.meta.url).pathname;
const EMAIL = "locked@example.com";
const OLD_PASSWORD = "old-password-123";

// a user with a password in the database of knex (migrated)
const seedUser = async (knex) => {
	const info = await knex("user").columnInfo();
	const stamp = "2026-10-29 10:00:00";
	await knex("user").delete();
	await knex("auth").delete();
	await knex("user").insert(
		fillRow(info, {
			email: EMAIL,
			name: "Locked",
			roles: JSON.stringify(["admin"]),
			created_on: stamp,
			modified_on: stamp,
		}),
	);
	const { id } = await knex("user").where({ email: EMAIL }).first();
	await knex("auth").insert({
		user_id: id,
		type: "password",
		secret: await hash(OLD_PASSWORD),
		meta: "{}",
		created_on: stamp,
		modified_on: stamp,
	});
	return id;
};

// the secret of the password of the user in that database
const secretOf = async (knex) => {
	const { id } = await knex("user").where({ email: EMAIL }).first();
	return (await knex("auth").where({ user_id: id, type: "password" }).first()).secret;
};

const stillOld = async (knex) => verify(OLD_PASSWORD, await secretOf(knex));

// runs password-reset.js as a process under a test root, the new password on stdin
const runReset = ({ root, env = {}, args = [EMAIL], input = "" }) =>
	spawnSync(process.execPath, [SCRIPT, ...args], {
		env: { PATH: process.env.PATH, NPMPRO_TEST_ROOT: root, NPMPRO_TEST_ARGON2: "fast", ...env },
		input,
		encoding: "utf8",
		timeout: 60_000,
	});

export { EMAIL, OLD_PASSWORD, runReset, secretOf, seedUser, stillOld };
