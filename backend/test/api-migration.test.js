import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, beforeEach, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { maintenance } from "../lib/database/maintenance.js";
import { adminToken } from "./support/admin-token.js";
import { startApi } from "./support/api.js";
import { fillRow } from "./support/database.js";
import { ACCOUNT, OLD_PASSWORD, oldInstall } from "./support/old-install.js";

const A_SECRET = /made-up-token|list-password|\$2[aby]\$/u;
const AUTOMATIC = /-auto\.npmpro$/u;
const HOOK = /hook/u;
const CERTIFICATE = /BEGIN CERTIFICATE/u;
const OLD_PAGE = /old/u;
const UNREADABLE_KEY = /custom_ssl\/npm-2\/privkey\.pem/u;

// /migration: the takeover of an older installation through the real app, by upload and by folder

const HIDDEN = Object.fromEntries(
	["proxy_hosts", "redirection_hosts", "dead_hosts", "streams", "access_lists", "certificates"].map((name) => [
		name,
		"hidden",
	]),
);
HIDDEN.visibility = "user";
const OCTET = { "content-type": "application/octet-stream" };
let api;
let admin;
const data = (...parts) => path.join(api.root, "data", ...parts);
const upload = (bytes, session = admin) => session.send("POST", "/migration/upload", { form: bytes, headers: OCTET });
const stages = async () => (await readdir(data("backups"))).filter((name) => name.startsWith("."));
const TABLES = [
	"proxy_host",
	"redirection_host",
	"dead_host",
	"stream",
	"certificate",
	"access_list_auth",
	"access_list",
	"npmpro_dns_credential",
];

before(async () => {
	api = await startApi();
	admin = await api.admin();
});
beforeEach(async () => {
	for (const table of ["npmpro_location", "npmpro_proxy_host_access_list", ...TABLES]) await api.db(table).del();
	for (const table of ["auth", "user_permission"]) await api.db(table).whereNot("user_id", 1).del();
	await api.db("user").whereNot("id", 1).del();
	await rm(path.join(api.root, "import"), { recursive: true, force: true });
	await rm(data("custom_nginx"), { recursive: true, force: true });
	await mkdir(data("custom_nginx"), { recursive: true });
	await writeFile(data("custom_nginx/stream.conf"), "");
});
after(async () => {
	await api?.stop();
});

const withInstall = async (options, run) => {
	const old = await oldInstall(options);
	try {
		return await run(old);
	} finally {
		await old.cleanup();
	}
};
const apply = (token, body = {}) =>
	admin.post(`/migration/${token}/apply`, { users: true, custom_nginx: true, confirm: true, ...body });

for (const kind of ["npm-2.9.0", "npm-2.17.1", "plus"]) {
	// biome-ignore lint/suspicious/noLoopFunc: api and admin are set once, before the tests run
	it(`takes over ${kind} from an upload`, async () => {
		await withInstall({ kind }, async (old) => {
			const opened = await upload(await old.archive());
			assert.equal(opened.status, 200, opened.text);
			const { token, preview } = opened.body;
			assert.equal(preview.project, kind === "plus" ? "plus" : "npm");
			assert.equal(preview.counts.proxy_hosts, 1);
			assert.equal(preview.counts.users, 2);
			assert.deepEqual(preview.items.proxy_hosts, ["app.example.com"]);
			assert.doesNotMatch(opened.text, A_SECRET);
			// nothing changed yet
			assert.equal((await admin.get("/nginx/proxy-hosts")).body.length, 0);

			const done = await apply(token);
			assert.equal(done.status, 200, done.text);
			assert.deepEqual(done.body.offline_hosts, []);
			assert.match(done.body.automatic_backup, AUTOMATIC);
			const [host] = (await admin.get("/nginx/proxy-hosts?expand=owner")).body;
			assert.deepEqual(host.domain_names, ["app.example.com"]);
			assert.equal(host.owner.email, "john.doe@example.com");
			const conf = await readFile(data("tls/certbot/renewal/npm-1.conf"), "utf8");
			assert.doesNotMatch(conf, HOOK);
			assert.match(conf, new RegExp(`account = ${ACCOUNT}`, "u"));
			assert.equal(existsSync(data("tls/certbot/live/npm-1/fullchain.pem")), true);
			assert.match(await readFile(data("tls/custom/npm-2/chain.pem"), "utf8"), CERTIFICATE);
			assert.equal(await readFile(data("custom_nginx/http.conf"), "utf8"), "# from the old installation\n");
			assert.equal(existsSync(data("custom_nginx/stream.conf")), true);
			// the oldest one was saved without a default site: this instance keeps its own setting and page
			const page = await readFile(data("public/html/index.html"), "utf8").catch(() => "");
			assert.equal(OLD_PAGE.test(page), kind !== "npm-2.9.0");
			const session = api.client();
			const signedIn = await session.post("/tokens", { identity: "john.doe@example.com", secret: OLD_PASSWORD });
			assert.equal(signedIn.status, 200, signedIn.text);
			assert.deepEqual(await stages(), []);
			const [entry] = (await admin.get("/audit-log")).body;
			assert.equal(`${entry.action} ${entry.object_type}`, "imported migration");
			assert.equal((await admin.get("/migration")).body.available, false);
		});
	});
}

