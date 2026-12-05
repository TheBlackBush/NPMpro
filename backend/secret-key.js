#!/usr/bin/env node

// secret-key.js status | rotate | forget: shows, rotates or clears the instance key (docker exec npmpro secret-key.js status).
// The logic is in lib/secret-key/command.js; this file only wires the real database, key module, backup store and dinit.

import nodeFs from "node:fs";
import db from "./db.js";
import { createBackupStore } from "./lib/backup/store.js";
import { defaultInstanceKey } from "./lib/instance-key.js";
import { rooted } from "./lib/paths.js";
import { createDinitService, RotateCrash, runSecretKey } from "./lib/secret-key/command.js";

const [action, ...args] = process.argv.slice(2);

// docker exec does not run envs.sh, so SECRET_KEY_FILE has not been turned into SECRET_KEY: read it as envs.sh does
if (!process.env.SECRET_KEY && process.env.SECRET_KEY_FILE) {
	try {
		process.env.SECRET_KEY = nodeFs.readFileSync(process.env.SECRET_KEY_FILE, "utf8").replace(/[\r\n]+$/u, "");
	} catch (error) {
		console.error(
			`ERROR: SECRET_KEY_FILE ${process.env.SECRET_KEY_FILE} cannot be read: ${error.code ?? error.message}`,
		);
		process.exit(1);
	}
}

let code = 1;
try {
	code = await runSecretKey({
		action,
		args,
		stdin: process.stdin,
		stdout: process.stdout,
		stderr: process.stderr,
		knex: db(),
		instanceKey: defaultInstanceKey,
		service: createDinitService(),
		fs: nodeFs,
		now: () => new Date(),
		backups: createBackupStore({ dir: rooted("/data/backups"), instanceKey: defaultInstanceKey }),
		backupDir: rooted("/data/backups/database"),
		env: process.env,
	});
} catch (error) {
	// the test hook of a rotation: leave at once, as a killed process does
	if (error instanceof RotateCrash) process.exit(99);
	console.error(`ERROR: ${error.message}`);
}
await db().destroy();
process.exit(code);
