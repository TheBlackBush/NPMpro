import db from "../db.js";
import { rooted } from "../lib/paths.js";
import { defaultSecretBox } from "../lib/secret-box.js";
import { global as logger } from "../logger.js";
import pjson from "../package.json" with { type: "json" };
import { receive } from "./backup.js";
import internalBackup, { backupStore } from "./backup-service.js";
import { createMigrationService } from "./migration.js";

export default createMigrationService({
	knex: db(),
	box: defaultSecretBox,
	dataDir: rooted("/data"),
	// a mount of the old data folder and, for nginx-proxy-manager, its letsencrypt folder, read only
	importDir: rooted("/import"),
	store: backupStore,
	backup: internalBackup,
	receive,
	npmproVersion: pjson.version,
	log: logger,
});