it("names what is lost, and the old account with the administrator's address becomes part of this one", async () => {
	const alter = async (knex) => {
		await knex("user").where("id", 1).update({ email: "Admin@Example.com" });
		await knex("dead_host").update({ advanced_config: "add_header X-Old 1;" });
	};
	await withInstall({ alter, provider: "route53", credentials: "aws_access_key_id = made-up" }, async (old) => {
		const { token, preview } = (await upload(await old.archive())).body;
		assert.deepEqual(
			preview.notes.map(({ code }) => code),
			[
				"cache-assets",
				"block-exploits",
				"provider-missing",
				"certificate-renewal",
				"certificate-expired",
				"custom-config",
			],
		);
		assert.deepEqual(
			preview.users.map((user) => user.is_you),
			[true, false],
		);
		const done = await apply(token);
		assert.equal(done.status, 200, done.text);
		assert.equal((await admin.get("/users")).body.length, 2);
		assert.equal((await admin.get("/users/me")).status, 200);
		const [certificate] = await api.db("certificate").orderBy("id");
		assert.equal(certificate.owner_user_id, 1);
	});
});

it("names a host whose forward authentication got its address from the old container", async () => {
	const alter = (knex) => knex("proxy_host").update({ npmplus_auth_request: "authelia" });
	await withInstall({ kind: "plus", alter }, async (old) => {
		const { token, preview } = (await upload(await old.archive())).body;
		const note = preview.notes.find(({ code }) => code === "auth-request");
		assert.deepEqual(note, { code: "auth-request", count: 1, names: ["app.example.com"] });
		await admin.delete(`/migration/${token}`);
	});
});

it("takes the installation next to an old copy of its database, and names the copy", async () => {
	const alter = (knex) => knex("proxy_host").update({ domain_names: '["new.example.com"]' });
	await withInstall({ alter }, async (old) => {
		await writeFile(path.join(old.dir, "database.sqlite"), "an old copy");
		const opened = await upload(await old.archive(["database.sqlite", "data", "etc"]));
		assert.equal(opened.status, 200, opened.text);
		const { token, preview } = opened.body;
		assert.deepEqual(preview.items.proxy_hosts, ["new.example.com"]);
		assert.deepEqual(
			preview.notes.find(({ code }) => code === "other-databases"),
			{ code: "other-databases", count: 1, names: ["database.sqlite"] },
		);
		await admin.delete(`/migration/${token}`);
	});
});

it("runs one takeover at a time and forgets a cancelled one", async () => {
	await withInstall({}, async (old) => {
		const bytes = await old.archive();
		const answers = await Promise.all([upload(bytes), upload(bytes)]);
		assert.deepEqual(
			answers.map(({ status }) => status).toSorted((a, b) => a - b),
			[200, 409],
		);
		const { token } = answers.find(({ status }) => status === 200).body;
		assert.equal((await admin.delete(`/migration/${token}`)).body, true);
		assert.equal((await apply(token)).status, 410);
	});
});

it("takes over the develop image's database, and names the hosts that are off afterwards", async () => {
	const alter = async (knex) => {
		await knex("proxy_host").where("id", 2).update({ certificate_id: 0 });
		await knex("redirection_host").update({ certificate_id: 0 });
	};
	await withInstall({ kind: "plus-develop", alter }, async (old) => {
		const opened = await upload(await old.archive());
		assert.equal(opened.status, 200, opened.text);
		assert.ok(opened.body.preview.counts.proxy_hosts > 0);
		assert.deepEqual(opened.body.preview.notes[0], {
			code: "switched-off",
			count: 2,
			names: ["two.develop.test", "redirect.develop.test"],
		});
		await admin.delete(`/migration/${opened.body.token}`);
		assert.deepEqual(await stages(), []);
	});
});

