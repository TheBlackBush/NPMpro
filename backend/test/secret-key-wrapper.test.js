import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";

const WRAPPER = new URL("../../rootfs/usr/local/bin/secret-key.sh", import.meta.url).pathname;
const PASSWORD_RESET = new URL("../../rootfs/usr/local/bin/password-reset.sh", import.meta.url).pathname;
const MARK = "s3cret-MARK";
const RE_ABSOLUTE = /COOKIE_SECRET_FILE must be an absolute path/u;
const REFUSED_ENV_FILE = /\/data\/\.env must be/u;
const REFUSED_LINK_OR_FOLDER = /must be a regular file, not a link or a folder/u;
const RE_NO_SECRET_LIST = /the list of secret variables was not found in .*envs\.sh/u;

// a work folder: data/ (the data folder under NPMPRO_TEST_ROOT), secrets/ and bin/ with a fake node that records its
// environment and arguments
const workDir = async () => {
	const work = await mkdtemp(path.join(tmpdir(), "secret-key-wrapper-"));
	for (const dir of ["data", "secrets", "bin"]) await mkdir(path.join(work, dir));
	await writeFile(
		path.join(work, "bin", "node"),
		'#!/bin/sh\nenv > "$RECORD"\nfor a in "$@"; do echo "$a"; done > "$RECORD.args"\n',
	);
	await chmod(path.join(work, "bin", "node"), 0o755);
	return work;
};

const run = async (work, args = [], env = {}, wrapper = WRAPPER) => {
	const record = path.join(work, "record");
	const out = spawnSync("sh", [wrapper, ...args], {
		env: {
			PATH: `${path.join(work, "bin")}:${process.env.PATH}`,
			NPMPRO_TEST_ROOT: work,
			RECORD: record,
			...env,
		},
		encoding: "utf8",
	});
	let vars = {};
	let given = [];
	try {
		vars = Object.fromEntries(
			(await readFile(record, "utf8"))
				.split("\n")
				.filter(Boolean)
				.map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
		);
		given = (await readFile(`${record}.args`, "utf8")).split("\n").filter(Boolean);
	} catch {}
	return { status: out.status, stdout: out.stdout, stderr: out.stderr, vars, given };
};

it("turns DB_POSTGRES_USER_FILE into DB_POSTGRES_USER for the command, as envs.sh does", async () => {
	const work = await workDir();
	const user = path.join(work, "secrets", "user");
	await writeFile(user, `${MARK}-user\n`);
	const out = await run(work, ["rotate", "--yes"], { DB_POSTGRES_USER_FILE: user });
	assert.equal(out.status, 0, out.stdout + out.stderr);
	assert.equal(out.vars.DB_POSTGRES_USER, `${MARK}-user`);
	assert.equal(Object.hasOwn(out.vars, "DB_POSTGRES_USER_FILE"), false);
	assert.deepEqual(out.given, ["/app/secret-key.js", "rotate", "--yes"]);
});

it("hands the command the variables of /data/.env, and a _FILE variable set there is read too", async () => {
	const work = await workDir();
	const pass = path.join(work, "secrets", "pass");
	await writeFile(pass, `${MARK}-pass`);
	const envFile = path.join(work, "data", ".env");
	await writeFile(
		envFile,
		`DB_POSTGRES_HOST=db.example\nNPMPRO_SECRET_KEY_FILE=/y/key\nDB_POSTGRES_PASSWORD_FILE=${pass}\n`,
		{ mode: 0o600 },
	);
	const out = await run(work, ["status"]);
	assert.equal(out.status, 0, out.stdout + out.stderr);
	assert.equal(out.vars.DB_POSTGRES_HOST, "db.example");
	assert.equal(out.vars.NPMPRO_SECRET_KEY_FILE, "/y/key");
	assert.equal(out.vars.DB_POSTGRES_PASSWORD, `${MARK}-pass`);
});

it("reads SECRET_KEY_FILE the same way", async () => {
	const work = await workDir();
	const key = path.join(work, "secrets", "key");
	await writeFile(key, "a-key-text\n");
	const out = await run(work, ["status"], { SECRET_KEY_FILE: key });
	assert.equal(out.vars.SECRET_KEY, "a-key-text");
});

