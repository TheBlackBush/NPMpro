import { randomBytes } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { link, mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { global as defaultLogger } from "../../logger.js";
import { BackupError, readHeader } from "./format.js";

const NAME = /^npmpro-backup-[a-z0-9-]+-\d{8}-\d{6}(?:-\d{1,3})?(?:-s\d{1,10})?(?:-auto)?\.npmpro$/u;
const EXPORT_NAME = /^npmpro-export-[a-z0-9-]+-\d{8}-\d{6}\.npmpro$/u;
// the JSON backup of a key rotation or forget (lib/secret-key/command.js)
const JSON_BACKUP = /^secret-key-[0-9TZ-]+\.json$/u;
const PENDING_ID = /^[A-Za-z0-9_-]{16,64}$/u;
const MAX_SESSIONS = 5;
const PAGE_MARK = "--import";
const PENDING_TTL_MS = 30 * 60 * 1000;
const LEFTOVER = [".tmp-", ".upload-", ".restore-", ".pending-"];
// the name without its number; a taken name gets a new number in place of the old one
const NAME_PARTS = /^(?<base>.+-\d{8}-\d{6})(?:-\d{1,3})?(?<schedule>-s\d{1,10})?(?<auto>-auto)?\.npmpro$/u;
// the schedule part and the order of a name: its stamp, then its number (none counts as 1)
const SCHEDULE_PART = /-s(?<id>\d{1,10})(?=(?:-auto)?\.npmpro$)/u;
// link() errors of a file system without hard links
const NO_HARD_LINKS = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "EMLINK", "ENOSYS"]);
const ORDER_PARTS = /-(?<stamp>\d{8}-\d{6})(?:-(?<number>\d{1,3}))?(?:-s\d{1,10})?(?:-auto)?\.npmpro$/u;

const orderKey = (name) => {
	const parts = ORDER_PARTS.exec(name);
	return parts ? `${parts.groups.stamp}-${String(parts.groups.number ?? 1).padStart(3, "0")}` : "";
};

const pad = (value, length = 2) => String(value).padStart(length, "0");