it("without the old users everything belongs to the administrator", async () => {
	await withInstall({}, async (old) => {
		const { token } = (await upload(await old.archive())).body;
		assert.equal((await apply(token, { users: false })).status, 200);
		assert.equal((await admin.get("/users")).body.length, 1);
		assert.equal((await admin.get("/nginx/proxy-hosts")).body[0].owner_user_id, 1);
	});
});

const mountFolder = async (old) => {
	await cp(old.dataDir, path.join(api.root, "import/data"), { recursive: true });
	await cp(path.join(old.dir, "etc/letsencrypt"), path.join(api.root, "import/letsencrypt"), { recursive: true });
};

it("reads a mounted folder", async () => {
	await withInstall({}, async (old) => {
		await mountFolder(old);
		assert.equal((await admin.get("/migration")).body.folder, true);
		const opened = await admin.post("/migration/folder");
		assert.equal(opened.status, 200, opened.text);
		assert.equal(opened.body.preview.counts.certificates, 2);
		await admin.delete(`/migration/${opened.body.token}`);
	});
});

const until = async (check) => {
	for (let tries = 0; tries < 2000; tries += 1) {
		if (await check()) return;
		await sleep(5);
	}
	throw new Error("it did not happen");
};

// a closed window or page: nobody has the token, so the stage with its keys must not wait for the 30 minutes
it("drops the opened files of a client that left before the answer", async () => {
	await withInstall({}, async (old) => {
		await mountFolder(old);
		for (const [url, body, headers] of [
			["/migration/upload", await old.archive(), OCTET],
			["/migration/folder", undefined, {}],
		]) {
			assert.deepEqual(await stages(), []);
			const gone = new AbortController();
			const request = fetch(`${api.base}/api${url}`, {
				method: "POST",
				headers: { cookie: admin.cookieHeader(), ...headers },
				body,
				signal: gone.signal,
			}).then(
				() => "answered",
				() => "gone",
			);
			// the files are being read
			await until(async () => (await stages()).some((name) => name.startsWith(".restore-")));
			gone.abort();
			assert.equal(await request, "gone");
			await until(async () => (await stages()).length === 0);
			// the request no longer counts as a running write: a database move would wait for it until the next restart
			await maintenance.idle({ timeoutMs: 2000 });
		}
	});
});

// root reads every file, so the refusal can only be seen as another user
it("names a file of the folder that it cannot read", { skip: process.getuid() === 0 }, async () => {
	await withInstall({}, async (old) => {
		await mountFolder(old);
		await chmod(path.join(api.root, "import/data/custom_ssl/npm-2/privkey.pem"), 0o000);
		const refused = await admin.post("/migration/folder");
		assert.equal(refused.body.error.message_i18n, "migration.error.unreadable");
		assert.match(refused.text, UNREADABLE_KEY);
		assert.deepEqual(await stages(), []);
	});
});

it("a failed nginx test leaves the instance as it was and the preview usable without the custom files", async () => {
	await withInstall({}, async (old) => {
		const { token } = (await upload(await old.archive())).body;
		const custom = data("custom_nginx/http.conf");
		await writeFile(
			path.join(api.root, "fake/nginx.hook"),
			`#!/bin/sh\nif grep -q "old installation" "${custom}" 2>/dev/null; then echo "unknown directive in ${custom}" >&2; exit 1; fi\n`,
			{ mode: 0o755 },
		);
		try {
			const failed = await apply(token);
			assert.equal(failed.status, 400, failed.text);
			assert.equal(failed.body.error.message_i18n, "backup.error.nginx-failed");
			assert.equal((await admin.get("/nginx/proxy-hosts")).body.length, 0);
			assert.equal((await admin.get("/users")).body.length, 1);
			assert.equal(existsSync(custom), false);
			const again = await apply(token, { custom_nginx: false });
			assert.equal(again.status, 200, again.text);
			assert.equal((await admin.get("/nginx/proxy-hosts")).body.length, 1);
		} finally {
			await rm(path.join(api.root, "fake/nginx.hook"), { force: true });
		}
	});
});

it("refuses a used instance, a limited user and an API token", async () => {
	const limited = await api.limited(HIDDEN);
	assert.equal((await limited.get("/migration")).status, 403);
	const status = await admin.get("/migration");
	const token = await adminToken(api);
	for (const [method, url] of [
		["get", "/migration"],
		["post", "/migration/upload"],
		["post", "/migration/folder"],
		["post", "/migration/some-token/apply"],
		["delete", "/migration/some-token"],
	]) {
		assert.equal((await token[method](url)).status, 403, `${method} ${url}`);
		assert.equal((await api.client()[method](url)).status, 401, `${method} ${url}`);
	}
	assert.deepEqual([status.body.available, status.body.reasons], [false, ["users"]]);
	await withInstall({}, async (old) => {
		const refused = await upload(await old.archive());
		assert.equal(refused.status, 409);
		assert.equal(refused.body.error.message_i18n, "migration.error.not-empty");
		assert.deepEqual(await stages(), []);
	});
});

