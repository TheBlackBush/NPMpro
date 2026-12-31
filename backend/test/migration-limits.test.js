import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, it, mock } from "node:test";
import Database from "better-sqlite3";

// An old installation of any content must not keep the backend from answering: what is far too large is refused before it
// is loaded, and the rest is done in small steps. The conversion runs on the event loop of the whole application.

const root = await mkdtemp(path.join(os.tmpdir(), "migration-limits-"));
process.env.NPMPRO_TEST_ROOT = root;
const { checkDatabase, convertDatabase, openStaged, serverRefusals } = await import("../lib/migration/database.js");
const { buildStage } = await import("../lib/migration/stage.js");
const { buildPreview } = await import("../lib/migration/preview.js");
const { defaultSecretBox } = await import("../lib/secret-box.js");
const { up: distinctEmails } = await import("../migrations/20261106180000_distinct_user_emails.js");
const { oldInstall } = await import("./support/old-install.js");

const QUIET = { info: () => {}, warn: () => {}, error: () => {} };
const MIB = 1024 ** 2;
const MAX_GAP = 1000;
const NOW = "2025-01-01 10:00:00";
// The migrations name every upstream group and access list. A real log is not free, and each line about a group takes a
// moment here, so that a report without a pause is over the limit on any machine
const LINE_MS = 0.05;
const writeLine = (...parts) => {
	if (!parts.join(" ").includes("upstream group")) return;
	const end = performance.now() + LINE_MS;
	while (performance.now() < end);
};
before(() => mock.method(console, "log", writeLine));
after(async () => {
	mock.restoreAll();
	await rm(root, { recursive: true, force: true });
});

/** The longest time in which no timer ran while the work was done */
const longestGap = async (work) => {
	let last = performance.now();
	let gap = 0;
	const tick = () => {
		const now = performance.now();
		gap = Math.max(gap, now - last);
		last = now;
	};
	const timer = setInterval(tick, 5);
	try {
		await work();
	} finally {
		clearInterval(timer);
		tick();
	}
	return gap;
};
const blocked = (gap) => `blocked for ${Math.round(gap)} ms`;

const withInstall = async (options, change, run) => {
	const old = await oldInstall(options);
	try {
		const db = new Database(old.database);
		change(db);
		db.close();
		return await run(old);
	} finally {
		await old.cleanup();
	}
};
const tooLarge = (details) => (error) =>
	error.code === "too-large" && error.status === 413 && error.details === details;
const COLUMNS =
	"domain_names, forward_scheme, forward_host, forward_port, created_on, modified_on, owner_user_id, meta";
// so many more proxy hosts, each with an own config of this length and these locations
const addHosts = (db, count, { config = 0, locations = "[]" } = {}) =>
	db
		.prepare(
			`with recursive n(i) as (select 1 union all select i + 1 from n where i < ?)
			insert into proxy_host (${COLUMNS}, advanced_config, locations)
			select ${COLUMNS}, hex(zeroblob(?)), ? from proxy_host, n where id = 1`,
		)
		.run(count, config / 2, locations);

/** The whole way from the checked database to the preview */
const takeOver = async ({ dir, database }) => {
	await checkDatabase(database);
	const knex = await openStaged(database);
	try {
		await convertDatabase(knex, { root: dir, log: QUIET });
		await serverRefusals(knex);
		const [sourceDir, stageDir] = [path.join(dir, "source"), path.join(dir, "stage")];
		await mkdir(sourceDir, { recursive: true });
		const meta = { npmproVersion: "0", dbVersion: null, dbMigrations: [], createdBy: null, createdAt: NOW };
		await buildStage({ knex, box: defaultSecretBox, sourceDir, instanceDir: sourceDir, stageDir, meta });
		return await previewOf(stageDir);
	} finally {
		await knex.destroy();
	}
};
const previewOf = (stageDir) =>
	buildPreview({
		stageDir,
		project: "npm",
		dropped: [],
		notes: [],
		refusals: [],
		skippedLinks: 0,
		adminEmail: "admin@example.com",
		now: 0,
	});