const stamp = (date) =>
	`${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;

const cleanHost = (host) =>
	String(host ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9-]+/gu, "-")
		.replace(/-{2,}/gu, "-")
		.replace(/^-+|-+$/gu, "") || "npmpro";

const notABackup = () => Object.assign(new BackupError("not-a-backup", "Backup not found"), { status: 404 });
const busy = () => Object.assign(new BackupError("busy", "A backup or restore is running"), { status: 409 });
const expired = () =>
	Object.assign(new BackupError("token-expired", "The restore session has expired"), { status: 410 });

const randomName = () => randomBytes(12).toString("hex");

const createBackupStore = ({
	dir,
	clock = Date,
	keepAuto = 5,
	tokenTtlMs = 30 * 60 * 1000,
	pendingTtlMs = PENDING_TTL_MS,
	logger = defaultLogger,
	removeFile = rm,
	linkFile = link,
	// the instance key: currentId(), retiredKeys() ([{ id, stamp }], newest first) and removeRetired(stamp)
	instanceKey = { currentId: () => null, retiredKeys: () => [], removeRetired: () => {} },
}) => {
	const autoDir = path.join(dir, "auto");
	const databaseDir = path.join(dir, "database");
	let running = false;
	const sessions = new Map(); // token -> { entry, timer }, oldest first
	const pending = new Map();

	// page: the automatic backup before a page import, pruned apart from the Settings ones. "--" never occurs in a
	// cleaned host name, so the mark cannot be mistaken for one.
	const fileName = ({ host, date, auto, page = false, scheduleId = null }) =>
		`npmpro-backup-${cleanHost(host)}${page ? PAGE_MARK : ""}-${stamp(date)}${scheduleId === null ? "" : `-s${scheduleId}`}${auto ? "-auto" : ""}.npmpro`;

	const exportName = ({ kind, host, date }) =>
		`npmpro-export-${cleanHost(String(kind).replaceAll("_", "-"))}-${cleanHost(host)}-${stamp(date)}.npmpro`;

	const isDownloadName = (name) => typeof name === "string" && (NAME.test(name) || EXPORT_NAME.test(name));

	const pathOf = (name) => {
		if (typeof name !== "string" || !NAME.test(name)) throw notABackup();
		return path.join(name.endsWith("-auto.npmpro") ? autoDir : dir, name);
	};

	const uniqueName = (name) => {
		const parts = NAME_PARTS.exec(name)?.groups;
		if (!parts) throw notABackup();
		let candidate = name;
		for (let n = 2; existsSync(pathOf(candidate)); n++) {
			if (n > 999) throw new BackupError("name-taken", "Too many backups with the same name");
			candidate = `${parts.base}-${n}${parts.schedule ?? ""}${parts.auto ?? ""}.npmpro`;
		}
		return candidate;
	};

	// which key opens an instance file: by its key_id; a file from before key ids was made with the key that was current
	// before the first rotation, so it counts as retired once a retired key exists
	const keyState = (keyId) => {
		const retired = instanceKey.retiredKeys();
		if (!keyId) return retired.length > 0 ? "retired" : "current";
		if (keyId === instanceKey.currentId()) return "current";
		return retired.some((entry) => entry.id === keyId) ? "retired" : "unknown";
	};

	const describeFile = async (folder, name) => {
		const file = path.join(folder, name);
		let info;
		try {
			info = await stat(file);
		} catch (err) {
			// removed between the directory read and now
			if (err.code === "ENOENT") return null;
			throw err;
		}
		if (!info.isFile()) return null;
		let summary = null;
		let encrypted = null;
		let instance = null;
		let key = null;
		try {
			const { header } = await readHeader(file);
			summary = header.summary ?? null;
			encrypted = header.kdf !== "none";
			instance = header.kdf === "instance";
			if (instance) key = keyState(header.key_id);
		} catch {
			// Unreadable headers stay listed so the file can still be deleted.
		}
		return {
			name,
			size: info.size,
			modified: info.mtime.toISOString(),
			auto: folder === autoDir,
			summary,
			encrypted,
			instance_key: instance,
			key,
			schedule_id: folder === autoDir ? null : Number(SCHEDULE_PART.exec(name)?.groups.id ?? Number.NaN) || null,
		};
	};

	const names = async (folder) => {
		try {
			return (await readdir(folder)).filter((name) => NAME.test(name));
		} catch (err) {
			if (err.code === "ENOENT") return [];
			throw err;
		}
	};

	const list = async () => {
		const items = [];
		for (const folder of [dir, autoDir]) {
			for (const name of await names(folder)) {
				if (name.endsWith("-auto.npmpro") !== (folder === autoDir)) continue;
				const item = await describeFile(folder, name);
				if (item) items.push(item);
			}
		}
		return items.sort((a, b) => b.modified.localeCompare(a.modified) || b.name.localeCompare(a.name));
	};

	const remove = async (name) => {
		const file = pathOf(name);
		try {
			await removeFile(file);
		} catch (err) {
			if (err.code === "ENOENT") throw notABackup();
			throw err;
		}
	};

	// the key ids the secret-key JSON backups (database/secret-key-<stamp>.json, written by rotate and forget) name, or
	// null when one cannot be read: its ciphertexts need the key that was current then
	const jsonBackupKeyIds = async () => {
		const ids = [];
		let entries;
		try {
			entries = await readdir(databaseDir);
		} catch (err) {
			if (err.code === "ENOENT") return ids;
			return null;
		}
		for (const name of entries.filter((entry) => JSON_BACKUP.test(entry))) {
			try {
				const { key_id: keyId } = JSON.parse(await readFile(path.join(databaseDir, name), "utf8"));
				if (typeof keyId === "string") ids.push(keyId);
			} catch (err) {
				if (err.code !== "ENOENT") return null;
			}
		}
		return ids;
	};

	// a retired key no stored instance file and no secret-key JSON backup uses is removed: files name theirs by key_id,
	// and files without one use the oldest retired key. A file that cannot be read keeps every key (nothing is known
	// about it). Deleting the JSON backup of a rotation frees its key.
	const pruneRetiredKeys = async () => {
		const retired = instanceKey.retiredKeys();
		if (retired.length === 0) return;
		const fromJson = await jsonBackupKeyIds();
		if (fromJson === null) return;
		const used = new Set(fromJson);
		let withoutId = false;
		for (const folder of [dir, autoDir]) {
			for (const name of await names(folder)) {
				try {
					const { header } = await readHeader(path.join(folder, name));
					if (header.kdf !== "instance") continue;
					if (header.key_id) used.add(header.key_id);
					else withoutId = true;
				} catch (err) {
					if (err.code !== "ENOENT") return;
				}
			}
		}
		if (withoutId) used.add(retired.at(-1).id);
		for (const entry of retired) if (!used.has(entry.id)) instanceKey.removeRetired(entry.stamp);
	};

	const pruneAuto = async () => {
		const items = (await list()).filter((item) => item.auto);
		for (const page of [false, true]) {
			const group = items.filter((item) => item.name.includes(`${PAGE_MARK}-`) === page);
			for (const item of group.slice(keepAuto)) await remove(item.name);
		}
		await pruneRetiredKeys();
	};

	// newest first by the file time: the stamp in a name is local time, so a time zone change or the repeated hour at
	// the end of summer time can make a new name sort older. The name order only breaks ties.
	const scheduleFiles = async (id) =>
		(await list())
			.filter((item) => !item.auto && item.schedule_id === Number(id))
			.sort((a, b) => b.modified.localeCompare(a.modified) || orderKey(b.name).localeCompare(orderKey(a.name)));

	const scheduleCounts = async () => {
		const counts = new Map();
		for (const name of await names(dir)) {
			const id = name.endsWith("-auto.npmpro")
				? null
				: Number(SCHEDULE_PART.exec(name)?.groups.id ?? Number.NaN) || null;
			if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
		}
		return counts;
	};

	// the schedule's files past the newest keep (at least one is kept, none when keep is not an integer); a file removed
	// meanwhile is skipped. keepName (the file just written) is never removed and counts as kept.
	const pruneSchedule = async (id, keep, keepName = null) => {
		const removed = [];
		if (!Number.isInteger(keep)) return removed;
		const files = await scheduleFiles(id);
		const kept = files.find((item) => item.name === keepName);
		const others = files.filter((item) => item !== kept);
		for (const item of others.slice(Math.max(1, keep) - (kept ? 1 : 0))) {
			try {
				await remove(item.name);
				removed.push(item.name);
			} catch (error) {
				if (error.code !== "not-a-backup") throw error;
			}
		}
		return removed;
	};

	const withoutSchedule = (name) => name.replace(SCHEDULE_PART, "");

	// moves a file to a free name: a hard link never replaces a taken name (a name taken meanwhile gets the next one);
	// without hard link support, a rename to the name just checked free. Returns the new name, or null when the file is
	// gone.
	const moveToFree = async (from, wanted) => {
		for (let attempt = 0; ; attempt++) {
			const name = uniqueName(wanted);
			try {
				await linkFile(from, pathOf(name));
			} catch (err) {
				if (err.code === "ENOENT") return null;
				if (err.code === "EEXIST" && attempt < 5) continue;
				if (!NO_HARD_LINKS.has(err.code)) throw err;
				try {
					await rename(from, pathOf(name));
				} catch (renameError) {
					if (renameError.code === "ENOENT") return null;
					throw renameError;
				}
				return name;
			}
			await removeFile(from).catch((err) => {
				if (err.code !== "ENOENT") throw err;
			});
			return name;
		}
	};

	// the schedule's files under their names without -s<id>, so a later schedule with the same id never counts or
	// prunes them; a file removed meanwhile is skipped. Returns the new names.
	const detachSchedule = async (id) => {
		const moved = [];
		for (const item of await scheduleFiles(id)) {
			const name = await moveToFree(pathOf(item.name), withoutSchedule(item.name));
			if (name !== null) moved.push(name);
		}
		return moved;
	};

	const detachAllSchedules = async () => {
		const ids = [
			...new Set(
				(await list())
					.filter((item) => !item.auto && item.schedule_id !== null)
					.map((item) => item.schedule_id),
			),
		];
		const moved = [];
		for (const id of ids) moved.push(...(await detachSchedule(id)));
		return moved;
	};

	const tempPath = (prefix) => path.join(dir, `.${prefix}-${randomName()}`);

	const createStageDir = async (prefix) => {
		await mkdir(dir, { recursive: true, mode: 0o700 });
		const stage = tempPath(prefix);
		await mkdir(stage, { mode: 0o700 });
		return stage;
	};

	const cleanup = async () => {
		for (const folder of [dir, autoDir]) {
			let entries;
			try {
				entries = await readdir(folder);
			} catch (err) {
				if (err.code === "ENOENT") continue;
				throw err;
			}
			for (const entry of entries) {
				const leftover = folder === dir && LEFTOVER.some((prefix) => entry.startsWith(prefix));
				if (leftover || entry.endsWith(".part"))
					await rm(path.join(folder, entry), { recursive: true, force: true });
			}
		}
		await pruneRetiredKeys();
		for (const entry of pending.values()) clearTimeout(entry.timer);
		pending.clear();
	};

	const acquire = () => {
		if (running) throw busy();
		running = true;
		let released = false;
		return () => {
			if (released) return;
			released = true;
			running = false;
		};
	};

	const withLock = async (fn) => {
		const release = acquire();
		try {
			return await fn();
		} finally {
			release();
		}
	};

	const dropToken = (token) => {
		const session = sessions.get(token);
		if (!session) return;
		clearTimeout(session.timer);
		sessions.delete(token);
		// runs from a timer too: a stage that cannot be removed is logged, not thrown (it is cleared at the next start)
		try {
			rmSync(session.entry.stageDir, { recursive: true, force: true });
		} catch (err) {
			logger.warn(`Could not remove the restore stage ${session.entry.stageDir}: ${err.message}`);
		}
	};

	const createToken = ({ stageDir, file, manifest, owner, kind = null }) => {
		for (const [token, session] of sessions) {
			if (session.entry.owner === owner) dropToken(token);
		}
		// a session of a restore in Settings never goes for the cap, the oldest of the others does: a page import or a
		// takeover of an older installation
		while (sessions.size >= MAX_SESSIONS) {
			const oldest = [...sessions].find(([, session]) => session.entry.kind !== null);
			if (!oldest) break;
			dropToken(oldest[0]);
		}
		const token = randomBytes(24).toString("base64url");
		// an abandoned restore session does not keep its stage until the next one
		const timer = setTimeout(() => dropToken(token), tokenTtlMs);
		timer.unref();
		sessions.set(token, {
			entry: { stageDir, file, manifest, owner, kind, expires: clock.now() + tokenTtlMs },
			timer,
		});
		return token;
	};

	const takeToken = (token, { keep = true, owner } = {}) => {
		const session = sessions.get(token);
		if (!session || session.entry.owner !== owner) throw expired();
		if (clock.now() >= session.entry.expires) {
			dropToken(token);
			throw expired();
		}
		if (!keep) {
			clearTimeout(session.timer);
			sessions.delete(token);
		}
		return session.entry;
	};

	// forgets a pending entry and removes its file; runs from a timer too, so a failed removal is logged, not thrown
	const dropPending = (id) => {
		const entry = pending.get(id);
		if (!entry) return;
		clearTimeout(entry.timer);
		pending.delete(id);
		try {
			rmSync(entry.target, { force: true });
		} catch (err) {
			logger.warn(`Could not remove the pending file ${entry.target}: ${err.message}`);
		}
	};

	// kind: the page a pending upload is imported on (null for a download). An owner has one pending import: a new one
	// drops the older one. An entry not taken in time is removed with its file.
	const addPending = async (file, { owner, kind = null }) => {
		if (kind !== null) {
			for (const [other, entry] of pending) {
				if (entry.owner === owner && entry.kind !== null) dropPending(other);
			}
		}
		const id = randomBytes(18).toString("base64url");
		const target = path.join(dir, `.pending-${id}.npmpro`);
		await rename(file, target);
		const timer = setTimeout(() => dropPending(id), pendingTtlMs);
		timer.unref();
		pending.set(id, { target, owner, kind, expires: clock.now() + pendingTtlMs, timer });
		return id;
	};

	const pendingOf = (id, owner) => {
		if (typeof id !== "string" || !PENDING_ID.test(id)) throw expired();
		const entry = pending.get(id);
		if (!entry || entry.owner !== owner) throw expired();
		if (clock.now() >= entry.expires) {
			dropPending(id);
			throw expired();
		}
		return entry;
	};

	const takePending = (id, { owner }) => {
		const entry = pendingOf(id, owner);
		clearTimeout(entry.timer);
		pending.delete(id);
		return entry.target;
	};

	const peekPending = (id, { owner }) => {
		const { target, kind } = pendingOf(id, owner);
		return { file: target, kind };
	};

	return {
		NAME,
		fileName,
		exportName,
		isDownloadName,
		pathOf,
		list,
		remove,
		pruneAuto,
		pruneRetiredKeys,
		scheduleFiles,
		scheduleCounts,
		pruneSchedule,
		detachSchedule,
		detachAllSchedules,
		withoutSchedule,
		uniqueName,
		tempPath,
		createStageDir,
		cleanup,
		acquire,
		withLock,
		createToken,
		takeToken,
		dropToken,
		addPending,
		takePending,
		peekPending,
	};
};

export { createBackupStore };
