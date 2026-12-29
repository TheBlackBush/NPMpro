import "./support/secret-key-env.js";
import assert from "node:assert/strict";
import { it } from "node:test";
import knexFactory from "knex";
import { knexConfigOf } from "../lib/database/knex-config.js";
import {
	CONVERSION_STEPS,
	convertDevelopDatabase,
	DEVELOP_KNOWN,
	DEVELOP_ONLY,
	finishConversion,
	inspectMigrations,
	prepareMigrations,
	RESTORED_OLD,
} from "../lib/database/legacy-develop.js";
import errs from "../lib/error.js";
import { quoteLocation } from "../lib/nginx-quote.js";
import { migratedSqlite, tempSqlite } from "./support/database.js";
import { DEVELOP_MIGRATION_NAMES, developSqlite, FIXTURE } from "./support/legacy-develop.js";
import { migrateRest, schemaSnapshot, structureOf } from "./support/migrations.js";

const EMPTY_STRING_DEFAULT = /''/u;
const NONE = /none/u;
const TEXT_COLUMN = /char/iu;
const SIX_MODES = ["off_auto", "on_auto", "on_forced", "ram_only_auto", "ram_only_forced", "off_forced"];
const ZERO = /0/u;
const quiet = { info() {}, warn() {} };
const recorder = () => {
	const lines = [];
	return { lines, log: { info: (line) => lines.push(line), warn: (line) => lines.push(line) } };
};

// every row of every table, sorted, plus the schema text
const dump = async (knex) => {
	const tables = await knex("sqlite_master")
		.where({ type: "table" })
		.whereNot("name", "like", "sqlite_%")
		.pluck("name");
	const rows = {};
	for (const table of tables.sort()) rows[table] = await knex(table).select().orderByRaw("1");
	return { schema: await schemaSnapshot(knex), rows };
};

it("names the 25 develop migrations, the known 26 and the five old rows", () => {
	assert.deepEqual(DEVELOP_ONLY, DEVELOP_MIGRATION_NAMES);
	assert.deepEqual(DEVELOP_KNOWN, ["20260906220000_user_permission_meta.js", ...DEVELOP_ONLY]);
	assert.deepEqual(RESTORED_OLD, [
		"14022026145603_http3_support.js",
		"20260161994605_reset_button_values.js",
		"202602081406011_new_proxy_buttons.js",
		"202602142050081_new_and_split_proxy_buttons.js",
		"20261402145603_http3_support.js",
	]);
});

it("leaves an NPMpro database untouched (also one from nginx-proxy-manager 2.17)", async () => {
	const db = await migratedSqlite();
	try {
		const before = await dump(db.knex);
		let backups = 0;
		const result = await prepareMigrations(db.knex, { log: quiet, backup: async () => backups++ });
		assert.deepEqual(result, { converted: false });
		assert.equal(backups, 0);
		assert.deepEqual(await dump(db.knex), before);
	} finally {
		await db.cleanup();
	}
});

it("detects a develop database and backs it up once before converting", async () => {
	const db = await developSqlite();
	try {
		assert.deepEqual(await inspectMigrations(db.knex), { develop: true, unknown: [] });
		let backups = 0;
		const result = await prepareMigrations(db.knex, { log: quiet, backup: async () => backups++ });
		assert.deepEqual(result, { converted: true });
		assert.equal(backups, 1);
		const names = await db.knex("migrations").pluck("name");
		for (const name of DEVELOP_ONLY) assert.equal(names.includes(name), false, name);
		for (const name of RESTORED_OLD) assert.equal(names.filter((n) => n === name).length, 1, name);
		// a second start finds nothing to do
		assert.deepEqual(await prepareMigrations(db.knex, { log: quiet, backup: async () => backups++ }), {
			converted: false,
		});
		assert.equal(backups, 1);
	} finally {
		await db.cleanup();
	}
});

it("refuses a database with a migration it has no file for, before changing anything", async () => {
	for (const make of [migratedSqlite, developSqlite]) {
		const db = await make();
		try {
			await db
				.knex("migrations")
				.insert({ name: "20991231000000_from_the_future.js", batch: 99, migration_time: new Date() });
			const before = await dump(db.knex);
			const { log, lines } = recorder();
			let backups = 0;
			await assert.rejects(
				prepareMigrations(db.knex, { log, backup: async () => backups++ }),
				(err) =>
					err instanceof errs.UnknownMigrationsError &&
					err.public === true &&
					err.names.join() === "20991231000000_from_the_future.js" &&
					err.message.includes("20991231000000_from_the_future.js") &&
					err.message.includes("No data was changed"),
			);
			assert.equal(backups, 0);
			assert.deepEqual(lines, []);
			assert.deepEqual(await dump(db.knex), before);
		} finally {
			await db.cleanup();
		}
	}
});