it("refuses more than 128 MiB of values together, the audit log not counted", async () => {
	const audit = "insert into audit_log select null, created_on, modified_on, 1, 'user', 1, 'x', ? from audit_log";
	const grow = (db, rows) => {
		addHosts(db, rows, { config: 4 * MIB - 100 });
		db.prepare(audit).run("x".repeat(4 * MIB));
	};
	await withInstall(
		{},
		(db) => grow(db, 33),
		(old) => assert.rejects(checkDatabase(old.database), tooLarge("proxy_host.advanced_config")),
	);
	await withInstall(
		{},
		(db) => grow(db, 31),
		async (old) => {
			const gap = await longestGap(() => checkDatabase(old.database));
			assert.ok(gap < MAX_GAP, blocked(gap));
		},
	);
});

it("refuses values that become far more objects than they have bytes", async () => {
	await withInstall(
		{},
		(db) => addHosts(db, 1, { locations: `[${"{},".repeat(600_000)}{}]` }),
		(old) => assert.rejects(checkDatabase(old.database), tooLarge("proxy_host.locations")),
	);
});

it("refuses lists that are too large together, and values that grow when they are written as JSON", async () => {
	const lists = `["${"a".repeat(4 * MIB - 100)}"]`;
	const control = (db) =>
		db.prepare("update proxy_host set advanced_config = replace(advanced_config, '00', char(1) || char(1))").run();
	for (const [change, place] of [
		[(db) => addHosts(db, 9, { locations: lists }), "proxy_host.locations"],
		[
			(db) => {
				addHosts(db, 9, { config: 4 * MIB - 100 });
				control(db);
			},
			"proxy_host.advanced_config",
		],
	]) {
		await withInstall({}, change, (old) => assert.rejects(checkDatabase(old.database), tooLarge(place)));
	}
});

it("refuses a statement of the schema that is far longer than a real one", async () => {
	await withInstall(
		{},
		(db) => db.exec(`create table zz (a "${"(".repeat(9000)}")`),
		(old) => assert.rejects(checkDatabase(old.database), tooLarge("zz")),
	);
});

it("answers while the largest values it takes are converted", async () => {
	await withInstall(
		{},
		(db) => addHosts(db, 12, { config: 4 * MIB - 100 }),
		async (old) => {
			const gap = await longestGap(() => takeOver(old));
			assert.ok(gap < MAX_GAP, blocked(gap));
		},
	);
});

it("takes every host over, also more than are written in one step", async () => {
	const locations = JSON.stringify([{ path: "/a", forward_scheme: "http", forward_host: "h", forward_port: 1 }]);
	await withInstall(
		{},
		(db) => addHosts(db, 2100, { locations }),
		async (old) => {
			assert.equal((await takeOver(old)).counts.proxy_hosts, 2101);
			const rows = JSON.parse(await readFile(path.join(old.dir, "stage/data/proxy_hosts.json"), "utf8"));
			assert.deepEqual(
				rows.proxy_host.map(({ id }) => id),
				Array.from({ length: 2101 }, (_, index) => index + 1),
			);
			assert.equal(rows.npmpro_location.length, 2101);
		},
	);
});

it("keeps the journal of the copy in memory, so that no change waits for the disk", async () => {
	await withInstall(
		{},
		(db) => db.pragma("journal_mode = WAL"),
		async ({ database }) => {
			await checkDatabase(database);
			const knex = await openStaged(database);
			try {
				assert.deepEqual(await knex.raw("pragma journal_mode"), [{ journal_mode: "memory" }]);
				assert.deepEqual(await knex.raw("pragma synchronous"), [{ synchronous: 0 }]);
			} finally {
				await knex.destroy();
			}
		},
	);
});

it("ends a conversion that takes far too long", async () => {
	await withInstall({}, QUIET.info, async ({ dir, database }) => {
		const knex = await openStaged(database, { maxTime: 1 });
		try {
			await assert.rejects(convertDatabase(knex, { root: dir, log: QUIET }), tooLarge(undefined));
		} finally {
			await knex.destroy();
		}
	});
});

it("answers while a chain without an end is split", async () => {
	await withInstall({}, QUIET.info, async (old) => {
		const custom = path.join(old.dir, "source/tls/custom/npm-2");
		await mkdir(custom, { recursive: true });
		const line = "-----BEGIN CERTIFICATE-----";
		await writeFile(path.join(custom, "fullchain.pem"), line.repeat(MIB / line.length));
		const gap = await longestGap(() => takeOver(old));
		assert.ok(gap < MAX_GAP, blocked(gap));
	});
});

