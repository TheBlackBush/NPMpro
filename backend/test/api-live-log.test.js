import assert from "node:assert/strict";
import { appendFile } from "node:fs/promises";
import path from "node:path";
import { after, before, it } from "node:test";
import { generateApiToken } from "../lib/api-token.js";
import { startApi } from "./support/api.js";
import { newAdmin } from "./support/auth.js";
import { openSse } from "./support/sse.js";

// /monitoring/logs/sources and /monitoring/logs/stream (schema/paths/monitoring/logs, wiki/Monitoring-Live-log-API):
// who may read the nginx logs, what a bad query answers before the first byte, the opening events, redaction,
// resuming with Last-Event-ID, the per-user limit and the re-check that ends a stream (short timers through
// NPMPRO_TEST_LOG_LIMITS).

const SOURCES = "/monitoring/logs/sources";
const STREAM = "/monitoring/logs/stream";
const ACCESS_LOG = "data/nginx/logs/access.log";
const WAIT = 3000;
const EVENT_ID = /^[^-]+-\d+$/u;
const SECRET = "s3cret";
const line = (host, target = "/a", status = 200) =>
	`[01/Dec/2026:12:04:30 +0000] ${host} 203.0.113.7 0.001 "GET ${target} HTTP/2.0" ${status} 12 "-" "curl/8" "-" "-" - - - -\n`;
const SEEDED = line("seed.example.com", `http://bob:pw@x.example/a?token=${SECRET}`);
const SECTIONS = ["proxy_hosts", "redirection_hosts", "dead_hosts", "streams", "access_lists", "certificates"];
const levels = (level) => Object.fromEntries(SECTIONS.map((section) => [section, level]));
const now = () => Math.floor(Date.now() / 1000);

let api;
let admin;
let tokens = 0;

before(async () => {
	api = await startApi({
		env: {
			LOGROTATE: "true",
			NPMPRO_TEST_LOG_LIMITS: JSON.stringify({ recheckMs: 300 }),
		},
		files: {
			"/data/nginx/logs/access.log": SEEDED,
			"/data/nginx/logs/error.log": "2026/12/01 12:00:00 [error] 1#1: *1 open() failed, client: 203.0.113.7\n",
		},
	});
	admin = await api.admin();
});
after(() => api?.stop());

const append = (text) => appendFile(path.join(api.root, ACCESS_LOG), text);
const open = (session, query = "source=access", headers = {}) =>
	openSse(api.base, {
		path: `${STREAM}?${query}`,
		headers: { "x-forwarded-for": session.ip ?? "198.51.100.200", cookie: session.cookieHeader(), ...headers },
	});
const isEvent = (name) => (item) => item.event === name;
const isLine = (item) => item.event === "line" && item.data.history !== true;

const makeToken = async (userId, fields = {}) => {
	tokens += 1;
	const made = generateApiToken();
	await api.db("npmpro_api_token").insert({
		user_id: userId,
		name: `log token ${tokens}`,
		lookup_id: made.lookupId,
		secret_hash: made.secretHash,
		is_admin: true,
		visibility: "all",
		...levels("view"),
		created_on: now(),
		expires_on: now() + 3600,
		...fields,
	});
	return made.token;
};
const bearerOpen = (token, query = "source=access") =>
	openSse(api.base, { path: `${STREAM}?${query}`, headers: { authorization: `Bearer ${token}` } });

it("answers 401 without a credential and 403 to a user who is not an administrator", async () => {
	for (const url of [SOURCES, `${STREAM}?source=access`, `${STREAM}?source=backend`]) {
		const anonymous = await api.client().get(url);
		assert.equal(anonymous.status, 401, url);
		const user = await api.limited({ visibility: "all", ...levels("manage") });
		const refused = await user.get(url);
		assert.equal(refused.status, 403, url);
		assert.equal(refused.headers.get("content-type").includes("json"), true);
		const token = await makeToken(user.user.id, { is_admin: false });
		const viaToken = await api.client().get(url, { headers: { authorization: `Bearer ${token}` } });
		assert.equal(viaToken.status, 403, url);
	}
});

