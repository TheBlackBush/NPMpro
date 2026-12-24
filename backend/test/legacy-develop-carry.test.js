import "./support/secret-key-env.js";
import assert from "node:assert/strict";
import { after, it } from "node:test";
import { CONVERSION_STEPS, prepareMigrations } from "../lib/database/legacy-develop.js";
import { CARRY_ID, carryOver } from "../lib/database/legacy-develop-carry.js";
import { assertServerRules, normalizeServers } from "../lib/upstream-servers.js";
import { up as unpack } from "../migrations/20261225120000_develop_carry_over.js";
import { migratedSqlite, seededSqlite } from "./support/database.js";
import { DEVELOP_MIGRATION_NAMES, developSqlite, FIXTURE, insertNewerRows } from "./support/legacy-develop.js";
import { migrateRest, migrateThrough, structureOf } from "./support/migrations.js";

const recorder = () => {
	const lines = [];
	return { lines, log: { info: (line) => lines.push(line), warn: (line) => lines.push(line) } };
};
const quiet = { info() {}, warn() {} };

// a develop database with the newer features in use, through NPMpro's whole chain
const start = async (change = async () => {}) => {
	const db = await developSqlite();
	await insertNewerRows(db.knex);
	await change(db.knex);
	const { log, lines } = recorder();
	await prepareMigrations(db.knex, { log, backup: async () => {} });
	const { meta: packed } = await db.knex("setting").where("id", CARRY_ID).first();
	await migrateRest(db.knex, db);
	return { ...db, lines, packed };
};

const shared = await start();
const { knex, lines } = shared;
after(() => shared.cleanup());

const serversOf = async (table, column, id) =>
	(await knex(table).where(column, id).orderBy("position")).map((row) => [
		row.host,
		row.port,
		row.weight,
		row.max_fails,
		row.fail_timeout,
		row.backup,
		row.down,
	]);

it("ends with the schema of a fresh database and leaves no carried row", async () => {
	const fresh = await migratedSqlite();
	try {
		assert.deepEqual(await structureOf(knex), await structureOf(fresh.knex));
	} finally {
		await fresh.cleanup();
	}
	assert.equal(await knex("setting").where("id", CARRY_ID).first(), undefined);
});

it("gives a proxy host the servers of its upstream group and keeps the path", async () => {
	const host = await knex("proxy_host").where("id", 1).first();
	assert.deepEqual(
		[host.forward_host, host.forward_port, host.npmpro_lb_method, host.npmpro_lb_weight, host.npmpro_lb_backup],
		["10.9.0.1/app", 8080, "least_conn", 3, 0],
	);
	assert.deepEqual(await serversOf("npmpro_proxy_host_server", "proxy_host_id", 1), [
		["10.9.0.2", 8081, 1, 0, 30, 0, 0],
		["10.9.0.3", 8082, 1, 1, 10, 1, 0],
	]);
});

it("gives a location of a sticky group IP hash and takes a draining server out", async () => {
	const location = await knex("npmpro_location").where("id", FIXTURE.locations.prefix).first();
	assert.deepEqual(
		[location.forward_host, location.forward_port, location.npmpro_lb_method],
		["10.9.1.1", 80, "ip_hash"],
	);
	assert.deepEqual(await serversOf("npmpro_location_server", "location_id", location.id), [
		["10.9.1.2", 80, 1, 1, 10, 0, 1],
	]);
});

it("gives a stream the servers of its group", async () => {
	const stream = await knex("stream").where("id", 1).first();
	assert.deepEqual(
		[stream.forwarding_host, stream.forwarding_port, stream.npmpro_lb_method, stream.npmpro_lb_hash_key],
		["10.9.3.1", "5432", "hash", "$remote_addr"],
	);
	assert.deepEqual(await serversOf("npmpro_stream_server", "stream_id", 1), [["10.9.3.2", 5432, 2, 1, 10, 0, 0]]);
});

it("points an auth request at one server of its group", async () => {
	const host = await knex("proxy_host").where("id", 1).first();
	assert.equal(host.npmpro_auth_request_upstream, "http://10.9.0.1:8080");
});

it("maps every other balancing method to one the save rules accept", async () => {
	const group = (id) => knex("proxy_host").where({ id }).first();
	assert.equal((await group(3)).npmpro_lb_method, "least_conn", "least time");
	assert.equal((await group(4)).npmpro_lb_method, "random_two", "random");
	const hash = await group(5);
	assert.deepEqual([hash.npmpro_lb_method, hash.npmpro_lb_hash_key], ["hash", "$remote_addr"], "another hash key");
	for (const host of await knex("proxy_host")) {
		const extras = await knex("npmpro_proxy_host_server").where("proxy_host_id", host.id).orderBy("position");
		assert.doesNotThrow(() => assertServerRules({ ...host, npmpro_servers: normalizeServers(extras) }, "http"));
	}
});

