import { confirmed, createDdnsEngine } from "../lib/ddns/engine.js";
import { createFirstUpdates } from "../lib/ddns/first-update.js";
import { providerFetch } from "../lib/ddns/provider-fetch.js";
import { PROVIDER_LIST, providerById } from "../lib/ddns/providers/index.js";
import { createPublicIp } from "../lib/ddns/public-ip.js";
import { resolveName } from "../lib/ddns/resolve-name.js";
import { ddnsSettingsOf } from "../lib/ddns/settings.js";
import { createDdnsTimer } from "../lib/ddns-timer.js";
import errs from "../lib/error.js";
import { effectiveEnv } from "../lib/runtime-config.js";
import { global as logger } from "../logger.js";
import internalAuditLog from "./audit-log.js";
import internalDdnsRecord, { ddnsStore, recordLock } from "./ddns-record.js";
import { notify } from "./notify.js";

// The dynamic DNS service: the public IP detector, the engine and the timer, built on first use. The status and
// the actions of the API (Check now, Update now) and the pause a restore or a database move takes.

const FETCH_TIMEOUT_MS = 10_000;

// The Dynamic DNS runtime settings (the ddns group) in effect, read at every use
const ddnsSettings = () => ddnsSettingsOf(effectiveEnv());

const fetchEcho = async (url, family) => {
	const res = await providerFetch(url, { family, timeoutMs: FETCH_TIMEOUT_MS });
	if (res.status !== 200) throw new Error(`The service answered HTTP ${res.status}`);
	return res.text;
};

let parts = null;

// the notification states of a record after a run's save: failed follows its state, stopped follows its meta; a patch
// without the field leaves that state alone
const reportRecordState = async (record, patch) => {
	// a run that set the record aside (disabled) leaves no state: the save cleared them
	if (patch.enabled === false) return;
	const source = { record: { id: record.id, name: record.name, provider: record.provider } };
	if (patch.state !== undefined) {
		await notify.reportState("ddns.record_failed", String(record.id), {
			state: patch.state === "failed" ? "bad" : "ok",
			source: { ...source, error: patch.state === "failed" ? patch.error : undefined },
		});
	}
	if (patch.meta !== undefined) {
		const stopped = patch.meta.stopped === true;
		await notify.reportState("ddns.record_stopped", String(record.id), {
			state: stopped ? "bad" : "ok",
			source: { ...source, error: stopped ? patch.error : undefined },
		});
	}
};

const build = () => {
	const settings = ddnsSettings;
	const publicIp = createPublicIp({
		fetchText: fetchEcho,
		services: () => ({ ipv4: settings().ipv4Services, ipv6: settings().ipv6Services }),
		log: (message) => logger.warn(`Dynamic DNS: ${message}`),
	});
	let engine = null;
	const timer = createDdnsTimer({
		// a pause that begins during a cycle stops it between records
		run: () => engine.cycle({ stopped: () => timer.paused() }),
		periodMs: settings().periodMs,
		// a pause looks at the running cycle every second; the tests look every 20 ms
		pollMs: process.env.NPMPRO_TEST_ROOT ? 20 : undefined,
		log: logger,
	});
	engine = createDdnsEngine({
		store: ddnsStore,
		publicIp,
		providers: { providerById },
		resolveName,
		settings,
		log: logger,
		recordLock,
		runNow: timer.runNow,
		onState: reportRecordState,
	});
	return { publicIp, timer, engine };
};

const service = () => {
	parts ??= build();
	return parts;
};

/** The first update of a saved record, in the background (item 46): one at a time per record */
const firstUpdates = createFirstUpdates({
	run: (id, options) => service().engine.updateRecord(id, options),
	log: logger,
});

const stateOf = (state) => ({
	address: state.address,
	service: state.service,
	checked_on: state.checked_on,
	error: state.error,
	error_i18n: state.error_i18n,
});

const audit = (access, action, row, extra = {}) =>
	internalAuditLog.add(access, {
		action,
		object_type: "ddns-record",
		object_id: row.id,
		meta: { name: row.name, provider: row.provider, dns_credential_id: row.dns_credential_id, ...extra },
	});

