import assert from "node:assert/strict";
import { createCipheriv, hkdfSync } from "node:crypto";
import { existsSync, readlinkSync } from "node:fs";
import { mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { it } from "node:test";
import { unknownMigrations } from "../internal/backup-shared.js";
import { openBackupFile, readHeader, writeBackupFile } from "../lib/backup/format.js";
import { createSerializer } from "../lib/serializer.js";
import { MIGRATIONS, setup } from "./support/backup-service.js";

process.env.TZ = "UTC";

const TIMEOUT = { timeout: 60_000 };
const PASSPHRASE = "correct horse battery staple";
const AUTO_NAME = /^npmpro-backup-npmpro-\d{8}-\d{6}-auto\.npmpro$/u;
const PLAIN_NAME = /^npmpro-backup-npmpro-\d{8}-\d{6}\.npmpro$/u;
const UNKNOWN_DIRECTIVE = /unknown directive/u;
const AUTO_IN_MESSAGE = /npmpro-backup-npmpro-\d{8}-\d{6}-auto\.npmpro/u;
const LOCATION_TABLE = /npmpro_location/u;
const UPLOAD_NAME = /^npmpro-backup-upload-\d{8}-\d{6}\.npmpro$/u;
const access = { canAdmin: () => true, token: { getUserId: () => 1 } };

const hostIds = async (knex) => (await knex("proxy_host").orderBy("id").pluck("id")).map(Number);

const customFile = (dataDir) => path.join(dataDir, "custom_nginx", "http.conf");

// the instance as the backup is made: proxy host #1 and a custom nginx file; afterwards it changes to host #2 and
// another file content
const backupThenChange = async (ctx, { secrets = true, types = ["proxy_hosts", "custom_nginx"] } = {}) => {
	await ctx.knex("proxy_host").insert({ id: 1, domain_names: '["one.example.com"]' });
	await mkdir(path.join(ctx.dataDir, "custom_nginx"), { recursive: true });
	await writeFile(customFile(ctx.dataDir), "# from the backup\n");
	const { entry } = await ctx.service.create(access, {
		types,
		secrets,
		passphrase: secrets ? PASSPHRASE : undefined,
		keep: true,
	});
	await ctx.knex("proxy_host").del();
	await ctx.knex("proxy_host").insert({ id: 2, domain_names: '["two.example.com"]' });
	await writeFile(customFile(ctx.dataDir), "# the instance\n");
	return entry;
};

const hasCode = (code) => (error) => error.code === code;

it("restores proxy hosts and custom nginx files from a backup with secrets", TIMEOUT, async () => {
	const ctx = await setup();
	try {
		const entry = await backupThenChange(ctx);
		assert.equal(entry.summary.secrets, true);
		assert.equal(entry.encrypted, true);
		const inspected = await ctx.service.inspect(access, entry.name, { passphrase: PASSPHRASE });
		assert.deepEqual(inspected.manifest.types, ["proxy_hosts", "custom_nginx"]);
		assert.equal(inspected.manifest.files, undefined);
		assert.deepEqual(inspected.preview.missingSecrets, []);
		const result = await ctx.service.restore(access, inspected.token, { types: ["proxy_hosts", "custom_nginx"] });
		assert.deepEqual(result.counts, { proxy_hosts: 1 });
		assert.equal(result.restartNeeded, false);
		assert.deepEqual(await hostIds(ctx.knex), [1]);
		assert.equal(await readFile(customFile(ctx.dataDir), "utf8"), "# from the backup\n");
		assert.equal(ctx.calls.test, 1);
		assert.equal(ctx.calls.reload, 1);
		assert.equal(ctx.calls.regenerate, 1);
		assert.equal(ctx.calls.applyAll, 1);
		assert.deepEqual([ctx.calls.pause, ctx.calls.resume, ctx.isPaused()], [1, 1, false]);
		assert.deepEqual([ctx.calls.ddnsPause, ctx.calls.ddnsResume, ctx.isDdnsPaused()], [1, 1, false]);
		const auto = await readdir(path.join(ctx.backupsDir, "auto"));
		assert.equal(auto.length, 1);
		assert.match(auto[0], AUTO_NAME);
		assert.deepEqual(
			ctx.calls.audit.map((item) => item.action),
			["created", "restored"],
		);
		const restored = ctx.calls.audit[1];
		assert.equal(restored.object_type, "backup");
		assert.equal(restored.meta.name, entry.name);
		assert.equal(JSON.stringify(ctx.calls.audit).includes(PASSPHRASE), false);
		// the stage is gone with the token
		await assert.rejects(
			ctx.service.check(access, inspected.token, { types: ["proxy_hosts"] }),
			hasCode("token-expired"),
		);
		assert.deepEqual(
			(await readdir(ctx.backupsDir)).filter((name) => name.startsWith(".")),
			[],
		);
	} finally {
		await ctx.cleanup();
	}
});

it("rolls back to the instance's state when nginx rejects the restored configuration", TIMEOUT, async () => {
	const ctx = await setup({
		test: (call) => {
			if (call === 1) throw new Error("nginx: [emerg] unknown directive in custom_nginx/http.conf");
		},
	});
	try {
		const entry = await backupThenChange(ctx);
		const { token } = await ctx.service.inspect(access, entry.name, { passphrase: PASSPHRASE });
		await assert.rejects(
			ctx.service.restore(access, token, { types: ["proxy_hosts", "custom_nginx"] }),
			(error) => {
				assert.equal(error.code, "nginx-failed");
				assert.match(error.message, UNKNOWN_DIRECTIVE);
				return true;
			},
		);
		assert.deepEqual(await hostIds(ctx.knex), [2]);
		assert.equal(await readFile(customFile(ctx.dataDir), "utf8"), "# the instance\n");
		assert.equal(ctx.calls.test, 2);
		assert.equal(ctx.calls.reload, 1);
		assert.deepEqual([ctx.calls.pause, ctx.calls.resume, ctx.isPaused()], [1, 1, false]);
		assert.deepEqual(
			ctx.calls.audit.map((item) => item.action),
			["created"],
		);
	} finally {
		await ctx.cleanup();
	}
});

it("refuses a second restore while one runs", TIMEOUT, async () => {
	let release;
	const held = new Promise((resolve) => {
		release = resolve;
	});
	let started;
	const running = new Promise((resolve) => {
		started = resolve;
	});
	const ctx = await setup({
		pause: () => {
			started();
			return held;
		},
	});
	try {
		const entry = await backupThenChange(ctx, { secrets: false });
		const { token } = await ctx.service.inspect(access, entry.name, {});
		const first = ctx.service.restore(access, token, { types: ["proxy_hosts"] });
		await running;
		await assert.rejects(ctx.service.restore(access, token, { types: ["proxy_hosts"] }), (error) => {
			assert.equal(error.code, "busy");
			assert.equal(error.status, 409);
			return true;
		});
		await assert.rejects(ctx.service.inspect(access, entry.name, {}), hasCode("busy"));
		release();
		await first;
		assert.deepEqual(await hostIds(ctx.knex), [1]);
	} finally {
		release();
		await ctx.cleanup();
	}
});

it("refuses an expired restore token", TIMEOUT, async () => {
	const ctx = await setup();
	try {
		const entry = await backupThenChange(ctx, { secrets: false });
		const { token } = await ctx.service.inspect(access, entry.name, {});
		ctx.clock.offset = 61_000;
		await assert.rejects(ctx.service.restore(access, token, { types: ["proxy_hosts"] }), hasCode("token-expired"));
		assert.deepEqual(await hostIds(ctx.knex), [2]);
		assert.equal(ctx.calls.pause, 0);
	} finally {
		await ctx.cleanup();
	}
});

it("refuses at inspect a backup of a newer database or a newer format", TIMEOUT, async () => {
	const newer = await setup({ migrations: [...MIGRATIONS, "20261101000000_later.js"] });
	const ctx = await setup({ root: newer.base });
	try {
		const entry = await backupThenChange(newer, { secrets: false });
		await assert.rejects(ctx.service.inspect(access, entry.name, {}), hasCode("newer-database"));

		const write = (name, headerSummary) =>
			writeBackupFile({
				source: Readable.from([Buffer.from("not read")]),
				file: path.join(ctx.backupsDir, name),
				mode: "none",
				summary: headerSummary,
			});
		const summary = { types: ["proxy_hosts"], counts: {}, created_at: new Date().toISOString(), secrets: false };
		await write("npmpro-backup-other-20261026-120000.npmpro", { ...summary, format: 2 });
		await assert.rejects(
			ctx.service.inspect(access, "npmpro-backup-other-20261026-120000.npmpro", {}),
			hasCode("newer-format"),
		);
		await write("npmpro-backup-other-20261026-120001.npmpro", { ...summary, format: 1, types: ["traffic"] });
		await assert.rejects(
			ctx.service.inspect(access, "npmpro-backup-other-20261026-120001.npmpro", {}),
			hasCode("invalid-archive"),
		);
		// nothing staged is left behind
		assert.deepEqual(
			(await readdir(ctx.backupsDir)).filter((name) => name.startsWith(".")),
			[],
		);
	} finally {
		await ctx.cleanup();
		await newer.cleanup();
		await rm(newer.base, { recursive: true, force: true });
	}
});

it("lists the types left out of a backup without secrets in the preview", TIMEOUT, async () => {
	const ctx = await setup();
	try {
		const entry = await backupThenChange(ctx, { secrets: false, types: ["users", "proxy_hosts"] });
		assert.equal(entry.encrypted, false);
		const { preview, token } = await ctx.service.inspect(access, entry.name, {});
		assert.deepEqual(preview.missingSecrets, ["users"]);
		assert.deepEqual((await ctx.service.check(access, token, { types: ["proxy_hosts"] })).missingSecrets, []);
		await assert.rejects(ctx.service.check(access, token, { types: ["custom_nginx"] }), hasCode("invalid-types"));
		ctx.service.cancel(access, token);
		await assert.rejects(ctx.service.check(access, token, { types: ["users"] }), hasCode("token-expired"));
	} finally {
		await ctx.cleanup();
	}
});

const certificateFiles = async (dataDir, id) => {
	const archive = path.join(dataDir, "tls/certbot/archive", `npm-${id}`);
	await mkdir(archive, { recursive: true });
	for (const name of ["cert1.pem", "chain1.pem", "fullchain1.pem", "privkey1.pem"]) {
		await writeFile(path.join(archive, name), `${name} of ${id}\n`);
	}
	const live = path.join(dataDir, "tls/certbot/live", `npm-${id}`);
	await mkdir(live, { recursive: true });
	for (const name of ["cert", "chain", "fullchain", "privkey"]) {
		await symlink(`../../archive/npm-${id}/${name}1.pem`, path.join(live, `${name}.pem`));
	}
};

it("links the instance's certificates again when a certificate restore is rolled back", TIMEOUT, async () => {
	const ctx = await setup({
		test: (call) => {
			if (call === 1) throw new Error("nginx: [emerg] cannot load certificate");
		},
	});
	try {
		await ctx.knex("certificate").insert({ id: 5, provider: "letsencrypt", nice_name: "backup" });
		await certificateFiles(ctx.dataDir, 5);
		const { entry } = await ctx.service.create(access, {
			types: ["certificates"],
			secrets: true,
			passphrase: PASSPHRASE,
			keep: true,
		});
		await ctx.knex("certificate").del();
		await rm(path.join(ctx.dataDir, "tls"), { recursive: true });
		await ctx.knex("certificate").insert({ id: 3, provider: "letsencrypt", nice_name: "instance" });
		await certificateFiles(ctx.dataDir, 3);

		const { token } = await ctx.service.inspect(access, entry.name, { passphrase: PASSPHRASE });
		await assert.rejects(ctx.service.restore(access, token, { types: ["certificates"] }), hasCode("nginx-failed"));
		assert.deepEqual((await ctx.knex("certificate").pluck("id")).map(Number), [3]);
		const live = path.join(ctx.dataDir, "tls/certbot/live");
		assert.deepEqual(await readdir(live), ["npm-3"]);
		assert.equal(readlinkSync(path.join(live, "npm-3", "cert.pem")), "../../archive/npm-3/cert1.pem");
		assert.equal(await readFile(path.join(live, "npm-3", "cert.pem"), "utf8"), "cert1.pem of 3\n");
		assert.equal(existsSync(path.join(ctx.dataDir, "tls/certbot/archive/npm-5")), false);
	} finally {
		await ctx.cleanup();
	}
});

it("checks the passphrase length, the chosen types and the counts", TIMEOUT, async () => {
	const ctx = await setup();
	try {
		await assert.rejects(
			ctx.service.create(access, { types: ["proxy_hosts"], secrets: true, passphrase: "short", keep: true }),
			hasCode("weak-passphrase"),
		);
		await assert.rejects(
			ctx.service.create(access, { types: ["traffic"], secrets: false, keep: true }),
			hasCode("invalid-types"),
		);
		await ctx.knex("certificate").insert([
			{ id: 1, provider: "letsencrypt" },
			{ id: 2, provider: "mtls" },
		]);
		await mkdir(path.join(ctx.dataDir, "custom_nginx"), { recursive: true });
		await writeFile(customFile(ctx.dataDir), "#\n");
		const { counts, certificateKinds } = await ctx.service.types(access);
		assert.equal(counts.certificates, 2);
		assert.equal(counts.users, 1);
		assert.equal(counts.custom_nginx, 1);
		assert.deepEqual(certificateKinds, { letsencrypt: 1, other: 0, mtls: 1 });
		const denied = {
			canAdmin: () => {
				throw Object.assign(new Error("Permission Denied"), { name: "PermissionError" });
			},
			token: { getUserId: () => 2 },
		};
		await assert.rejects(ctx.service.list(denied), { name: "PermissionError" });
	} finally {
		await ctx.cleanup();
	}
});

it("reports a wrong passphrase or a changed byte at inspect as such, not as an invalid archive", TIMEOUT, async () => {
	const ctx = await setup();
	try {
		const entry = await backupThenChange(ctx);
		await assert.rejects(
			ctx.service.inspect(access, entry.name, { passphrase: "a wrong passphrase" }),
			hasCode("wrong-passphrase"),
		);
		const file = path.join(ctx.backupsDir, entry.name);
		const bytes = await readFile(file);
		bytes[bytes.length - 40] ^= 1;
		await writeFile(file, bytes);
		await assert.rejects(
			ctx.service.inspect(access, entry.name, { passphrase: PASSPHRASE }),
			hasCode("wrong-passphrase"),
		);
		assert.deepEqual(
			(await readdir(ctx.backupsDir)).filter((name) => name.startsWith(".restore-")),
			[],
		);
	} finally {
		await ctx.cleanup();
	}
});

it("stores a download that is not kept as a pending file", TIMEOUT, async () => {
	const ctx = await setup();
	try {
		await ctx.knex("proxy_host").insert({ id: 1 });
		const created = await ctx.service.create(access, { types: ["proxy_hosts"], secrets: false, keep: false });
		assert.match(created.name, PLAIN_NAME);
		const file = ctx.service.takePending(access, created.pending);
		assert.ok(existsSync(file));
		assert.deepEqual(await ctx.service.list(access), []);
	} finally {
		await ctx.cleanup();
	}
});

it("compares the migrations as sets of names", () => {
	assert.deepEqual(unknownMigrations(["b.js", "a.js"], ["a.js", "b.js"]), []);
	assert.deepEqual(unknownMigrations(["a.js"], ["a.js", "b.js"]), []);
	// a malformed old name sorts after every new one: only the names count
	assert.deepEqual(unknownMigrations(["20261402145603_old.js", "20261101000000_new.js"], ["20261402145603_old.js"]), [
		"20261101000000_new.js",
	]);
	assert.deepEqual(unknownMigrations(undefined, []), []);
	assert.throws(() => unknownMigrations("a.js", []), hasCode("invalid-archive"));
});

it("finishes a restore while a running renewal waits on the runtime queue", { timeout: 20_000 }, async () => {
	// the runtime queue, as runtimeExclusive; a running renewal queues its stapling recovery there before it ends
	const queue = createSerializer();
	let renewalRan = false;
	const ctx = await setup({
		exclusive: queue,
		pause: () =>
			queue(() => {
				renewalRan = true;
			}),
	});
	try {
		const entry = await backupThenChange(ctx, { secrets: false });
		const { token } = await ctx.service.inspect(access, entry.name, {});
		const result = await ctx.service.restore(access, token, { types: ["proxy_hosts"] });
		assert.equal(renewalRan, true);
		assert.deepEqual(result.counts, { proxy_hosts: 1 });
		assert.deepEqual([ctx.calls.pause, ctx.calls.resume, ctx.isPaused()], [1, 1, false]);
	} finally {
		await ctx.cleanup();
	}
});

it("accepts a backup whose migrations the instance has all run", TIMEOUT, async () => {
	const older = await setup({ migrations: [MIGRATIONS[0]] });
	const ctx = await setup({ root: older.base });
	try {
		const entry = await backupThenChange(older, { secrets: false });
		const { manifest, token } = await ctx.service.inspect(access, entry.name, {});
		assert.deepEqual(manifest.db_migrations, [MIGRATIONS[0]]);
		ctx.service.cancel(access, token);
		const same = await older.service.inspect(access, entry.name, {});
		assert.equal(typeof same.token, "string");
	} finally {
		await ctx.cleanup();
		await older.cleanup();
		await rm(older.base, { recursive: true, force: true });
	}
});

it("reports hosts nginx rejected in the regeneration without rolling back", TIMEOUT, async () => {
	const ctx = await setup({
		regenerated: (knex) =>
			knex("proxy_host")
				.where({ id: 1 })
				.update({ npmpro_nginx_online: 0, npmpro_nginx_err: "x".repeat(600) }),
	});
	try {
		const entry = await backupThenChange(ctx, { secrets: false });
		const { token } = await ctx.service.inspect(access, entry.name, {});
		const result = await ctx.service.restore(access, token, { types: ["proxy_hosts"] });
		assert.deepEqual(result.offlineHosts, [
			{ type: "proxy_host", id: 1, domain: "one.example.com", error: "x".repeat(500) },
		]);
		assert.deepEqual(await hostIds(ctx.knex), [1]);
		assert.deepEqual([ctx.calls.test, ctx.calls.reload], [1, 1]);
		assert.equal(ctx.calls.audit.at(-1).meta.offline_hosts, 1);
	} finally {
		await ctx.cleanup();
	}
});

it(
	"reports settings that need a restart, failed runtime groups and reloads the restored settings",
	TIMEOUT,
	async () => {
		const ctx = await setup({ failedGroups: { network: new Error("could not fetch the Cloudflare ranges") } });
		try {
			await ctx.knex("setting").insert([
				{ id: "logs", meta: JSON.stringify({ goaccess: true }) },
				{ id: "oidc", meta: JSON.stringify({ enabled: false }) },
				{ id: "monitoring", meta: "{}" },
				{ id: "geoip", meta: "{}" },
			]);
			const types = ["settings_runtime", "settings_oidc", "settings_monitoring"];
			const { entry } = await ctx.service.create(access, { types, secrets: false, keep: true });
			const { token } = await ctx.service.inspect(access, entry.name, {});
			const result = await ctx.service.restore(access, token, { types });
			assert.equal(result.restartNeeded, true);
			assert.deepEqual(result.runtimeFailed, ["network"]);
			assert.deepEqual(ctx.calls.reloaded, ["oidc", "monitoring"]);
			assert.deepEqual(result.offlineHosts, []);
		} finally {
			await ctx.cleanup();
		}
	},
);

it("names the automatic backup when the rollback fails too", TIMEOUT, async () => {
	const ctx = await setup({
		test: () => {
			throw new Error("nginx: [emerg] broken");
		},
	});
	try {
		const entry = await backupThenChange(ctx, { secrets: false });
		const { token } = await ctx.service.inspect(access, entry.name, {});
		await assert.rejects(ctx.service.restore(access, token, { types: ["proxy_hosts"] }), (error) => {
			assert.equal(error.code, "rollback-failed");
			assert.equal(error.status, 500);
			assert.match(error.message, AUTO_IN_MESSAGE);
			return true;
		});
		assert.deepEqual([ctx.calls.pause, ctx.calls.resume, ctx.isPaused()], [1, 1, false]);
	} finally {
		await ctx.cleanup();
	}
});

it("rolls back an internal failure without showing its message", TIMEOUT, async () => {
	const ctx = await setup({
		regenerated: (_knex, call) =>
			call === 1 ? Promise.reject(new Error("connection to db.internal:5432 failed")) : Promise.resolve(),
	});
	try {
		const entry = await backupThenChange(ctx, { secrets: false });
		const { token } = await ctx.service.inspect(access, entry.name, {});
		await assert.rejects(
			ctx.service.restore(access, token, { types: ["proxy_hosts", "custom_nginx"] }),
			(error) => {
				assert.equal(error.code, "restore-failed");
				assert.equal(error.message.includes("db.internal"), false);
				return true;
			},
		);
		assert.deepEqual(await hostIds(ctx.knex), [2]);
		assert.equal(await readFile(customFile(ctx.dataDir), "utf8"), "# the instance\n");
		assert.deepEqual([ctx.calls.test, ctx.calls.reload], [1, 1]);
	} finally {
		await ctx.cleanup();
	}
});

it("reports a failure before the database commit as a restore that changed nothing", TIMEOUT, async () => {
	const ctx = await setup();
	try {
		const entry = await backupThenChange(ctx, { secrets: false });
		const { token } = await ctx.service.inspect(access, entry.name, {});
		// the inserts of the proxy hosts fail inside the transaction
		await ctx.knex.schema.dropTable("npmpro_location");
		await assert.rejects(
			ctx.service.restore(access, token, { types: ["proxy_hosts", "custom_nginx"] }),
			(error) => {
				assert.equal(error.code, "restore-failed");
				assert.equal(error.public, true);
				assert.equal(error.message, "The restore failed and nothing was changed");
				assert.match(error.cause.message, LOCATION_TABLE);
				return true;
			},
		);
		assert.deepEqual(await hostIds(ctx.knex), [2]);
		assert.equal(await readFile(customFile(ctx.dataDir), "utf8"), "# the instance\n");
		assert.deepEqual([ctx.calls.test, ctx.calls.reload, ctx.calls.regenerate], [0, 0, 0]);
		assert.deepEqual([ctx.calls.pause, ctx.calls.resume, ctx.isPaused()], [1, 1, false]);
	} finally {
		await ctx.cleanup();
	}
});

// MySQL and MariaDB write the refused value of a duplicate into the message
const duplicate = () =>
	Object.assign(new Error("insert into `user` - Duplicate entry 'racename' for key 'user.user_npmpro_username_uq'"), {
		code: "ER_DUP_ENTRY",
	});

// the nth transaction from now fails with error after its statements, so it rolls back
const failTransaction = (knex, nth, error) => {
	const real = knex.transaction.bind(knex);
	let call = 0;
	const transaction = (work) => {
		call += 1;
		if (call !== nth) return real(work);
		return real(async (trx) => {
			await work(trx);
			throw error;
		});
	};
	// knex defines the property as read only
	Object.defineProperty(knex, "transaction", { configurable: true, value: transaction });
};

const collected = () => {
	const lines = [];
	const add = (line) => lines.push(line);
	return { lines, log: { info: add, warn: add, error: add } };
};

// the first transaction is the export of the automatic backup, the second the database step
for (const mode of ["replace", "merge"]) {
	it(`logs no value of a duplicate that the ${mode} database step was refused`, TIMEOUT, async () => {
		const { lines, log } = collected();
		const ctx = await setup({ log });
		try {
			const entry = await backupThenChange(ctx, { secrets: false, types: ["proxy_hosts"] });
			const { token } = await ctx.service.inspect(access, entry.name, {});
			const options = { mode, types: ["proxy_hosts"] };
			const admin = { ...access, isAdmin: true, can: () => true, visibility: "all" };
			if (mode === "merge") options.planHash = (await ctx.service.plan(admin, token, options)).hash;
			failTransaction(ctx.knex, 2, duplicate());
			const what = mode === "merge" ? "merge" : "restore";
			await assert.rejects(ctx.service.restore(admin, token, options), (error) => {
				assert.equal(error.code, "restore-failed");
				assert.equal(error.message, `The ${what} failed and nothing was changed`);
				return true;
			});
			assert.deepEqual(lines, [`The ${what} failed before any change: a value is already in use (ER_DUP_ENTRY)`]);
			assert.deepEqual(await hostIds(ctx.knex), [2]);
		} finally {
			await ctx.cleanup();
		}
	});
}

it("logs no value of a duplicate that the rollback was refused", TIMEOUT, async () => {
	const { lines, log } = collected();
	const ctx = await setup({
		log,
		test: () => {
			throw new Error("nginx: [emerg] broken");
		},
	});
	try {
		const entry = await backupThenChange(ctx, { secrets: false });
		const { token } = await ctx.service.inspect(access, entry.name, {});
		failTransaction(ctx.knex, 3, duplicate());
		await assert.rejects(
			ctx.service.restore(access, token, { types: ["proxy_hosts"] }),
			hasCode("rollback-failed"),
		);
		assert.deepEqual(lines, [
			"The restore failed, rolling back: nginx: [emerg] broken",
			"The rollback failed: a value is already in use (ER_DUP_ENTRY)",
		]);
	} finally {
		await ctx.cleanup();
	}
});

it("reports a committed restore as done when its audit log entry cannot be written", TIMEOUT, async () => {
	const ctx = await setup({
		audited: (entry) =>
			entry.action === "restored" ? Promise.reject(new Error("audit table locked")) : Promise.resolve(),
	});
	try {
		const entry = await backupThenChange(ctx, { secrets: false });
		const { token } = await ctx.service.inspect(access, entry.name, {});
		const result = await ctx.service.restore(access, token, { types: ["proxy_hosts", "custom_nginx"] });
		assert.deepEqual(result.counts, { proxy_hosts: 1 });
		assert.deepEqual(await hostIds(ctx.knex), [1]);
		assert.equal(await readFile(customFile(ctx.dataDir), "utf8"), "# from the backup\n");
	} finally {
		await ctx.cleanup();
	}
});

it("keeps the admin's picture and gives a moved user's picture its new id", TIMEOUT, async () => {
	const ctx = await setup();
	const picture = (folder, name) => path.join(ctx.dataDir, "public", folder, name);
	try {
		await ctx.knex("user").where({ id: 1 }).update({ avatar: "/images/avatar/1.png?v=1" });
		await ctx.knex("user").insert({ id: 2, email: "two@example.com", name: "Two", roles: "[]" });
		await mkdir(path.join(ctx.dataDir, "public", "avatar"), { recursive: true });
		await writeFile(picture("avatar", "1.png"), "first admin");
		await writeFile(picture("avatar", "2.png"), "two");
		const { entry } = await ctx.service.create(access, { types: ["users"], secrets: false, keep: true });
		// another admin on the same id restores it: the backup's user #1 is someone else to them
		await ctx.knex("user").where({ id: 1 }).update({ email: "second@example.com" });
		await writeFile(picture("avatar", "1.png"), "second admin");
		await mkdir(path.join(ctx.dataDir, "public", "gravatar"), { recursive: true });
		for (const name of ["1.png", "2.png", "3.png"]) await writeFile(picture("gravatar", name), "cached");
		const { token } = await ctx.service.inspect(access, entry.name, {});
		await ctx.service.restore(access, token, { types: ["users"] });

		const moved = await ctx.knex("user").where({ email: "admin@example.com" }).first();
		assert.equal(moved.id, 3);
		assert.equal(moved.avatar, "/images/avatar/3.png?v=1");
		assert.equal(await readFile(picture("avatar", "1.png"), "utf8"), "second admin");
		assert.equal(await readFile(picture("avatar", "3.png"), "utf8"), "first admin");
		assert.equal(await readFile(picture("avatar", "2.png"), "utf8"), "two");
		assert.deepEqual(await readdir(path.join(ctx.dataDir, "public", "gravatar")), ["1.png"]);
	} finally {
		await ctx.cleanup();
	}
});

it("keeps the admin's picture when a users restore is rolled back", TIMEOUT, async () => {
	const ctx = await setup({
		test: (call) => {
			if (call === 1) throw new Error("nginx: [emerg] broken");
		},
	});
	const picture = (name) => path.join(ctx.dataDir, "public", "avatar", name);
	try {
		await ctx.knex("user").insert({ id: 2, email: "two@example.com", name: "Two", roles: "[]" });
		await mkdir(path.join(ctx.dataDir, "public", "avatar"), { recursive: true });
		await writeFile(picture("1.png"), "first admin");
		await writeFile(picture("2.png"), "two");
		const { entry } = await ctx.service.create(access, { types: ["users"], secrets: false, keep: true });
		await ctx.knex("user").where({ id: 1 }).update({ email: "second@example.com" });
		await writeFile(picture("1.png"), "second admin");
		await writeFile(picture("2.png"), "two now");
		const { token } = await ctx.service.inspect(access, entry.name, {});
		await assert.rejects(ctx.service.restore(access, token, { types: ["users"] }), hasCode("nginx-failed"));
		assert.deepEqual((await readdir(path.join(ctx.dataDir, "public", "avatar"))).sort(), ["1.png", "2.png"]);
		assert.equal(await readFile(picture("1.png"), "utf8"), "second admin");
		assert.equal(await readFile(picture("2.png"), "utf8"), "two now");
		assert.deepEqual(
			(await ctx.knex("user").orderBy("id")).map((row) => row.email),
			["second@example.com", "two@example.com"],
		);
	} finally {
		await ctx.cleanup();
	}
});

const dotFiles = async (dir) => (await readdir(dir)).filter((name) => name.startsWith("."));

it("stores uploads under their own name and refuses too large or foreign files", TIMEOUT, async () => {
	const ctx = await setup({ maxUpload: 64 * 1024 });
	try {
		await ctx.knex("proxy_host").insert({ id: 1 });
		const { entry } = await ctx.service.create(access, { types: ["proxy_hosts"], secrets: false, keep: true });
		const bytes = await readFile(path.join(ctx.backupsDir, entry.name));
		await ctx.service.remove(access, entry.name);

		const stored = await ctx.service.upload(access, Readable.from([bytes]), { name: entry.name });
		assert.equal(stored.name, entry.name);
		assert.deepEqual(stored.summary.types, ["proxy_hosts"]);
		const again = await ctx.service.upload(access, Readable.from([bytes]), { name: entry.name });
		assert.equal(again.name, entry.name.replace(".npmpro", "-2.npmpro"));
		const renamed = await ctx.service.upload(access, Readable.from([bytes]), { name: "../backup.npmpro" });
		assert.match(renamed.name, UPLOAD_NAME);
		assert.deepEqual(
			ctx.calls.audit.filter((item) => item.action === "uploaded").map((item) => item.meta.name),
			[stored.name, again.name, renamed.name],
		);

		await assert.rejects(
			ctx.service.upload(access, Readable.from([Buffer.alloc(100 * 1024)]), { name: entry.name }),
			(error) => {
				assert.equal(error.code, "too-large");
				assert.equal(error.status, 413);
				return true;
			},
		);
		await assert.rejects(
			ctx.service.upload(access, Readable.from([Buffer.from("not a backup at all")]), {}),
			hasCode("not-a-backup"),
		);
		const autoNamed = await ctx.service.upload(access, Readable.from([bytes]), {
			name: "npmpro-backup-x-20261026-101500-auto.npmpro",
		});
		assert.equal(autoNamed.name, "npmpro-backup-x-20261026-101500.npmpro");
		assert.equal(autoNamed.auto, false);
		assert.ok(existsSync(path.join(ctx.backupsDir, autoNamed.name)));
		const scheduled = await ctx.service.upload(access, Readable.from([bytes]), {
			name: "npmpro-backup-x-20261028-120000-s5.npmpro",
		});
		assert.equal(scheduled.name, "npmpro-backup-x-20261028-120000.npmpro");
		assert.equal(scheduled.schedule_id, null);
		assert.deepEqual(await dotFiles(ctx.backupsDir), []);
		assert.equal((await ctx.service.list(access)).length, 5);
	} finally {
		await ctx.cleanup();
	}
});

it("reports hosts of types that were not restored when the regeneration took them offline", TIMEOUT, async () => {
	const ctx = await setup({
		regenerated: (knex) =>
			knex("proxy_host").where({ id: 2 }).update({ npmpro_nginx_online: 0, npmpro_nginx_err: "no certificate" }),
	});
	try {
		await ctx.knex("access_list").insert({ id: 4, name: "office" });
		const { entry } = await ctx.service.create(access, { types: ["access_lists"], secrets: false, keep: true });
		await ctx.knex("proxy_host").insert({ id: 2, domain_names: '["two.example.com"]' });
		const { token } = await ctx.service.inspect(access, entry.name, {});
		const result = await ctx.service.restore(access, token, { types: ["access_lists"] });
		assert.deepEqual(result.offlineHosts, [
			{ type: "proxy_host", id: 2, domain: "two.example.com", error: "no certificate" },
		]);
		assert.equal(ctx.calls.audit.at(-1).meta.offline_hosts, 1);
	} finally {
		await ctx.cleanup();
	}
});

it("finishes a restore when the offline hosts cannot be read", TIMEOUT, async () => {
	const ctx = await setup({ regenerated: (knex) => knex.schema.dropTable("stream") });
	try {
		const entry = await backupThenChange(ctx, { secrets: false });
		const { token } = await ctx.service.inspect(access, entry.name, {});
		const result = await ctx.service.restore(access, token, { types: ["proxy_hosts"] });
		assert.deepEqual(result.offlineHosts, []);
		assert.deepEqual(await hostIds(ctx.knex), [1]);
		assert.equal(ctx.calls.audit.at(-1).action, "restored");
	} finally {
		await ctx.cleanup();
	}
});

// a fake regeneration that takes every enabled proxy host offline while custom_nginx/server_proxy.conf is broken,
// as nginx -t of each host's config does, and brings them back online otherwise
const BROKEN_SERVER_FILE = "this_is_not_a_directive on;;\n";
const BROKEN_HOSTS = /one\.example\.com/u;
const regenerateWithServerFile = (dataDir) => async (knex) => {
	const file = path.join(dataDir, "custom_nginx", "server_proxy.conf");
	const content = existsSync(file) ? await readFile(file, "utf8") : "";
	const broken = content.includes("this_is_not_a_directive");
	await knex("proxy_host")
		.where("enabled", 1)
		.update(
			broken
				? {
						npmpro_nginx_online: 0,
						npmpro_nginx_err:
							'nginx: [emerg] unknown directive "this_is_not_a_directive" in /data/custom_nginx/server_proxy.conf:1',
					}
				: { npmpro_nginx_online: 1, npmpro_nginx_err: "" },
		);
};

// The backup holds host 1 with a server file nginx rejects. onInstance is the host the instance has when the file is
// restored on it: the same host 1, or another host 2 that was not in the backup.
const rollsBackBrokenServerFile = async ({ onInstance }) => {
	const holder = {};
	const ctx = await setup({ regenerated: (knex) => regenerateWithServerFile(holder.dataDir)(knex) });
	holder.dataDir = ctx.dataDir;
	const serverFile = path.join(ctx.dataDir, "custom_nginx", "server_proxy.conf");
	try {
		await ctx.knex("proxy_host").insert({ id: 1, domain_names: '["one.example.com"]' });
		await mkdir(path.join(ctx.dataDir, "custom_nginx"), { recursive: true });
		await writeFile(serverFile, BROKEN_SERVER_FILE);
		const { entry } = await ctx.service.create(access, {
			types: ["proxy_hosts", "custom_nginx"],
			secrets: false,
			keep: true,
		});
		if (onInstance === 2) {
			// the instance the file is restored on has another host and a good file
			await ctx.knex("proxy_host").del();
			await ctx.knex("proxy_host").insert({ id: 2, domain_names: '["two.example.com"]' });
		}
		await writeFile(serverFile, "# the instance\n");
		const { token } = await ctx.service.inspect(access, entry.name, {});
		await assert.rejects(
			ctx.service.restore(access, token, { types: ["proxy_hosts", "custom_nginx"] }),
			(error) => {
				assert.equal(error.code, "nginx-failed");
				assert.match(error.message, BROKEN_HOSTS);
				if (onInstance === 1) assert.match(error.message, UNKNOWN_DIRECTIVE);
				return true;
			},
		);
		assert.equal(await readFile(serverFile, "utf8"), "# the instance\n");
		assert.deepEqual(await hostIds(ctx.knex), [onInstance]);
		assert.equal(Number((await ctx.knex("proxy_host").where({ id: onInstance }).first()).npmpro_nginx_online), 1);
		assert.equal(
			ctx.calls.audit.some((item) => item.action === "restored"),
			false,
		);
		if (onInstance === 1) assert.deepEqual([ctx.calls.pause, ctx.calls.resume, ctx.isPaused()], [1, 1, false]);
	} finally {
		await ctx.cleanup();
	}
};

it(
	"rolls back a restore whose custom nginx file takes hosts offline, also hosts that were not on the instance",
	TIMEOUT,
	async () => {
		await rollsBackBrokenServerFile({ onInstance: 1 });
		await rollsBackBrokenServerFile({ onInstance: 2 });
	},
);

it("finishes a restore without custom nginx files that leaves a host offline", TIMEOUT, async () => {
	const ctx = await setup({
		regenerated: (knex) =>
			knex("proxy_host").where({ id: 1 }).update({ npmpro_nginx_online: 0, npmpro_nginx_err: "no certificate" }),
	});
	try {
		await ctx.knex("proxy_host").insert({ id: 1, domain_names: '["one.example.com"]' });
		const { entry } = await ctx.service.create(access, { types: ["proxy_hosts"], secrets: false, keep: true });
		const { token } = await ctx.service.inspect(access, entry.name, {});
		const result = await ctx.service.restore(access, token, { types: ["proxy_hosts"] });
		assert.deepEqual(result.offlineHosts, [
			{ type: "proxy_host", id: 1, domain: "one.example.com", error: "no certificate" },
		]);
	} finally {
		await ctx.cleanup();
	}
});

it("a scheduled run writes the file under the schedule's name with its protection", async () => {
	const { service, store, cleanup } = await setup();
	try {
		const one = await service.scheduledBackup({
			scheduleId: 3,
			types: ["proxy_hosts"],
			protection: "instance_key",
			userId: 1,
		});
		assert.match(one.name, /^npmpro-backup-npmpro-\d{8}-\d{6}-s3\.npmpro$/u);
		assert.ok(one.size > 0);
		const listed = (await store.list()).find((item) => item.name === one.name);
		assert.equal(listed.schedule_id, 3);
		assert.equal(listed.instance_key, true);
		assert.equal(listed.summary.secrets, true);
		const none = await service.scheduledBackup({
			scheduleId: 3,
			types: ["proxy_hosts"],
			protection: "none",
			userId: 1,
		});
		const plain = (await store.list()).find((item) => item.name === none.name);
		assert.equal(plain.encrypted, false);
		assert.equal(plain.summary.secrets, false);
		await assert.rejects(
			service.scheduledBackup({
				scheduleId: 3,
				types: ["proxy_hosts"],
				protection: "passphrase",
				passphrase: "short",
				userId: 1,
			}),
			(err) => err.code === "weak-passphrase",
		);
	} finally {
		await cleanup();
	}
});

it("a scheduled run waits for nobody: the busy lock refuses it", async () => {
	const { service, store, cleanup } = await setup();
	try {
		let release;
		const held = store.withLock(
			() =>
				new Promise((resolve) => {
					release = resolve;
				}),
		);
		await assert.rejects(
			service.scheduledBackup({ scheduleId: 1, types: ["proxy_hosts"], protection: "none", userId: 1 }),
			(err) => err.code === "busy" && err.status === 409,
		);
		release();
		await held;
	} finally {
		await cleanup();
	}
});

it("a failed scheduled run leaves no file", async () => {
	const { service, store, backupsDir, cleanup } = await setup();
	try {
		await assert.rejects(
			service.scheduledBackup({ scheduleId: 1, types: ["nope"], protection: "none", userId: 1 }),
		);
		assert.equal((await store.list()).length, 0);
		assert.deepEqual(await readdir(backupsDir), []);
	} finally {
		await cleanup();
	}
});

const instanceBackup = (ctx) =>
	ctx.service.scheduledBackup({
		scheduleId: 1,
		types: ["proxy_hosts"],
		protection: "instance_key",
		userId: 1,
	});

it("restoring an instance-key file on another instance fails with unknown-key", async () => {
	const first = await setup({ instanceKey: Buffer.alloc(32, 1) });
	const second = await setup({ root: first.base, instanceKey: Buffer.alloc(32, 2) });
	try {
		const { name } = await instanceBackup(first);
		await assert.rejects(
			second.service.inspect(access, name),
			(err) => err.code === "unknown-key" && err.message_i18n === "backup.error.unknown-key",
		);
		assert.equal((await second.store.list())[0].key, "unknown");
		// the instance that made it still restores it
		assert.ok((await first.service.inspect(access, name)).token);
		assert.equal((await first.store.list())[0].key, "current");
	} finally {
		await second.cleanup();
		await first.cleanup();
	}
});

it("an instance file made with a key that is now retired still restores", async () => {
	const oldKey = Buffer.alloc(32, 1);
	const first = await setup({ instanceKey: oldKey });
	const second = await setup({ root: first.base, instanceKey: Buffer.alloc(32, 2), retired: [oldKey] });
	try {
		const { name } = await instanceBackup(first);
		assert.ok((await second.service.inspect(access, name)).token);
		assert.equal((await second.store.list())[0].key, "retired");
	} finally {
		await second.cleanup();
		await first.cleanup();
	}
});

it("an instance file whose key id matches but whose body is damaged is a damaged file, not unknown-key", async () => {
	const ctx = await setup({ instanceKey: Buffer.alloc(32, 1), retired: [Buffer.alloc(32, 5)] });
	try {
		const { name } = await instanceBackup(ctx);
		const file = ctx.store.pathOf(name);
		const bytes = await readFile(file);
		const at = bytes.length - 40;
		bytes[at] = 255 - bytes[at];
		await writeFile(file, bytes);
		await assert.rejects(ctx.service.inspect(access, name), (err) => err.code === "wrong-passphrase");
	} finally {
		await ctx.cleanup();
	}
});

// an instance file as the writer made it before key ids: the same bytes under a header without key_id
const withoutKeyId = async (ctx, name, key) => {
	const file = ctx.store.pathOf(name);
	const { header } = await readHeader(file);
	const plain = await buffer(await openBackupFile({ file, instanceKey: key }));
	const { key_id: _keyId, ...old } = header;
	const head = Buffer.concat([Buffer.from("NPMPROBK"), Buffer.alloc(4), Buffer.from(JSON.stringify(old))]);
	head.writeUInt32BE(head.length - 12, 8);
	const cipher = createCipheriv(
		"aes-256-gcm",
		Buffer.from(hkdfSync("sha256", key, Buffer.from(old.salt, "base64"), "npmpro-backup-auto", 32)),
		Buffer.from(old.iv, "base64"),
	);
	cipher.setAAD(head);
	await writeFile(file, Buffer.concat([head, cipher.update(plain), cipher.final(), cipher.getAuthTag()]));
};

it("an instance file without a key id tries the current key, then the retired ones", async () => {
	const oldKey = Buffer.alloc(32, 1);
	const first = await setup({ instanceKey: oldKey });
	const rotated = await setup({
		root: first.base,
		instanceKey: Buffer.alloc(32, 2),
		retired: [Buffer.alloc(32, 5), oldKey],
	});
	const alone = await setup({ root: first.base, instanceKey: Buffer.alloc(32, 2) });
	try {
		const { name } = await instanceBackup(first);
		await withoutKeyId(first, name, oldKey);
		assert.equal((await readHeader(first.store.pathOf(name))).header.key_id, undefined);
		assert.ok((await rotated.service.inspect(access, name)).token);
		assert.equal((await rotated.store.list())[0].key, "retired");
		// no retired key: unknown-key, and the file counts as made with the current key
		await assert.rejects(alone.service.inspect(access, name), (err) => err.code === "unknown-key");
		assert.equal((await alone.store.list())[0].key, "current");
		assert.ok((await first.service.inspect(access, name)).token);
	} finally {
		await alone.cleanup();
		await rotated.cleanup();
		await first.cleanup();
	}
});

// a schedule #3 on the instance, a backup of the schedules, and a stored file of schedule #3 made after it
const schedulesThenFile = async (ctx) => {
	await ctx.knex("npmpro_backup_schedule").insert({
		id: 3,
		created_on: "2026-10-01 00:00:00",
		modified_on: "2026-10-01 00:00:00",
		owner_user_id: 1,
		name: "Nightly",
		enabled: 1,
		frequency: "daily",
		time: "03:00",
		types: JSON.stringify(["proxy_hosts"]),
		protection: "none",
		keep: 2,
	});
	const { entry } = await ctx.service.create(access, {
		types: ["backup_schedules"],
		secrets: true,
		passphrase: PASSPHRASE,
		keep: true,
	});
	const scheduled = "npmpro-backup-npmpro-20261020-030000-s3.npmpro";
	await writeBackupFile({
		source: Readable.from([Buffer.from("scheduled")]),
		file: path.join(ctx.backupsDir, scheduled),
		mode: "none",
		summary: { format: 1, types: [], counts: {}, created_at: "2026-10-20T03:00:00Z", npmpro_version: "1.0.0" },
	});
	return { entry, scheduled };
};

const storedNames = async (ctx) =>
	(await readdir(ctx.backupsDir)).filter((name) => name.endsWith(".npmpro")).sort((a, b) => a.localeCompare(b));

it("a replace restore of the schedules detaches the stored files of the schedules before it", TIMEOUT, async () => {
	const ctx = await setup();
	try {
		const { entry, scheduled } = await schedulesThenFile(ctx);
		const content = await readFile(path.join(ctx.backupsDir, scheduled));
		const { token } = await ctx.service.inspect(access, entry.name, { passphrase: PASSPHRASE });
		const result = await ctx.service.restore(access, token, { types: ["backup_schedules"] });
		assert.deepEqual(result.counts, { backup_schedules: 1 });
		const names = await storedNames(ctx);
		assert.equal(
			names.some((name) => name.includes("-s")),
			false,
		);
		assert.ok(names.includes("npmpro-backup-npmpro-20261020-030000.npmpro"));
		assert.deepEqual(
			await readFile(path.join(ctx.backupsDir, "npmpro-backup-npmpro-20261020-030000.npmpro")),
			content,
		);
		assert.deepEqual(await ctx.store.scheduleFiles(3), []);
	} finally {
		await ctx.cleanup();
	}
});

it("a merge restore of the schedules leaves the stored files with their schedules", TIMEOUT, async () => {
	const ctx = await setup();
	try {
		const { entry, scheduled } = await schedulesThenFile(ctx);
		await ctx.knex("npmpro_backup_schedule").where({ id: 3 }).update({ keep: 4 });
		const { token } = await ctx.service.inspect(access, entry.name, { passphrase: PASSPHRASE });
		const types = ["backup_schedules"];
		const plan = await ctx.service.plan(access, token, { mode: "merge", types, choices: { "schedule:3": "take" } });
		assert.equal(plan.items[0].action, "take");
		await ctx.service.restore(access, token, {
			mode: "merge",
			types,
			choices: { "schedule:3": "take" },
			planHash: plan.hash,
		});
		assert.equal(Number((await ctx.knex("npmpro_backup_schedule").where({ id: 3 }).first()).keep), 2);
		assert.ok((await storedNames(ctx)).includes(scheduled));
	} finally {
		await ctx.cleanup();
	}
});

it("a restore pauses the notifications, cleans up, then resumes", TIMEOUT, async () => {
	const ctx = await setup();
	try {
		const entry = await backupThenChange(ctx);
		const { token } = await ctx.service.inspect(access, entry.name, { passphrase: PASSPHRASE });
		await ctx.service.restore(access, token, { types: ["proxy_hosts"] });
		assert.deepEqual(ctx.calls.notify, ["pause", "clear proxy_hosts", "cleanup", "resume"]);
	} finally {
		await ctx.cleanup();
	}
});

it("a failed restore still cleans up and resumes, and its error is the one thrown", TIMEOUT, async () => {
	const ctx = await setup({
		test: (call) => {
			if (call === 1) throw new Error("nginx: [emerg] unknown directive");
		},
		notifyCleanup: () => Promise.reject(new Error("cleanup broke")),
	});
	try {
		const entry = await backupThenChange(ctx);
		const { token } = await ctx.service.inspect(access, entry.name, { passphrase: PASSPHRASE });
		await assert.rejects(ctx.service.restore(access, token, { types: ["proxy_hosts"] }), hasCode("nginx-failed"));
		assert.deepEqual(ctx.calls.notify, ["pause", "clear proxy_hosts", "cleanup", "resume"]);
	} finally {
		await ctx.cleanup();
	}
});

it("a cleanup that throws does not change the result of a restore", TIMEOUT, async () => {
	const ctx = await setup({ notifyCleanup: () => Promise.reject(new Error("cleanup broke")) });
	try {
		const entry = await backupThenChange(ctx);
		const { token } = await ctx.service.inspect(access, entry.name, { passphrase: PASSPHRASE });
		const result = await ctx.service.restore(access, token, { types: ["proxy_hosts"] });
		assert.deepEqual(result.counts, { proxy_hosts: 1 });
		assert.deepEqual(ctx.calls.notify, ["pause", "clear proxy_hosts", "cleanup", "resume"]);
	} finally {
		await ctx.cleanup();
	}
});

it("a restore waits for the notification pause before it changes anything", TIMEOUT, async () => {
	let release;
	const gate = new Promise((resolve) => {
		release = resolve;
	});
	const ctx = await setup({ notifyPause: () => gate });
	try {
		const entry = await backupThenChange(ctx);
		const { token } = await ctx.service.inspect(access, entry.name, { passphrase: PASSPHRASE });
		const running = ctx.service.restore(access, token, { types: ["proxy_hosts"] });
		await new Promise((resolve) => setTimeout(resolve, 50));
		assert.deepEqual(await hostIds(ctx.knex), [2]);
		release();
		await running;
		assert.deepEqual(await hostIds(ctx.knex), [1]);
	} finally {
		await ctx.cleanup();
	}
});