it("lists the sources an administrator may read", async () => {
	const sources = await admin.get(SOURCES);
	assert.equal(sources.status, 200, sources.text);
	assert.deepEqual(
		sources.body.sources.map((s) => [s.id, s.available, s.reason]),
		[
			["access", true, undefined],
			["error", true, undefined],
			["stream", true, undefined],
			["tls", false, "tls-off"],
			["backend", true, undefined],
		],
	);
	assert.equal(typeof sources.body.history, "number");
	const user = await newAdmin(api, admin);
	const token = await makeToken(user.user.id);
	const viaToken = await api.client().get(SOURCES, { headers: { authorization: `Bearer ${token}` } });
	assert.equal(viaToken.status, 200, viaToken.text);
});

it("refuses a bad query before the first byte with a public 400", async () => {
	const bad = [
		"source=nope",
		["source=access", "history=5000"],
		["source=error", "status=2xx"],
		["source=access", `q=${"a".repeat(201)}`],
		["source=access", "x=1"],
		["source=access", "host=stream-1"],
		["source=stream", "host=proxy-1"],
		["source=access", "source=error"],
		["source=access", "host=proxy-0"],
		["source=access", "host=bogus"],
		["source=access", "redact=2"],
		["source=access", "status=1xx"],
		["source=access", "history=-1"],
		"",
	];
	for (const parts of bad) {
		const query = [parts].flat().join("&");
		// a wrongly accepted query would be a live stream: the timeout fails the test at once
		const done = await fetch(`${api.base}/api${STREAM}?${query}`, {
			headers: { cookie: admin.cookieHeader(), "x-forwarded-for": "198.51.100.201" },
			signal: AbortSignal.timeout(3000),
		});
		assert.equal(done.status, 400, query);
		assert.equal(done.headers.get("content-type").includes("json"), true, query);
		assert.equal(typeof (await done.json()).error.message, "string", query);
	}
});

it("streams the opening bytes, the history, live and then new lines, with the stream headers", async () => {
	const stream = await open(admin);
	try {
		assert.equal(stream.status, 200);
		assert.equal(stream.headers.get("content-type"), "text/event-stream; charset=utf-8");
		assert.equal(stream.headers.get("cache-control"), "no-store");
		assert.equal(stream.headers.get("x-accel-buffering"), "no");
		await stream.next((item) => item.comment === "open", WAIT);
		const history = await stream.next(isEvent("line"), WAIT);
		assert.equal(history.data.history, true);
		assert.equal(history.data.raw.includes("seed.example.com"), true);
		assert.equal(history.data.fields.status, 200);
		assert.equal(history.data.fields.host, "seed.example.com");
		assert.equal(history.data.fields.target, "http://x.example/a?[hidden]");
		await stream.next(isEvent("live"), WAIT);
		await append(line("fresh.example.com"));
		const fresh = await stream.next(isLine, WAIT);
		assert.match(fresh.id, EVENT_ID);
		assert.equal(fresh.data.fields.status, 200);
		assert.equal(fresh.data.fields.host, "fresh.example.com");
	} finally {
		stream.close();
	}
});

it("hides a query value and userinfo, and a q never matches what is hidden", async () => {
	const hidden = await open(admin);
	const shown = await open(admin, "source=access&redact=0");
	const search = await open(admin, `source=access&q=${SECRET}`);
	try {
		const first = await hidden.next(isEvent("line"), WAIT);
		assert.equal(first.data.raw.includes(SECRET), false);
		assert.equal(first.data.raw.includes("pw@"), false);
		assert.equal(first.data.raw.includes("?[hidden]"), true);
		const plain = await shown.next(isEvent("line"), WAIT);
		assert.equal(plain.data.raw.includes(`token=${SECRET}`), true);
		assert.equal(plain.data.raw.includes("pw@"), false);
		await search.next(isEvent("live"), WAIT);
		await append(line("later.example.com", `/b?token=${SECRET}`));
		const hit = await shown.next(isLine, WAIT);
		assert.equal(hit.data.raw.includes(`token=${SECRET}`), true);
		assert.equal(hit.data.fields.target, `/b?token=${SECRET}`);
		const masked = await hidden.next(isLine, WAIT);
		assert.equal(masked.data.fields.target, "/b?[hidden]");
		assert.equal(masked.data.raw.includes(SECRET), false);
		await new Promise((resolve) => setTimeout(resolve, 1200));
		assert.deepEqual(
			search.events.filter((item) => item.event === "line"),
			[],
		);
	} finally {
		hidden.close();
		shown.close();
		search.close();
	}
});

