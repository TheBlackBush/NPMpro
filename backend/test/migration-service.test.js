import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, it } from "node:test";

const root = await mkdtemp(path.join(os.tmpdir(), "migration-service-"));
process.env.NPMPRO_TEST_ROOT = root;
const { createMigrationService } = await import("../internal/migration.js");
const { oldInstall } = await import("./support/old-install.js");
after(() => rm(root, { recursive: true, force: true }));

// the service alone: a small upload limit, and a store whose session ends while the stage is copied
const access = { canAdmin: () => {}, token: { getUserId: () => 1 } };
const unused = () => ({ first: async () => {}, whereNot: () => ({ first: async () => {} }) });
const gone = () => Object.assign(new Error("gone"), { code: "token-expired" });

it("names an upload past the limit that did not say its size as too large", async () => {
	const temp = path.join(root, "small-upload");
	const service = createMigrationService({
		knex: unused,
		store: { withLock: (run) => run(), tempPath: () => temp },
		receive: () => Promise.reject(Object.assign(new Error("too big"), { code: "too-large" })),
		maxUpload: 10,
	});
	await assert.rejects(service.upload(access, null), {
		code: "too-large",
		message_i18n: "migration.error.too-large",
	});
});

it("a session that ends while its stage is copied is an ended session", async () => {
	let taken = 0;
	const service = createMigrationService({
		knex: unused,
		store: {
			takeToken: () => {
				taken += 1;
				if (taken > 1) throw gone();
				return { kind: "migration", stageDir: path.join(root, "no-stage"), file: "npm" };
			},
		},
		backup: { takeOver: (_access, { prepare }) => prepare() },
	});
	await assert.rejects(service.apply(access, "token", { users: true, customNginx: true }), { code: "token-expired" });
});

it("an upload that breaks off leaves no file behind", async () => {
	const temp = path.join(root, "broken-upload");
	const service = createMigrationService({
		knex: unused,
		store: { withLock: (run) => run(), tempPath: () => temp },
		receive: async (_readable, file) => {
			await writeFile(file, "half");
			throw new Error("aborted");
		},
	});
	await assert.rejects(service.upload(access, null, { size: 100 }), { message: "aborted" });
	assert.equal(existsSync(temp), false);
});

it("a disk that is full while the stage is made is named as one", async () => {
	const old = await oldInstall();
	const temp = path.join(root, "full-upload");
	const work = path.join(root, "work");
	let made = 0;
	const createStageDir = async () => {
		made += 1;
		if (made > 1) throw Object.assign(new Error("no space left"), { code: "ENOSPC", syscall: "mkdir" });
		await mkdir(work);
		return work;
	};
	try {
		const bytes = await old.archive();
		const service = createMigrationService({
			knex: unused,
			store: { withLock: (run) => run(), tempPath: () => temp, createStageDir },
			receive: (_readable, file) => writeFile(file, bytes),
			log: { info: () => {}, warn: () => {}, error: () => {} },
		});
		await assert.rejects(service.upload(access, null, { size: bytes.length }), { code: "no-space" });
		assert.equal(existsSync(work), false);
	} finally {
		await old.cleanup();
	}
});