it("does nothing on an empty database (a fresh install)", async () => {
	const db = await tempSqlite();
	const knex = knexFactory(knexConfigOf(db.connection));
	try {
		assert.deepEqual(await inspectMigrations(knex), { develop: false, unknown: [] });
		assert.deepEqual(await prepareMigrations(knex, { log: quiet, backup: async () => {} }), { converted: false });
	} finally {
		await knex.destroy();
		await db.cleanup();
	}
});

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const converted = async (options) => {
	const db = await developSqlite(options);
	const { log, lines } = recorder();
	await convertDevelopDatabase(db.knex, { log, now: () => NOW });
	return { ...db, lines };
};
const parsed = (value) => (typeof value === "string" ? JSON.parse(value) : value);

it("gives the admin role back to the develop admins and drops the admin column", async () => {
	const db = await converted();
	try {
		const users = await db.knex("user").orderBy("id").select("id", "roles");
		assert.deepEqual(
			users.map((u) => [u.id, parsed(u.roles)]),
			[
				[FIXTURE.admin, ["admin"]],
				[FIXTURE.user, []],
			],
		);
		assert.equal(await db.knex.schema.hasColumn("user", "npmplus_is_admin"), false);
		assert.ok(db.lines.some((line) => line.includes("1 administrator")));
	} finally {
		await db.cleanup();
	}
});

it("ends every session once and drops the revoked sessions list", async () => {
	const db = await converted();
	try {
		assert.equal(await db.knex.schema.hasColumn("user", "npmplus_revoked_sessions"), false);
		const after = await db.knex("user").pluck("npmplus_token_valid_after");
		assert.deepEqual([...new Set(after.map(Number))], [Math.floor(NOW / 1000)]);
		assert.ok(db.lines.some((line) => line.includes("sign in again")));
	} finally {
		await db.cleanup();
	}
});

it("moves the default site columns back into setting.meta", async () => {
	const db = await converted();
	try {
		const row = await db.knex("setting").where("id", "default-site").first();
		assert.deepEqual(parsed(row.meta), FIXTURE.defaultSite);
		assert.equal(row.value, "html");
		for (const column of ["npmplus_redirect", "npmplus_html", "npmplus_status"]) {
			assert.equal(await db.knex.schema.hasColumn("setting", column), false, column);
		}
	} finally {
		await db.cleanup();
	}
});

it("renames the location and switch columns back without inverting them", async () => {
	const db = await converted();
	try {
		const has = (table, column) => db.knex.schema.hasColumn(table, column);
		assert.equal(await has("npmplus_location", "npmplus_enabled"), true);
		assert.equal(await has("npmplus_location", "enabled"), false);
		assert.equal(await has("npmplus_location", "advanced_config"), true);
		assert.equal(await has("npmplus_location", "npmplus_location_config"), false);
		const location = await db.knex("npmplus_location").where("id", FIXTURE.locations.prefix).first();
		assert.equal(location.advanced_config, "add_header X-Fixture 1;");
		assert.equal(location.npmplus_crowdsec_appsec, 1);
		const off = await db.knex("npmplus_location").where("id", FIXTURE.locations.off).first();
		assert.equal(off.npmplus_enabled, 0);
		const host = await db.knex("proxy_host").where("id", FIXTURE.hosts.buttons).first();
		assert.equal(host.npmplus_crowdsec_appsec, 1);
		assert.equal(host.npmplus_proxy_request_buffering, 1);
		assert.equal(await has("proxy_host", "npmplus_disable_crowdsec_appsec"), false);
	} finally {
		await db.cleanup();
	}
});

it("gives user, setting and permission columns their shape-T nullability and defaults", async () => {
	const db = await converted();
	try {
		const user = await db.knex("user").columnInfo();
		assert.equal(user.roles.defaultValue, null);
		assert.equal(user.avatar.defaultValue, null);
		const setting = await db.knex("setting").columnInfo();
		assert.equal(setting.name.defaultValue, null);
		assert.equal(setting.description.defaultValue, null);
		const permission = await db.knex("user_permission").columnInfo();
		assert.equal(permission.meta.nullable, true);
		assert.equal(permission.meta.defaultValue, null);
		assert.match(String((await db.knex("audit_log").columnInfo()).object_type.defaultValue), EMPTY_STRING_DEFAULT);
		for (const table of ["access_list", "access_list_auth", "access_list_client", "auth"]) {
			assert.equal((await db.knex(table).columnInfo()).meta.defaultValue, null, table);
		}
	} finally {
		await db.cleanup();
	}
});