it("clamps numbers NPMpro does not take and leaves SRV record servers out", async () => {
	const host = await knex("proxy_host").where("id", 5).first();
	assert.deepEqual([host.npmpro_lb_weight, host.npmpro_lb_fail_timeout], [100, 1]);
	assert.deepEqual(await serversOf("npmpro_proxy_host_server", "proxy_host_id", 5), [
		["10.9.6.2", 80, 1, 1, 10, 0, 0],
	]);
});

it("keeps the country rules with their answer and the unknown visitors", async () => {
	const rows = await knex("access_list").orderBy("id");
	assert.deepEqual(
		rows.map((row) => [row.id, row.npmpro_geo_mode, row.npmpro_geo_unknown, row.npmpro_geo_drop]),
		[
			[1, "off", "auto", 0],
			[2, "allow", "pass", 0],
			[3, "deny", "auto", 1],
			[4, "allow", "auto", 1],
		],
	);
	const countries = await knex("npmpro_access_list_country").orderBy("id").select("access_list_id", "country");
	assert.deepEqual(
		countries.map((row) => [row.access_list_id, row.country]),
		[
			[2, "AT"],
			[2, "DE"],
			[3, "FR"],
		],
	);
});

it("keeps groups, stream names and notes", async () => {
	const host = await knex("proxy_host").where("id", 1).first();
	assert.deepEqual([host.npmpro_directory, host.npmpro_description], ["Production", "Runs on the NAS second line"]);
	const long = await knex("proxy_host").where("id", 2).first();
	assert.equal(Array.from(long.npmpro_description).length, 255);
	assert.equal(long.npmpro_description.endsWith("..."), true);
	assert.equal((await knex("stream").where("id", 1).first()).npmpro_description, "MariaDB");
	assert.equal((await knex("dead_host").where("id", 1).first()).npmpro_description, "gone");
});

it("names what NPMpro has no place for", () => {
	assert.ok(lines.some((line) => line.includes("notes of access list 2")));
	assert.ok(lines.some((line) => line.includes("group of access list 2")));
	assert.ok(lines.some((line) => line.includes("audit log")));
});

it("ends the sessions, keeps the audit log entries and gives the default avatar its NPMpro file", async () => {
	assert.equal(await knex.schema.hasTable("npmpro_session"), false);
	const users = await knex("user").orderBy("id");
	assert.ok(users.every((user) => Number(user.npmpro_token_valid_after) > 0));
	assert.equal(users[1].avatar, "/images/default-avatar.jpg");
	assert.equal(Number((await knex("audit_log").count({ n: "*" }).first()).n), 1);
});

it("a start that died while it dropped the packed tables keeps the first packed values", async () => {
	const db = await developSqlite();
	try {
		await insertNewerRows(db.knex);
		const ctx = { engine: "sqlite", log: quiet, now: Date.now };
		for (const step of CONVERSION_STEPS) {
			await step.run(db.knex, ctx);
			if (step.run === carryOver) break;
		}
		const { meta } = await db.knex("setting").where("id", CARRY_ID).first();
		assert.equal(JSON.parse(meta).upstreams.proxy.length, 6);
		await carryOver(db.knex, { log: quiet });
		assert.equal((await db.knex("setting").where("id", CARRY_ID).first()).meta, meta);
	} finally {
		await db.cleanup();
	}
});

it("20261225120000_develop_carry_over changes nothing on a database without the packed row", async () => {
	const db = await seededSqlite();
	const read = async () => {
		const rows = {};
		for (const table of ["proxy_host", "stream", "access_list", "setting", "npmpro_access_list_country"]) {
			rows[table] = await db.knex(table).orderBy("id");
		}
		return rows;
	};
	try {
		const before = await read();
		await unpack(db.knex);
		assert.deepEqual(await read(), before);
	} finally {
		await db.cleanup();
	}
});

it("turns a host with the dummy certificate off instead of opening it without TLS", async () => {
	const db = await start(async (develop) => {
		await develop("stream").update({ certificate_id: 0 });
		await develop("dead_host").update({ certificate_id: 0, enabled: 0 });
	});
	try {
		// also the one that was off already: whoever enables it has to know
		const { dummyCertificates } = JSON.parse(db.packed);
		assert.deepEqual(dummyCertificates, [
			{ table: "dead_host", id: 1 },
			{ table: "stream", id: 1 },
		]);
		assert.equal((await db.knex("stream").where("id", 1).first()).enabled, 0);
		assert.equal((await db.knex("dead_host").where("id", 1).first()).enabled, 0);
		assert.equal((await db.knex("redirection_host").where("id", 1).first()).enabled, 1, "no certificate");
		assert.equal((await db.knex("proxy_host").where("id", 2).first()).enabled, 1, "no certificate");
	} finally {
		await db.cleanup();
	}
});

