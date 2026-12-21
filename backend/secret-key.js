#!/usr/bin/env node

// secret-key.js status | rotate | forget: shows, rotates or clears the instance key (docker exec npmpro secret-key.js status).
// The logic is in lib/secret-key/command.js; this file only wires the real database, key module, backup store and dinit.
// In the image /usr/local/bin/secret-key.js is rootfs/usr/local/bin/secret-key.sh, which gives it the environment of the
// backend (/data/.env and the NAME_FILE variables) and then runs this file.

import nodeFs from "node:fs";
import db from "./db.js";
import { createBackupStore } from "./lib/backup/store.js";
import { configGet } from "./lib/config.js";
import { defaultInstanceKey } from "./lib/instance-key.js";
import { rooted } from "./lib/paths.js";
import { createDinitService, RotateCrash, runSecretKey } from "./lib/secret-key/command.js";

const [action, ...args] = process.argv.slice(2);

let code = 1;
try {
	code = await runSecretKey({
		action,
		args,
		stdin: process.stdin,
		stdout: process.stdout,
		stderr: process.stderr,
		knex: db(),
		database: configGet("database"),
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
