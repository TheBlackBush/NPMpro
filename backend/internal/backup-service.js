import os from "node:os";
import db from "../db.js";
import { createBackupStore } from "../lib/backup/store.js";
import { defaultInstanceKey } from "../lib/instance-key.js";
import { clearDiscoveryCache } from "../lib/oidc-config.js";
import { rooted } from "../lib/paths.js";
import { loadRuntimeConfig } from "../lib/runtime-config.js";
import { defaultSecretBox } from "../lib/secret-box.js";
import { global as logger } from "../logger.js";
import certificateModel from "../models/certificate.js";
import pjson from "../package.json" with { type: "json" };
import { loadAcmeServer, reloadAcmeAfterRestore } from "./acme-account.js";
import internalAuditLog from "./audit-log.js";
import { createBackupService } from "./backup.js";
import { createScheduleService } from "./backup-schedules.js";
import internalCertificate from "./certificate.js";
import { installCertificatePlugins } from "./certificate-plugins.js";
import { reloadCrowdsecAfterRestore } from "./crowdsec-setting.js";
import { pauseDdns, resumeDdns } from "./ddns.js";
import internalDnsCredential from "./dns-credential.js";
import { syncGeoipConfNow, writeGeoipLists } from "./geoip-nginx.js";
import { applyGeoipProvider } from "./geoip-provider.js";
import { reloadLandingPagesAfterRestore } from "./landing-pages.js";
import { reloadMailSettings } from "./mail-setting.js";
import internalNginx from "./nginx.js";
import { cleanupAfterRestore, clearReplacedStates, notify, pauseNotify, resumeNotify } from "./notify.js";
import {
	loadEnabledHosts,
	rebuildAccessListFiles,
	regenerateAllHostsNow,
	regenerateDefaultSite,
} from "./regenerate.js";
import { runtimeExclusive } from "./runtime-queue.js";
import { applyAllRuntime } from "./runtime-setting.js";

// the instance key (created or confirmed by the start-up check), which also derives the key of the automatic backups
const readInstanceKey = () => {
	defaultInstanceKey.resolve();
	return defaultInstanceKey.current();
};

const backupStore = createBackupStore({ dir: rooted("/data/backups"), instanceKey: defaultInstanceKey });

const internalBackup = createBackupService({
	knex: db(),
	box: defaultSecretBox,
	dataDir: rooted("/data"),
	store: backupStore,
	dbVersion: () => db().migrate.currentVersion({ tableName: "migrations", directory: "migrations" }),
	dbMigrations: () => db()("migrations").pluck("name"),
	// set from .version when the image is built, like the version check
	npmproVersion: pjson.version,
	instanceKey: readInstanceKey,
	retiredKeys: defaultInstanceKey.retiredKeys,
	audit: (access, data) => internalAuditLog.add(access, data),
	nginx: internalNginx,
	renewals: { pause: internalCertificate.pauseRenewals, resume: internalCertificate.resumeRenewals },
	ddns: { pause: pauseDdns, resume: resumeDdns },
	notify: {
		pause: pauseNotify,
		resume: resumeNotify,
		cleanup: cleanupAfterRestore,
		clearReplaced: clearReplacedStates,
	},
	regenerate: { loadEnabledHosts, rebuildAccessListFiles, regenerateAllHostsNow, regenerateDefaultSite },
	geoip: {
		// in the runtime queue already: no reload here, the restore's own reload loads both files
		applyCountryRules: async () => {
			await writeGeoipLists({ report: false });
			await syncGeoipConfNow({ reload: false, force: true });
		},
	},
	runtime: { loadRuntimeConfig, applyAllRuntime },
	reloadSettings: {
		oidc: clearDiscoveryCache,
		mail: reloadMailSettings,
		// in the runtime queue already: the restore tests and reloads nginx afterwards
		monitoring: () => applyGeoipProvider({ syncConf: () => syncGeoipConfNow({ reload: false }) }),
		landingPages: reloadLandingPagesAfterRestore,
		crowdsec: reloadCrowdsecAfterRestore,
		acmeServer: loadAcmeServer,
		acme: reloadAcmeAfterRestore,
		certificatePlugins: async () =>
			await installCertificatePlugins(await certificateModel.query().where("provider", "letsencrypt")),
	},
	dnsCredentials: {
		write: (certificate) => internalDnsCredential.writeCertificateFile(certificate),
		remove: (certificateId) => internalDnsCredential.removeCertificateFile(certificateId),
	},
	exclusive: runtimeExclusive,
	hostname: os.hostname(),
	log: logger,
});

const internalBackupSchedules = createScheduleService({
	knex: db(),
	box: defaultSecretBox,
	backup: internalBackup,
	store: backupStore,
	audit: (access, data) => internalAuditLog.add(access, data),
	notify,
	log: logger,
});

export { backupStore, internalBackupSchedules };
export default internalBackup;