it("gives the location types their trailing space back", async () => {
	const db = await converted();
	try {
		const types = Object.fromEntries(
			(await db.knex("npmplus_location").select("id", "location_type")).map((row) => [row.id, row.location_type]),
		);
		assert.deepEqual(types, {
			[FIXTURE.locations.prefix]: "^~ ",
			[FIXTURE.locations.exact]: "= ",
			[FIXTURE.locations.regex]: "~* ",
			[FIXTURE.locations.off]: "",
			[FIXTURE.locations.tilde]: "~ ",
			[FIXTURE.locations.dollar]: "",
		});
		const info = await db.knex("npmplus_location").columnInfo();
		assert.match(String(info.npmplus_auth_request.defaultValue), NONE);
	} finally {
		await db.cleanup();
	}
});

it("maps the develop image's $ locations to prefix locations whose path begins with $ and names them", async () => {
	const db = await developSqlite();
	try {
		// a second $ location whose mapped path would pass 255 characters stays as it is
		const long = `/${"x".repeat(254)}`;
		await db.knex("npmplus_location").insert({
			...(await db.knex("npmplus_location").where("id", FIXTURE.locations.dollar).first()),
			id: 7,
			path: long,
		});
		const { log, lines } = recorder();
		await convertDevelopDatabase(db.knex, { log, now: () => NOW });
		const rows = Object.fromEntries(
			(await db.knex("npmplus_location").select("id", "location_type", "path")).map((r) => [r.id, r]),
		);
		assert.deepEqual(
			[rows[FIXTURE.locations.dollar].location_type, rows[FIXTURE.locations.dollar].path],
			["", "$/dollar"],
		);
		assert.deepEqual([rows[7].location_type, rows[7].path], ["$", long]);
		// nginx matches the same: the develop image rendered `location $/dollar`, NPMpro renders `location "$/dollar"`
		assert.deepEqual(quoteLocation(rows[FIXTURE.locations.dollar]), { location_type: "", path: '"$/dollar"' });
		const mapped = lines.filter((line) => line.includes("$/dollar"));
		assert.equal(mapped.length, 1);
		assert.ok(mapped[0].includes("proxy host 2"), mapped[0]);
		const kept = lines.filter((line) => line.includes("location 7 "));
		assert.equal(kept.length, 1);
		assert.ok(kept[0].includes("255"), kept[0]);
		// a rerun finds nothing to map
		const again = recorder();
		for (const step of CONVERSION_STEPS)
			await step.run(db.knex, { engine: "sqlite", log: again.log, now: () => NOW });
		assert.equal(
			again.lines.some((line) => line.includes("$/dollar")),
			false,
		);
	} finally {
		await db.cleanup();
	}
});

it("keeps the six buffering modes as they are and logs no buffering line", async () => {
	const db = await converted();
	try {
		const hosts = await db.knex("proxy_host").orderBy("id").pluck("npmplus_proxy_response_buffering");
		assert.deepEqual(hosts.slice(0, 6), SIX_MODES);
		const location = await db.knex("npmplus_location").where("id", FIXTURE.locations.off).first();
		assert.equal(location.npmplus_proxy_response_buffering, "off_forced");
		const info = await db.knex("proxy_host").columnInfo();
		assert.match(info.npmplus_proxy_response_buffering.type, TEXT_COLUMN);
		assert.equal(
			db.lines.some((line) => line.includes("buffering")),
			false,
		);
	} finally {
		await db.cleanup();
	}
});

it("turns NULL placeholders back into 0 and the columns back into NOT NULL default 0", async () => {
	const db = await converted();
	try {
		for (const table of ["proxy_host", "redirection_host", "dead_host", "stream"]) {
			assert.equal(
				await db
					.knex(table)
					.whereNull("certificate_id")
					.count({ n: "*" })
					.first()
					.then((r) => Number(r.n)),
				0,
			);
			const info = await db.knex(table).columnInfo();
			assert.equal(info.certificate_id.nullable, false, table);
			assert.equal(info.npmplus_mtls_certificate_id.nullable, false, table);
		}
		const plain = await db.knex("proxy_host").where("id", FIXTURE.hosts.plain).first();
		assert.deepEqual([Number(plain.certificate_id), Number(plain.forward_port)], [0, 0]);
		const off = await db.knex("npmplus_location").where("id", FIXTURE.locations.off).first();
		assert.equal(Number(off.forward_port), 0);
		const relation = await db.knex("npmplus_proxy_host_access_list").columnInfo();
		assert.match(String(relation.location_id.defaultValue), ZERO);
		assert.match(String(relation.position.defaultValue), ZERO);
	} finally {
		await db.cleanup();
	}
});