it("answers while many shared upstream groups and country lists are carried over", async () => {
	const rows = (count) => `with recursive n(i) as (select 1 union all select i + 1 from n where i < ${count})`;
	const change = (db) => {
		db.exec(`${rows(30_000)} insert into npmplus_proxy_upstream (id, created_on, modified_on, owner_user_id, name, nginx_err, npmplus_notes)
			select i, '${NOW}', '${NOW}', 1, 'group ' || i, '', '' from n`);
		db.exec(`${rows(90_000)} insert into npmplus_proxy_upstream_server (upstream_id, position, host, port)
			select 1 + i / 3, i, 'h' || i, 80 from n`);
		db.exec("update access_list set npmplus_geo_mode = 'allow'");
		db.exec(`${rows(40_000)} insert into npmplus_proxy_host_access_list (proxy_host_id, location_id, access_list_id, position)
			select 1, 1000 + i, 1, 0 from n`);
	};
	await withInstall({ kind: "plus-develop" }, change, async ({ dir, database }) => {
		const knex = await openStaged(database);
		try {
			const gap = await longestGap(() => convertDatabase(knex, { root: dir, log: QUIET }));
			assert.ok(gap < MAX_GAP, blocked(gap));
		} finally {
			await knex.destroy();
		}
	});
});

it("answers while many users with one address get their own", async () => {
	const file = path.join(root, "users.sqlite");
	const knex = await openStaged(file);
	try {
		await knex.raw("create table user (id integer primary key, email text, is_disabled integer)");
		await knex.raw(
			"with recursive n(i) as (select 1 union all select i + 1 from n where i < 20000) insert into user select i, 'a@example.com', 0 from n",
		);
		const gap = await longestGap(() => distinctEmails(knex));
		assert.ok(gap < MAX_GAP, blocked(gap));
		assert.equal(Number((await knex("user").countDistinct({ n: "email" }))[0].n), 20_000);
	} finally {
		await knex.destroy();
	}
});

it("answers while many locations are looked through, and shortens the names it shows", async () => {
	const stageDir = path.join(root, "preview");
	const files = {
		proxy_hosts: {
			proxy_host: Array.from({ length: 30_000 }, (_, id) => ({
				id,
				domain_names: [id ? `${id}` : "a".repeat(5000)],
			})),
			npmpro_location: Array.from({ length: 90_000 }, (_, id) => ({
				id,
				proxy_host_id: Math.floor(id / 3),
				advanced_config: id === 4 ? "own" : "",
				npmpro_enabled: 1,
				npmpro_auth_request: id === 7 ? "authelia" : "none",
			})),
		},
		redirection_hosts: { redirection_host: [] },
		dead_hosts: { dead_host: [] },
		streams: { stream: [] },
		certificates: { certificate: [] },
		access_lists: { access_list: [] },
		dns_credentials: { npmpro_dns_credential: [] },
		settings_default_site: { setting: [] },
		users: { user: [] },
	};
	await mkdir(path.join(stageDir, "data"), { recursive: true });
	for (const [type, rows] of Object.entries(files))
		await writeFile(path.join(stageDir, "data", `${type}.json`), JSON.stringify(rows));
	let preview;
	const gap = await longestGap(async () => {
		preview = await previewOf(stageDir);
	});
	assert.ok(gap < MAX_GAP, blocked(gap));
	assert.deepEqual(preview.notes, [
		{ code: "custom-config", count: 1, names: ["1"] },
		{ code: "auth-request", count: 1, names: ["2"] },
	]);
	assert.equal(preview.items.proxy_hosts[0].length, 1000);
});

const writeStage = async (name, rows) => {
	const stageDir = path.join(root, name);
	const files = {
		proxy_hosts: { proxy_host: [], npmpro_location: [] },
		redirection_hosts: { redirection_host: [] },
		dead_hosts: { dead_host: [] },
		streams: { stream: [] },
		certificates: { certificate: [] },
		access_lists: { access_list: [] },
		dns_credentials: { npmpro_dns_credential: [] },
		settings_default_site: { setting: [] },
		users: { user: [] },
		...rows,
	};
	await mkdir(path.join(stageDir, "data"), { recursive: true });
	for (const [type, data] of Object.entries(files))
		await writeFile(path.join(stageDir, "data", `${type}.json`), JSON.stringify(data));
	return stageDir;
};