const insert = async (knex, table, values) => {
	const info = await knex(table).columnInfo();
	const now = "2025-01-01 10:00:00";
	const row = fillRow(info, { created_on: now, modified_on: now, is_deleted: 0, meta: "{}", ...values });
	await knex(table).insert(Object.fromEntries(Object.entries(row).filter(([name]) => name in info)));
};

it("the preview names streams with their own config, a certificate without its chain and every custom file", async () => {
	const alter = (knex) =>
		insert(knex, "stream", {
			owner_user_id: 1,
			incoming_port: "5000",
			forwarding_host: "10.0.0.3",
			forwarding_port: "5001",
			tcp_forwarding: 1,
			udp_forwarding: 0,
			enabled: 1,
			npmplus_advanced_config: "proxy_timeout 1h;",
		});
	await withInstall({ kind: "plus", alter }, async (old) => {
		await rm(path.join(old.dataDir, "tls/custom/npm-2/fullchain.pem"));
		await mkdir(path.join(old.dataDir, "custom_nginx/sites"), { recursive: true });
		await writeFile(path.join(old.dataDir, "custom_nginx/sites/a.conf"), "# a\n");
		const { token, preview } = (await upload(await old.archive())).body;
		const note = (wanted) => preview.notes.find(({ code }) => code === wanted)?.names;
		assert.deepEqual(note("custom-config"), ["stream 5000"]);
		assert.deepEqual(note("certificate-files"), ["Custom"]);
		assert.deepEqual(preview.items.custom_nginx, ["http.conf", "sites/a.conf"]);
		assert.equal(preview.counts.custom_nginx, 2);
		assert.equal(preview.counts.settings_default_site, 1);
		assert.deepEqual(preview.items.settings_default_site, ["html"]);
		await admin.delete(`/migration/${token}`);
	});
});

it("the preview names the old files a newer one replaces", async () => {
	await withInstall({}, async (old) => {
		await mkdir(path.join(old.dataDir, "custom_nginx"));
		await writeFile(path.join(old.dataDir, "custom_nginx/http.conf"), "# newer\n");
		const { token, preview } = (await upload(await old.archive())).body;
		assert.deepEqual(preview.notes[0], { code: "older-files", count: 1, names: ["nginx/custom/http.conf"] });
		await admin.delete(`/migration/${token}`);
	});
});

it("the preview names the custom nginx files that are left out, by upload and by folder", async () => {
	await withInstall({}, async (old) => {
		await mkdir(path.join(old.dataDir, "custom_nginx"));
		await writeFile(path.join(old.dataDir, "custom_nginx/my site.conf"), "# left out\n");
		const note = { code: "custom-files-skipped", count: 1, names: ["custom_nginx/my site.conf"] };
		await mountFolder(old);
		for (const opened of [await upload(await old.archive()), await admin.post("/migration/folder")]) {
			assert.deepEqual(
				opened.body.preview.notes.find(({ code }) => code === note.code),
				note,
			);
			await admin.delete(`/migration/${opened.body.token}`);
		}
	});
});

it("DNS credentials of two old owners never differ by the case of their name only", async () => {
	const alter = (knex) =>
		insert(knex, "certificate", {
			owner_user_id: 2,
			provider: "letsencrypt",
			nice_name: "second.example.com",
			domain_names: JSON.stringify(["second.example.com"]),
			expires_on: "2025-01-01 10:00:00",
			meta: JSON.stringify({
				dns_challenge: true,
				dns_provider: "MyDns",
				dns_provider_credentials: "key = made-up-token",
			}),
		});
	await withInstall({ alter, provider: "mydns" }, async (old) => {
		const { token } = (await upload(await old.archive())).body;
		assert.equal((await apply(token, { users: false })).status, 200);
		const names = await api.db("npmpro_dns_credential").orderBy("id").pluck("name");
		assert.deepEqual(names, ["mydns", "MyDns (2)"]);
	});
});

const automaticBackups = async () => (await readdir(data("backups"))).filter((name) => AUTOMATIC.test(name)).length;
const addHost = (knex) =>
	insert(knex, "proxy_host", {
		owner_user_id: 1,
		domain_names: JSON.stringify(["mine.example.com"]),
		forward_scheme: "http",
		forward_host: "10.0.0.9",
		forward_port: 80,
		enabled: 0,
		locations: "[]",
		npmpro_nginx_err: "",
	});