it("gives ACME certificates the provider name NPMpro reads, also when an earlier start died after that step", async () => {
	const db = await developSqlite();
	const providers = () => db.knex("certificate").orderBy("id").pluck("provider");
	const expected = ["letsencrypt", "", "letsencrypt"];
	try {
		assert.deepEqual(await providers(), ["acme", "", "acme"]);
		const step = CONVERSION_STEPS.find(({ name }) => name === "certificate provider");
		await step.run(db.knex, { engine: "sqlite", log: quiet, now: Date.now });
		assert.deepEqual(await providers(), expected);
		await prepareMigrations(db.knex, { log: quiet, backup: async () => {} });
		await migrateRest(db.knex);
		assert.deepEqual(await providers(), expected);
	} finally {
		await db.cleanup();
	}
});

const AUTH_REQUEST = "npmplus_auth_request";
const setAuthRequest = async (knex, host, location) => {
	await knex("proxy_host").where("id", 1).update(AUTH_REQUEST, host);
	await knex("npmplus_location").where("id", 1).update(AUTH_REQUEST, location);
};

it("keeps a host behind Tinyauth when the image stored the value that also sends the Authorization header", async () => {
	const db = await developSqlite();
	try {
		await setAuthRequest(db.knex, "tinyauth-send-basic-auth", "tinyauth-send-basic-auth");
		await prepareMigrations(db.knex, { log: quiet, backup: async () => {} });
		await migrateRest(db.knex);
		const host = await db.knex("proxy_host").where("id", 1).first();
		const location = await db.knex("npmpro_location").where("id", 1).first();
		assert.deepEqual([host.npmpro_auth_request, location.npmpro_auth_request], ["tinyauth", "tinyauth"]);
		assert.equal((await db.knex("proxy_host").where("id", 2).first()).npmpro_auth_request, "none");
	} finally {
		await db.cleanup();
	}
});

it("refuses an unknown forward authentication value, which would leave the host open, before changing anything", async () => {
	for (const [host, location, named] of [
		["newprovider", "global", "proxy host 1: newprovider"],
		["none", "newprovider", "location 1 of proxy host 1: newprovider"],
	]) {
		const db = await developSqlite();
		try {
			await setAuthRequest(db.knex, host, location);
			const before = await dump(db.knex);
			let backups = 0;
			await assert.rejects(
				prepareMigrations(db.knex, { log: quiet, backup: async () => backups++ }),
				(err) =>
					err instanceof errs.UnknownAuthRequestError &&
					err.public === true &&
					err.message.includes(named) &&
					err.message.includes("No data was changed"),
			);
			assert.equal(backups, 0);
			assert.deepEqual(await dump(db.knex), before);
		} finally {
			await db.cleanup();
		}
	}
});

it("refuses the longer Tinyauth value in a database it does not convert", async () => {
	const db = await developSqlite();
	try {
		await setAuthRequest(db.knex, "tinyauth-send-basic-auth", "global");
		await db.knex("migrations").whereIn("name", DEVELOP_ONLY).del();
		await assert.rejects(prepareMigrations(db.knex, { log: quiet, backup: async () => {} }), {
			name: "UnknownAuthRequestError",
		});
	} finally {
		await db.cleanup();
	}
});

it("gives certificates their DNS challenge flag back where a provider is set", async () => {
	const db = await converted();
	try {
		const flags = Object.fromEntries(
			(await db.knex("certificate").select("id", "npmplus_dns_challenge")).map((r) => [
				r.id,
				Number(r.npmplus_dns_challenge),
			]),
		);
		// the develop image blanked the stale provider when it dropped the flag
		assert.deepEqual(flags, {
			[FIXTURE.certificates.dns]: 1,
			[FIXTURE.certificates.http]: 0,
			[FIXTURE.certificates.stale]: 0,
		});
		const dns = await db.knex("certificate").where("id", FIXTURE.certificates.dns).first();
		assert.equal(dns.npmplus_dns_provider_credentials, "dns_cloudflare_api_token = fixture-token");
		assert.equal(Number(dns.npmplus_propagation_seconds), 0);
		const info = await db.knex("certificate").columnInfo();
		assert.equal(info.npmplus_propagation_seconds.nullable, false);
		assert.equal(info.domain_names.defaultValue, null);
	} finally {
		await db.cleanup();
	}
});