it("names every host that brings nginx configuration, also inside a plain value", async () => {
	const inject = "10.0.0.9; } location /x { root /data";
	const host = (id, name, values) => ({ id, domain_names: [name], forward_host: "10.0.0.9", ...values });
	const stageDir = await writeStage("own-config", {
		proxy_hosts: {
			proxy_host: [
				host(1, "plain.test", { forward_host: "app.lan" }),
				host(2, "main-location.test", { npmpro_location_config: "add_header X-A 1;" }),
				host(3, "target.test", { forward_host: inject }),
				host(4, "location-target.test"),
				host(5, "quoted-path.test"),
				host(6, "ipv6-regex.test", { forward_host: "[2001:db8::1]" }),
				host(7, "blank.test", { npmpro_location_config: " " }),
			],
			npmpro_location: [
				{ id: 1, proxy_host_id: 4, path: "/a", forward_host: inject },
				{ id: 2, proxy_host_id: 5, path: "/a { return 200; } location /b", forward_host: "10.0.0.9" },
				{ id: 3, proxy_host_id: 6, path: "\\.(php|html)$", forward_host: "$upstream" },
			],
		},
		redirection_hosts: {
			redirection_host: [
				{ id: 1, domain_names: ["redirect.test"], forward_domain_name: "a.test; } location /y {" },
			],
		},
		dead_hosts: {
			dead_host: [
				{ id: 1, domain_names: ["dead.test\n} server {"] },
				{ id: 2, domain_names: ["~^(?<n>\\w{2,5})\\.dead\\.test$"] },
			],
		},
		streams: {
			stream: [
				{ id: 1, incoming_port: 5000, forwarding_host: "10.0.0.9" },
				{ id: 2, incoming_port: 5001, forwarding_host: "10.0.0.9; }" },
			],
		},
	});
	const { notes } = await previewOf(stageDir);
	assert.deepEqual(notes, [
		{
			code: "custom-config",
			count: 6,
			names: [
				"main-location.test",
				"target.test",
				"location-target.test",
				"redirect.test",
				"dead.test\n} server {",
				"stream 5001",
			],
		},
	]);
});

it("names what brings nginx configuration inside a number, a scheme or an access list rule", async () => {
	const end = "80; } location /x { return 200";
	const host = (id, values) => ({ id, domain_names: [`p${id}.test`], forward_host: "10.0.0.9", ...values });
	const stageDir = await writeStage("odd-fields", {
		proxy_hosts: {
			proxy_host: [
				host(1, { forward_scheme: "http", forward_port: 80, certificate_id: 3 }),
				host(2, { forward_port: end }),
				host(3, { certificate_id: end }),
				host(4, { npmpro_auth_request_upstream: `http://auth.lan:${end}` }),
				host(5),
				host(6),
			],
			npmpro_location: [
				{ id: 1, proxy_host_id: 5, path: "/a", location_type: "^~ ", forward_port: 8080 },
				{ id: 2, proxy_host_id: 6, path: "/a", location_type: "/b { return 200; } location " },
			],
		},
		redirection_hosts: {
			redirection_host: [
				{ id: 1, domain_names: ["r1.test"], forward_http_code: 301, forward_scheme: "$scheme" },
				{ id: 2, domain_names: ["r2.test"], forward_http_code: "200 x; } location /y { return 301" },
				{ id: 3, domain_names: ["r3.test"], forward_http_code: 301, forward_scheme: "x; return 302 http" },
			],
		},
		streams: { stream: [{ id: 1, incoming_port: 5000, forwarding_host: "10.0.0.9", forwarding_port: "1; }" }] },
		access_lists: {
			access_list: [
				{ id: 1, name: "office" },
				{ id: 2, name: "odd" },
			],
			access_list_client: [
				{ id: 1, access_list_id: 1, directive: "allow", address: "10.0.0.0/8" },
				{ id: 2, access_list_id: 2, directive: "allow", address: "all; } location /z { return 200" },
			],
		},
	});
	const { notes } = await previewOf(stageDir);
	assert.deepEqual(
		notes.map(({ code, names }) => [code, names]),
		[
			[
				"custom-config",
				["p2.test", "p3.test", "p4.test", "p6.test", "r2.test", "r3.test", "stream 5000", "access list odd"],
			],
		],
	);
});