it("resumes with Last-Event-ID without history, and answers gap for an id it cannot resume from", async () => {
	const keeper = await open(admin);
	const first = await open(admin);
	try {
		await first.next(isEvent("live"), WAIT);
		await append(line("one.example.com"));
		const seen = await first.next(isLine, WAIT);
		first.close();
		await append(line("two.example.com"));
		await keeper.next((item) => isLine(item) && item.data.raw.includes("two.example.com"), WAIT);
		const again = await open(admin, "source=access", { "last-event-id": seen.id });
		try {
			const next = await again.next(isEvent("line"), WAIT);
			assert.equal(next.data.raw.includes("two.example.com"), true);
			assert.equal(next.data.history, undefined);
			assert.equal(
				again.events.some((item) => item.event === "live" || item.event === "gap"),
				false,
			);
		} finally {
			again.close();
		}
		for (const id of ["zzzzzzzz-5", "not-an-id", "-1", "x".repeat(300)]) {
			const gapped = await open(admin, "source=access", { "last-event-id": id });
			try {
				assert.equal(gapped.status, 200, id);
				await gapped.next(isEvent("gap"), WAIT);
				await gapped.next(isEvent("live"), WAIT);
			} finally {
				gapped.close();
			}
		}
	} finally {
		first.close();
		keeper.close();
	}
});

it("streams for an administrator API token", async () => {
	const token = await makeToken(admin.user?.id ?? 1);
	const stream = await bearerOpen(token);
	try {
		assert.equal(stream.status, 200);
		await stream.next(isEvent("live"), WAIT);
	} finally {
		stream.close();
	}
});

it("closes the sixth stream of one administrator with limit-user", async () => {
	const user = await newAdmin(api, admin);
	const streams = [];
	try {
		for (let i = 0; i < 5; i++) {
			streams.push(await open(user));
		}
		const sixth = await open(user);
		streams.push(sixth);
		const closed = await sixth.next(isEvent("closed"), WAIT);
		assert.deepEqual(closed.data, { reason: "limit-user", reconnect: false });
	} finally {
		for (const stream of streams) stream.close();
	}
});

it("ends a stream when its session is revoked, its user disabled or demoted, or its token expires", async () => {
	const revoked = await newAdmin(api, admin);
	const stream = await open(revoked);
	try {
		await stream.next(isEvent("live"), WAIT);
		const cookie = revoked.cookieHeader();
		assert.equal((await revoked.delete("/tokens")).status, 200);
		assert.notEqual(cookie, "");
		const closed = await stream.next(isEvent("closed"), WAIT);
		assert.deepEqual(closed.data, { reason: "revoked", reconnect: false });
	} finally {
		stream.close();
	}

	const disabled = await newAdmin(api, admin);
	const second = await open(disabled);
	try {
		await second.next(isEvent("live"), WAIT);
		assert.equal((await admin.put(`/users/${disabled.user.id}`, { is_disabled: true })).status, 200);
		const closed = await second.next(isEvent("closed"), WAIT);
		assert.deepEqual(closed.data, { reason: "revoked", reconnect: false });
	} finally {
		second.close();
	}

	const demoted = await newAdmin(api, admin);
	const third = await open(demoted);
	try {
		await third.next(isEvent("live"), WAIT);
		assert.equal((await admin.put(`/users/${demoted.user.id}`, { roles: [] })).status, 200);
		const closed = await third.next(isEvent("closed"), WAIT);
		assert.deepEqual(closed.data, { reason: "revoked", reconnect: false });
	} finally {
		third.close();
	}

	const owner = await newAdmin(api, admin);
	// Long enough to open the stream on a busy machine: an expired token gets a 401 and no event.
	const token = await makeToken(owner.user.id, { expires_on: now() + 4 });
	const fourth = await bearerOpen(token);
	try {
		await fourth.next(isEvent("live"), WAIT);
		const closed = await fourth.next(isEvent("closed"), 7000);
		assert.deepEqual(closed.data, { reason: "session", reconnect: true });
	} finally {
		fourth.close();
	}
});