it("keeps the DNS challenge flag of a database from before the develop image dropped it", async () => {
	const through = "20261115200829_disable_columns.js";
	const db = await converted({ through });
	const fresh = await migratedSqlite();
	try {
		const names = await db.knex("migrations").pluck("name");
		assert.equal(names.includes("20261119002126_drop_dns_challenge.js"), false);
		const flags = Object.fromEntries(
			(await db.knex("certificate").select("id", "npmplus_dns_challenge")).map((r) => [
				r.id,
				Number(r.npmplus_dns_challenge),
			]),
		);
		// the HTTP certificate with a stale provider stays on the HTTP challenge
		assert.deepEqual(flags, {
			[FIXTURE.certificates.dns]: 1,
			[FIXTURE.certificates.http]: 0,
			[FIXTURE.certificates.stale]: 0,
		});
		await migrateRest(db.knex, db);
		assert.deepEqual(await structureOf(db.knex), await structureOf(fresh.knex));
		const stale = await db.knex("certificate").where("id", FIXTURE.certificates.stale).first();
		assert.equal(Number(stale.npmpro_dns_challenge), 0);
		assert.equal(stale.npmpro_dns_credential_id, null, "no DNS credential for an HTTP certificate");
	} finally {
		await db.cleanup();
		await fresh.cleanup();
	}
});

it("drops the empty leftover knex_migrations tables and keeps a filled one", async () => {
	const db = await converted({ leftoverKnexTables: true });
	try {
		assert.equal(await db.knex.schema.hasTable("knex_migrations"), false);
		assert.equal(await db.knex.schema.hasTable("knex_migrations_lock"), false);
	} finally {
		await db.cleanup();
	}
	const filled = await developSqlite({ leftoverKnexTables: true });
	try {
		await filled.knex("knex_migrations").insert({ name: "x.js", batch: 1 });
		await convertDevelopDatabase(filled.knex, { log: quiet });
		assert.equal(await filled.knex.schema.hasTable("knex_migrations"), true);
	} finally {
		await filled.cleanup();
	}
});

// a round trip: in a UTC process (CI) the shift is a no-op and this proves little; legacy-develop-tz.test.js sets a
// zone with an offset and is the real proof
it("shifts the dates back to the local time the rows had (a round trip in this process zone)", async () => {
	const db = await converted();
	try {
		const host = await db.knex("proxy_host").where("id", FIXTURE.hosts.buttons).first();
		assert.equal(host.created_on, FIXTURE.localTimes.summer);
		const dns = await db.knex("certificate").where("id", FIXTURE.certificates.dns).first();
		assert.equal(dns.expires_on, FIXTURE.localTimes.winter);
	} finally {
		await db.cleanup();
	}
});

const fullStart = async (db) => {
	await prepareMigrations(db.knex, { log: quiet, backup: async () => {} });
	await migrateRest(db.knex, db);
};

it("a develop database runs NPMpro's whole chain and ends with the schema of a fresh database", async () => {
	const db = await developSqlite({ leftoverKnexTables: true });
	const fresh = await migratedSqlite();
	try {
		await fullStart(db);
		assert.deepEqual(await structureOf(db.knex), await structureOf(fresh.knex));
		assert.deepEqual(
			(await db.knex("proxy_host").orderBy("id").pluck("npmpro_proxy_response_buffering")).slice(0, 6),
			SIX_MODES,
		);
		assert.equal(
			(await db.knex("npmpro_location").where("id", FIXTURE.locations.off).first())
				.npmpro_proxy_response_buffering,
			"off_forced",
		);
		// what NPMpro reads after its own migrations
		const host = await db.knex("proxy_host").where("id", FIXTURE.hosts.buttons).first();
		assert.deepEqual(
			[host.caching_enabled, host.block_exploits, host.allow_websocket_upgrade].map(Number),
			[1, 1, 1],
			"reset_button_values did not run",
		);
		assert.equal(Number(host.npmpro_crowdsec_appsec), 1);
		const location = await db.knex("npmpro_location").where("id", FIXTURE.locations.prefix).first();
		assert.equal(location.location_type, "^~ ");
		assert.equal(Number(location.npmpro_enabled), 1);
		const dollar = await db.knex("npmpro_location").where("id", FIXTURE.locations.dollar).first();
		assert.deepEqual([dollar.location_type, dollar.path], ["", "$/dollar"]);
		const admin = await db.knex("user").where("id", FIXTURE.admin).first();
		assert.deepEqual(JSON.parse(admin.roles), ["admin"]);
		const certificate = await db.knex("certificate").where("id", FIXTURE.certificates.dns).first();
		assert.ok(certificate.npmpro_dns_credential_id > 0, "dns_credentials moved the provider credentials");
		const site = await db.knex("setting").where("id", "default-site").first();
		assert.equal(JSON.parse(site.meta).redirect, FIXTURE.defaultSite.redirect);
	} finally {
		await db.cleanup();
		await fresh.cleanup();
	}
});