/** Starts the timer; the first cycle runs a minute later */
const initDdnsTimer = () => service().timer.start();

/** Restarts the timer with a new period (ms); before the timer started it only sets the period */
const restartDdnsTimer = (periodMs) => service().timer.restart(periodMs);

/** Pauses the cycles and waits for a running one (a restore or a database move); options: { timeoutMs } */
const pauseDdns = (options) => service().timer.pauseAndWait(options);

const resumeDdns = () => service().timer.resume();

/**
 * @param   {Access}  access
 * @returns {Promise<Object>}  the public address of each family, the next run, whether it is paused or running, and
 *                             the number of enabled records the user can see
 */
const ddnsStatus = async (access) => {
	access.can("certificates:view");
	const { publicIp, timer } = service();
	const next = timer.nextRunOn();
	return {
		ipv4: stateOf(publicIp.state(4)),
		ipv6: stateOf(publicIp.state(6)),
		next_run_on: next === null ? null : new Date(next).toISOString(),
		paused: timer.paused(),
		running: timer.busy(),
		records: await internalDdnsRecord.countEnabled(access),
	};
};

/** Detects the public address again and runs one cycle now over every enabled record (the cooldown holds) */
const checkNow = async (access) => {
	access.can("certificates:manage");
	const { engine, timer } = service();
	const ids = await internalDdnsRecord.enabledIds(access);
	await timer.runNow(() => engine.cycle({ force: true, ids, stopped: () => timer.paused() }));
	return await ddnsStatus(access);
};

/** Update now: this record at once; the answer is the record, a failed run included */
const updateNow = async (access, id) => {
	access.can("certificates:manage");
	const row = await internalDdnsRecord.rowOf(access, id, { expand: ["credential"] });
	if (row.provider === "custom" && !access.isAdmin) {
		throw new errs.PermissionError("Only an administrator may update a custom HTTP record");
	}
	if (!row.enabled) {
		throw new errs.ValidationError("The record is disabled; enable it first", "error.ddns-record-disabled");
	}
	await service().engine.updateRecord(id);
	await audit(access, "updated", row, { update_now: true, credential_name: row.credential?.name });
	return await internalDdnsRecord.get(access, { id, expand: ["credential"] });
};

/**
 * Runs the engine for one record now (the host record option after it saved a row), under the timer's lock and the
 * record's lock; no access check, no audit. The cooldown holds.
 *
 * @param   {number}  id
 * @returns {Promise<Object>}  the record as the engine stored it
 */
const writeRecordNow = (id) => service().engine.updateRecord(id);

// one detection at a time per family, shared by the callers that wait for it
const detecting = new Map();

/**
 * The public address of one family: the detector's confirmed one, else one detection now (shared by parallel calls).
 * null when it has no confirmed address (the engine's own rule: an address the last detection doubts is not used).
 *
 * @param   {number}  family  4 or 6
 * @returns {Promise<String|null>}
 */
const publicAddressOf = async (family) => {
	const { publicIp } = service();
	const known = publicIp.state(family);
	if (confirmed(known)) return known.address;
	if (!detecting.has(family)) {
		detecting.set(
			family,
			publicIp.detect(family).finally(() => detecting.delete(family)),
		);
	}
	const state = await detecting.get(family);
	return confirmed(state) ? state.address : null;
};

/**
 * The detector's confirmed public address of one family, without a detection (a host save never waits for one)
 *
 * @param   {number}  family  4 or 6
 * @returns {String|null}
 */
const knownPublicAddress = (family) => {
	const known = service().publicIp.state(family);
	return confirmed(known) ? known.address : null;
};

/** @returns {boolean}  whether a restore or a database move paused Dynamic DNS */
const ddnsPaused = () => service().timer.paused();

const providers = (access) => {
	access.can("certificates:view");
	return PROVIDER_LIST;
};

export {
	checkNow,
	ddnsPaused,
	ddnsStatus,
	firstUpdates,
	initDdnsTimer,
	knownPublicAddress,
	pauseDdns,
	providers,
	publicAddressOf,
	reportRecordState,
	restartDdnsTimer,
	resumeDdns,
	updateNow,
	writeRecordNow,
};