it("a database from before the dummy certificate keeps every host on", async () => {
	const db = await developSqlite({ through: "20261130215000_consistent_defaults.js" });
	try {
		await prepareMigrations(db.knex, { log: quiet, backup: async () => {} });
		await migrateRest(db.knex, db);
		for (const table of ["proxy_host", "stream", "dead_host", "redirection_host"]) {
			assert.equal((await db.knex(table).where("enabled", 0)).length, 0, table);
		}
	} finally {
		await db.cleanup();
	}
});

it("keeps a server active when only the SRV server was", async () => {
	const db = await start(async (develop) => {
		await develop("npmplus_proxy_upstream_server").where("upstream_id", 4).where("position", 0).update({
			host: "app.develop.test",
			port: null,
			service: "http",
		});
	});
	try {
		const host = await db.knex("proxy_host").where("id", 3).first();
		assert.deepEqual([host.forward_host, host.npmpro_lb_backup], ["10.9.4.2", 0]);
	} finally {
		await db.cleanup();
	}
});

it("keeps the host without its path when both do not fit the column", async () => {
	const name = `${"a".repeat(60)}.${"b".repeat(60)}.develop.test`;
	const db = await start(async (develop) => {
		await develop("npmplus_proxy_upstream_server").where({ upstream_id: 1, position: 0 }).update({ host: name });
		await develop("proxy_host")
			.where("id", 1)
			.update({ forward_host: `up_1/${"x".repeat(200)}` });
	});
	try {
		assert.equal((await db.knex("proxy_host").where("id", 1).first()).forward_host, name);
	} finally {
		await db.cleanup();
	}
});

// MySQL commits every write of the migration on its own, so a start can stop between any two of them
it("a migration that stopped after any write ends the same on the next start", async () => {
	const tables = [
		"proxy_host",
		"npmpro_location",
		"dead_host",
		"redirection_host",
		"stream",
		"access_list",
		"npmpro_proxy_host_server",
		"npmpro_location_server",
		"npmpro_stream_server",
		"npmpro_access_list_country",
		"setting",
	];
	const db = await developSqlite();
	await insertNewerRows(db.knex);
	await prepareMigrations(db.knex, { log: quiet, backup: async () => {} });
	await migrateThrough(db.knex, db, "20261218140000_drop_oidc_config_setting.js");
	const read = async () => {
		const rows = {};
		for (const table of tables) {
			rows[table] = (await db.knex(table).orderBy("id")).map((row) =>
				table.endsWith("_server") || table.endsWith("_country") ? { ...row, id: 0 } : row,
			);
		}
		return rows;
	};
	const restore = async (rows) => {
		for (const table of tables) {
			await db.knex(table).del();
			for (const row of rows[table]) await db.knex(table).insert(row);
		}
	};
	const stopAfter = (limit) => {
		let writes = 0;
		const count = ({ method }) => {
			if (!["insert", "update", "del"].includes(method)) return;
			writes += 1;
			if (writes > limit) throw new Error("stopped");
		};
		db.knex.client.on("query", count);
		return () => {
			db.knex.client.off("query", count);
			return writes;
		};
	};
	try {
		const packed = await read();
		const full = stopAfter(Number.POSITIVE_INFINITY);
		await unpack(db.knex);
		const writes = full();
		const expected = await read();
		assert.ok(writes > 20, `${writes} writes`);
		for (let limit = 1; limit < writes; limit++) {
			await restore(packed);
			const release = stopAfter(limit);
			await assert.rejects(unpack(db.knex), { message: "stopped" });
			release();
			await unpack(db.knex);
			assert.deepEqual(await read(), expected, `stopped after write ${limit}`);
		}
	} finally {
		await db.cleanup();
	}
});

it("converts a database that stopped at any of the newer develop migrations", async () => {
	const fresh = await migratedSqlite();
	const expected = await structureOf(fresh.knex);
	await fresh.cleanup();
	const first = DEVELOP_MIGRATION_NAMES.indexOf("20261208200836_unique_user_email.js");
	for (const through of DEVELOP_MIGRATION_NAMES.slice(first, -1)) {
		const db = await developSqlite({ through });
		try {
			await prepareMigrations(db.knex, { log: quiet, backup: async () => {} });
			await migrateRest(db.knex, db);
			assert.deepEqual(await structureOf(db.knex), expected, through);
		} finally {
			await db.cleanup();
		}
	}
});