// what a converted database holds, independent of how often or where it stopped on the way
const convertedState = async (knex) => ({ structure: await structureOf(knex), rows: (await dump(knex)).rows });

it("a start that dies after any conversion step converts to the same database on the next start", async () => {
	const once = await developSqlite();
	let expected;
	try {
		await convertDevelopDatabase(once.knex, { log: quiet, now: () => NOW });
		expected = await convertedState(once.knex);
	} finally {
		await once.cleanup();
	}
	for (let done = 1; done <= CONVERSION_STEPS.length; done++) {
		const db = await developSqlite();
		try {
			const ctx = { engine: "sqlite", log: quiet, now: () => NOW };
			for (const step of CONVERSION_STEPS.slice(0, done)) await step.run(db.knex, ctx);
			await convertDevelopDatabase(db.knex, { log: quiet, now: () => NOW });
			assert.deepEqual(
				await convertedState(db.knex),
				expected,
				`stopped after ${CONVERSION_STEPS[done - 1].name}`,
			);
		} finally {
			await db.cleanup();
		}
	}
});

it("a failed final transaction leaves the develop rows and the UTC dates, so the next start converts again", async () => {
	const db = await developSqlite();
	try {
		const ctx = { engine: "sqlite", log: quiet, now: () => NOW };
		// the steps never touch dates: this is the develop (UTC) value
		const utc = (await db.knex("proxy_host").where("id", FIXTURE.hosts.buttons).first()).created_on;
		for (const step of CONVERSION_STEPS) await step.run(db.knex, ctx);
		// the last statement of the transaction (the bookkeeping insert) fails: everything before it rolls back
		await db.knex.schema.renameTable("migrations", "migrations_away");
		await db.knex.schema.createTable("migrations", (t) => {
			t.increments();
			t.string("name");
		});
		await assert.rejects(finishConversion(db.knex, ctx));
		await db.knex.schema.dropTable("migrations");
		await db.knex.schema.renameTable("migrations_away", "migrations");
		assert.equal((await inspectMigrations(db.knex)).develop, true);
		assert.equal((await db.knex("proxy_host").where("id", FIXTURE.hosts.buttons).first()).created_on, utc);
		await convertDevelopDatabase(db.knex, { log: quiet, now: () => NOW });
		assert.equal((await inspectMigrations(db.knex)).develop, false);
	} finally {
		await db.cleanup();
	}
});

it("a second full conversion keeps one trailing space on the location types and the auth_request values", async () => {
	const db = await developSqlite();
	try {
		const ctx = { engine: "sqlite", log: quiet, now: () => NOW };
		const before = await db.knex("npmplus_location").select("id", "npmplus_auth_request").orderBy("id");
		for (const step of CONVERSION_STEPS) await step.run(db.knex, ctx);
		for (const step of CONVERSION_STEPS) await step.run(db.knex, ctx);
		const rows = await db
			.knex("npmplus_location")
			.select("id", "location_type", "npmplus_auth_request")
			.orderBy("id");
		const types = Object.fromEntries(rows.map((row) => [row.id, row.location_type]));
		assert.deepEqual(types, {
			[FIXTURE.locations.prefix]: "^~ ",
			[FIXTURE.locations.exact]: "= ",
			[FIXTURE.locations.regex]: "~* ",
			[FIXTURE.locations.off]: "",
			[FIXTURE.locations.tilde]: "~ ",
			[FIXTURE.locations.dollar]: "",
		});
		assert.deepEqual(
			rows.map((row) => [row.id, row.npmplus_auth_request]),
			before.map((row) => [row.id, row.npmplus_auth_request]),
		);
	} finally {
		await db.cleanup();
	}
});