it("an instance that was used after the preview is not replaced", async () => {
	await withInstall({}, async (old) => {
		const bytes = await old.archive();
		const changes = [
			["proxy_host", () => addHost(api.db)],
			["user", () => api.limited(HIDDEN)],
		];
		for (const [table, change] of changes) {
			const { token } = (await upload(bytes)).body;
			await change();
			const rows = await api.db(table).orderBy("id");
			const backups = await automaticBackups();
			const refused = await apply(token);
			assert.equal(refused.status, 409, refused.text);
			assert.equal(refused.body.error.message_i18n, "migration.error.not-empty");
			assert.deepEqual(await api.db(table).orderBy("id"), rows);
			assert.equal(await automaticBackups(), backups);
			// only the preview's own stage is left
			assert.equal((await stages()).length, 1);
			await admin.delete(`/migration/${token}`);
			await api.db("proxy_host").del();
		}
	});
});

it("every table that holds an item, and a second user, count as in use", async () => {
	const rows = {
		"proxy-hosts": ["proxy_host"],
		"redirection-hosts": ["redirection_host"],
		"dead-hosts": ["dead_host"],
		streams: ["stream"],
		certificates: ["certificate"],
		"access-lists": ["access_list"],
		"dns-credentials": ["npmpro_dns_credential"],
		users: ["user", { id: 99, email: "second@example.com" }],
	};
	for (const [reason, [table, values]] of Object.entries(rows)) {
		await insert(api.db, table, { owner_user_id: 1, ...values });
		const status = (await admin.get("/migration")).body;
		assert.deepEqual([status.available, status.reasons], [false, [reason]], table);
		await (table === "user" ? api.db(table).where("id", 99).del() : api.db(table).del());
	}
	assert.equal((await admin.get("/migration")).body.available, true);
});

it("cancel waits for an apply that runs", async () => {
	await withInstall({}, async (old) => {
		const { token } = (await upload(await old.archive())).body;
		const mark = path.join(api.root, "fake/apply-runs");
		await writeFile(path.join(api.root, "fake/nginx.hook"), `#!/bin/sh\ntouch "${mark}"\nsleep 1\n`, {
			mode: 0o755,
		});
		try {
			const running = apply(token);
			const done = running.then((answer) => answer);
			while (!existsSync(mark)) await sleep(20);
			const cancelled = await admin.delete(`/migration/${token}`);
			assert.equal(cancelled.status, 409, cancelled.text);
			assert.equal(cancelled.body.error.message_i18n, "backup.error.busy");
			assert.equal((await done).status, 200);
		} finally {
			await rm(path.join(api.root, "fake/nginx.hook"), { force: true });
			await rm(mark, { force: true });
		}
	});
});

it("the restore preview does not open a takeover", async () => {
	await withInstall({}, async (old) => {
		const { token } = (await upload(await old.archive())).body;
		const checked = await admin.post(`/backups/restore/${token}/check`, { types: ["proxy_hosts"] });
		assert.equal(checked.status, 410, checked.text);
		await admin.delete(`/migration/${token}`);
	});
});

it("old data of an unexpected shape is a failed conversion, not an internal error", async () => {
	const alter = (knex) => knex("proxy_host").update({ domain_names: '"app.example.com"' });
	await withInstall({ alter }, async (old) => {
		const refused = await upload(await old.archive());
		assert.equal(refused.status, 400, refused.text);
		assert.equal(refused.body.error.message_i18n, "migration.error.conversion-failed");
		assert.deepEqual(await stages(), []);
	});
});

it("a limited user reaches no part, and a token is its owner's for 30 minutes", async () => {
	await withInstall({}, async (old) => {
		const bytes = await old.archive();
		const { token } = (await upload(bytes)).body;
		const limited = await api.limited(HIDDEN);
		for (const [method, url] of [
			["post", "/migration/upload"],
			["post", "/migration/folder"],
			["delete", `/migration/${token}`],
		]) {
			assert.equal((await limited[method](url)).status, 403, url);
		}
		const choices = { users: true, custom_nginx: true, confirm: true };
		assert.equal((await limited.post(`/migration/${token}/apply`, choices)).status, 403);
		await api.db("user_permission").whereNot("user_id", 1).del();
		await api.db("auth").whereNot("user_id", 1).del();
		await api.db("user").whereNot("id", 1).del();
		// the preview is still there for its owner
		assert.equal((await apply(token)).status, 200);
	});
});