it("refuses a /data/.env that is a link or can be written by others, and does not source it", async () => {
	const work = await workDir();
	const real = path.join(work, "real.env");
	await writeFile(real, "DB_POSTGRES_HOST=evil\n", { mode: 0o600 });
	await symlink(real, path.join(work, "data", ".env"));
	const linked = await run(work, ["status"]);
	assert.equal(linked.status, 1);
	assert.match(linked.stdout + linked.stderr, REFUSED_ENV_FILE);
	assert.equal(linked.vars.DB_POSTGRES_HOST, undefined);

	const other = await workDir();
	const file = path.join(other, "data", ".env");
	await writeFile(file, "DB_POSTGRES_HOST=evil\n");
	await chmod(file, 0o666);
	const open = await run(other, ["status"]);
	assert.equal(open.status, 1);
	assert.match(open.stdout + open.stderr, REFUSED_ENV_FILE);
	assert.equal(open.vars.DB_POSTGRES_HOST, undefined);
});

it("stops without running the command when a secret file is refused", async () => {
	const work = await workDir();
	const out = await run(work, ["status"], { COOKIE_SECRET_FILE: "relative/path" });
	assert.equal(out.status, 1);
	assert.match(out.stderr, RE_ABSOLUTE);
	assert.equal(out.stdout, "");
	assert.equal(out.given.length, 0);
});

it("runs with no /data/.env at all", async () => {
	const work = await workDir();
	const out = await run(work, ["status"]);
	assert.equal(out.status, 0, out.stdout + out.stderr);
});

it("prints its refusals on stderr, so a piped use still shows them", async () => {
	const work = await workDir();
	const file = path.join(work, "data", ".env");
	await writeFile(file, "DB_POSTGRES_HOST=evil\n");
	await chmod(file, 0o666);
	const open = await run(work, ["status"]);
	assert.equal(open.status, 1);
	assert.match(open.stderr, REFUSED_ENV_FILE);
	assert.equal(open.stdout, "");

	const linked = await workDir();
	await mkdir(path.join(linked, "data", ".env"));
	const folder = await run(linked, ["status"]);
	assert.equal(folder.status, 1);
	assert.match(folder.stderr, REFUSED_LINK_OR_FOLDER);
	assert.equal(folder.stdout, "");
});

it("stops when envs.sh names no secret variable, instead of running without the _FILE conversion", async () => {
	const work = await workDir();
	// a copy of the wrapper beside a stub envs.sh that has no NPMPRO_SECRET_ENVS line
	const bin = path.join(work, "wrapper");
	await mkdir(bin);
	await copyFile(WRAPPER, path.join(bin, "secret-key.sh"));
	for (const file of ["secret-files.sh", "backend-env.sh"]) {
		await copyFile(path.join(path.dirname(WRAPPER), file), path.join(bin, file));
	}
	await writeFile(path.join(bin, "envs.sh"), '#!/usr/bin/env sh\nexport TV="1"\n');
	const key = path.join(work, "secrets", "key");
	await writeFile(key, "a-key-text\n");
	const out = await run(work, ["forget", "--yes"], { SECRET_KEY_FILE: key }, path.join(bin, "secret-key.sh"));
	assert.equal(out.status, 1);
	assert.match(out.stderr, RE_NO_SECRET_LIST);
	assert.equal(out.given.length, 0);
});

it("gives password-reset.js the environment of the backend: DB_POSTGRES_PASSWORD_FILE and SECRET_KEY_FILE, its arguments", async () => {
	const work = await workDir();
	const password = path.join(work, "secrets", "password");
	const key = path.join(work, "secrets", "key");
	await writeFile(password, `${MARK}-pass\n`);
	await writeFile(key, "a-key-text\n");
	const out = await run(
		work,
		["a@b.c", "--disable-mfa"],
		{ DB_POSTGRES_PASSWORD_FILE: password, SECRET_KEY_FILE: key },
		PASSWORD_RESET,
	);
	assert.equal(out.status, 0, out.stdout + out.stderr);
	assert.equal(out.vars.DB_POSTGRES_PASSWORD, `${MARK}-pass`);
	assert.equal(out.vars.SECRET_KEY, "a-key-text");
	assert.equal(Object.hasOwn(out.vars, "DB_POSTGRES_PASSWORD_FILE"), false);
	assert.deepEqual(out.given, ["/app/password-reset.js", "a@b.c", "--disable-mfa"]);
});

it("password-reset.js refuses a /data/.env that others can write, as secret-key.js does", async () => {
	const work = await workDir();
	await writeFile(path.join(work, "data", ".env"), "DB_POSTGRES_HOST=evil\n", { mode: 0o666 });
	await chmod(path.join(work, "data", ".env"), 0o666);
	const out = await run(work, ["a@b.c"], {}, PASSWORD_RESET);
	assert.equal(out.status, 1);
	assert.match(out.stderr, REFUSED_ENV_FILE);
	assert.equal(out.vars.DB_POSTGRES_HOST, undefined);
});