it("names what brings nginx configuration in a load balancing group", async () => {
	const inject = "10.0.0.7; } server { listen 8099";
	const host = (id, values) => ({ id, domain_names: [`p${id}.test`], forward_host: "10.0.0.9", ...values });
	const stream = (id) => ({ id, incoming_port: 5000 + id, forwarding_host: "10.0.0.9" });
	const stageDir = await writeStage("groups", {
		proxy_hosts: {
			proxy_host: [
				host(1, { npmpro_lb_hash_key: "$remote_addr" }),
				host(2, { npmpro_lb_hash_key: "$host; } server { listen 8099" }),
				host(3),
				host(4),
				host(5),
			],
			npmpro_location: [
				{ id: 7, proxy_host_id: 4, path: "/a", forward_host: "10.0.0.9" },
				{ id: 8, proxy_host_id: 5, path: "/a", npmpro_lb_hash_key: "$host; }" },
			],
			npmpro_proxy_host_server: [
				{ id: 1, proxy_host_id: 1, host: "app-2.lan" },
				{ id: 2, proxy_host_id: 3, host: inject },
			],
			npmpro_location_server: [{ id: 1, location_id: 7, host: inject }],
		},
		streams: {
			stream: [stream(1), stream(2)],
			npmpro_stream_server: [
				{ id: 1, stream_id: 1, host: "[2001:db8::1]" },
				{ id: 2, stream_id: 2, host: inject },
			],
		},
	});
	const { notes } = await previewOf(stageDir);
	assert.deepEqual(
		notes.map(({ code, names }) => [code, names]),
		[["custom-config", ["p2.test", "p3.test", "p4.test", "p5.test", "stream 5002"]]],
	);
});

it("names a host whose value would undo the quotes of the next one, and finds children by any form of id", async () => {
	const host = (id, values) => ({ id, domain_names: [`p${id}.test`], forward_host: "10.0.0.9", ...values });
	const location = (id, type) => ({ id, proxy_host_id: id, location_type: type, path: "^/api/\\d{3}$" });
	const types = [null, "", "@", "= ", "~ ", "~* ", "^~ ", "=", "~", "~*", "^~", "=\u00A0", '"/x', "/x #", "/x "];
	const stageDir = await writeStage("quotes", {
		proxy_hosts: {
			proxy_host: [
				...types.map((_, index) => host(index + 1)),
				host(20, { npmpro_lb_hash_key: '"' }),
				host(21, { forward_host: "'app" }),
				host(22),
				host(23),
			],
			npmpro_location: [
				...types.map((type, index) => location(index + 1, type)),
				{ id: 30, proxy_host_id: "22", path: "/a", forward_host: "a;" },
			],
			npmpro_proxy_host_server: [{ id: 1, proxy_host_id: "23", host: "a;" }],
		},
		redirection_hosts: {
			redirection_host: [{ id: 1, domain_names: ["r.test"], forward_domain_name: "example.com/#/x" }],
		},
	});
	const { notes } = await previewOf(stageDir);
	assert.deepEqual(
		notes.map(({ code, names }) => [code, names]),
		[
			[
				"custom-config",
				[
					"p8.test",
					"p9.test",
					"p10.test",
					"p11.test",
					"p12.test",
					"p13.test",
					"p14.test",
					"p15.test",
					"p20.test",
					"p21.test",
					"p22.test",
					"p23.test",
				],
			],
		],
	);
});

it("lists the administrators first, so that a long list of users never hides one", async () => {
	const user = Array.from({ length: 230 }, (_, id) => ({
		id,
		name: `u${id}`,
		email: `u${id}@example.com`,
		roles: id === 0 || id === 229 ? ["admin"] : [],
	}));
	const { users, counts } = await previewOf(await writeStage("many-users", { users: { user } }));
	assert.equal(counts.users, 230);
	assert.equal(users.length, 200);
	assert.deepEqual(
		users.slice(0, 3).map(({ name }) => name),
		["u0", "u229", "u1"],
	);
});
