import assert from "node:assert/strict";
import path from "node:path";
import { after, before, it } from "node:test";
import { global as logger } from "../logger.js";
import { PASSWORD, startApi } from "./support/api.js";
import { acmeDirectory, certbotSucceeds, makeCertificate } from "./support/certbot.js";
import { startFakeSmtp } from "./support/fake-smtp.js";
import { openSse } from "./support/sse.js";

// The backend log as a live source of /monitoring/logs/stream (schema/paths/monitoring/logs,
// wiki/Monitoring-Live-log): the source list, the refused parameters, history and live lines, and that no secret
// reaches the stream, with the real error paths of four features forced through the test support.

const SOURCES = "/monitoring/logs/sources";
const STREAM = "/monitoring/logs/stream";
const ACME = "https://acme.test/directory";
const MAXMIND = "https://download.maxmind.com";
const COUNTRY_DOWNLOAD = "/geoip/databases/GeoLite2-Country/download?suffix=tar.gz";
const MARKER = "backend-source-marker";
const backendQuery = (history) => `source=${"backend"}&history=${history}`;
const WAIT = 3000;
const EARLIER_LINE = /\[Global\] info backend-source-marker earlier$/u;
const LATER_LINE = /\[Global\] warn backend-source-marker later$/u;
const RESUMED_LINE = /resume-marker two$/u;
const EVENT_ID = /^[^-]+-\d+$/u;
const HTTP_401 = /HTTP 401/u;
// the delete failure is logged without certbot's output, so the token it echoes never reaches the stream
const CERTBOT_DELETE_FAILED = /\[TLS\] warn Certbot could not delete lineage npm-\d+/u;
const GEOIP_FAILED = /notify: geoip\.failed/u;
const secret = (kind) => `S3cr3t-${kind}-4711`;

let api;
let admin;
let reject;

before(async () => {
	api = await startApi({ env: { ACME_SERVER: ACME, NPMPRO_TEST_OUTBOUND: "mock", NPMPRO_TEST_SMTP: "loopback" } });
	api.outside.dns.set("acme.test", "192.0.2.40");
	acmeDirectory(api, ACME);
	admin = await api.admin();
	reject = await startFakeSmtp({ mode: "rcpt-550" });
});
after(async () => {
	await reject?.close();
	await api?.stop();
});

const open = (query) =>
	openSse(api.base, {
		path: `${STREAM}?${query}`,
		headers: { "x-forwarded-for": "198.51.100.210", cookie: admin.cookieHeader() },
	});
const isEvent = (name) => (item) => item.event === name;

it("lists the backend source as available with every setting off", async () => {
	assert.equal((await admin.put("/settings/runtime/logs", { write_log_files: false })).status, 200);
	assert.equal(
		(await admin.put("/settings/monitoring", { traffic_enabled: false, live_log_history: 1000 })).status,
		200,
	);
	const sources = await admin.get(SOURCES);
	assert.equal(sources.status, 200, sources.text);
	assert.deepEqual(
		sources.body.sources.map((s) => [s.id, s.available, s.reason]),
		[
			["access", false, "access-off"],
			["error", false, "files-off"],
			["stream", false, "files-off"],
			["tls", false, "files-off"],
			["backend", true, undefined],
		],
	);
});

it("refuses host, status and redact for the backend source with a public 400", async () => {
	for (const extra of ["host=npmpro", "host=proxy-1", "status=2xx", "redact=0", "redact=1"]) {
		const done = await fetch(`${api.base}/api${STREAM}?source=backend&${extra}`, {
			headers: { cookie: admin.cookieHeader(), "x-forwarded-for": "198.51.100.211" },
			signal: AbortSignal.timeout(WAIT),
		});
		assert.equal(done.status, 400, extra);
		assert.equal(typeof (await done.json()).error.message, "string", extra);
	}
});

it("streams one history line, live, and then new backend lines, filtered by q", async () => {
	logger.info("backend-source-marker earlier");
	const stream = await open(`source=backend&history=1&q=${MARKER}`);
	try {
		assert.equal(stream.status, 200);
		const history = await stream.next(isEvent("line"), WAIT);
		assert.equal(history.data.history, true);
		assert.match(history.data.raw, EARLIER_LINE);
		await stream.next(isEvent("live"), WAIT);
		logger.info("not matching");
		logger.warn("backend-source-marker later");
		const fresh = await stream.next((item) => item.event === "line" && item.data.history !== true, WAIT);
		assert.match(fresh.id, EVENT_ID);
		assert.match(fresh.data.raw, LATER_LINE);
		assert.equal(fresh.data.fields, undefined);
	} finally {
		stream.close();
	}
});

it("resumes the backend stream with Last-Event-ID and answers gap for an unknown id", async () => {
	const first = await open(backendQuery(0));
	let seen;
	try {
		await first.next(isEvent("live"), WAIT);
		logger.info("resume-marker one");
		seen = await first.next((item) => item.event === "line", WAIT);
	} finally {
		first.close();
	}
	logger.info("resume-marker two");
	const again = await openSse(api.base, {
		path: `${STREAM}?${backendQuery(0)}`,
		headers: { "x-forwarded-for": "198.51.100.212", cookie: admin.cookieHeader(), "last-event-id": seen.id },
	});
	try {
		const next = await again.next(isEvent("line"), WAIT);
		assert.match(next.data.raw, RESUMED_LINE);
		assert.equal(next.data.history, undefined);
	} finally {
		again.close();
	}
	const gapped = await openSse(api.base, {
		path: `${STREAM}?${backendQuery(0)}`,
		headers: { "x-forwarded-for": "198.51.100.213", cookie: admin.cookieHeader(), "last-event-id": "zzzzzzzz-5" },
	});
	try {
		await gapped.next(isEvent("gap"), WAIT);
		await gapped.next(isEvent("live"), WAIT);
	} finally {
		gapped.close();
	}
});

it("never sends a secret or the admin password, whichever error path wrote the line", async () => {
	const kinds = { dns: secret("dns"), oidc: secret("oidc"), smtp: secret("smtp"), geoip: secret("geoip") };

	// DNS: a certificate made with a working certbot, then a delete where certbot fails and echoes its credentials
	// ini the way a real one reads (the delete path must log none of it; the [hidden] scrub of logged lines is
	// covered by logs-scrub, logs-value-scrub, logs-redact and logs-backend-ring)
	const cred = await admin.post("/nginx/dns-credentials", {
		name: "Secrets check",
		provider: "cloudflare",
		fields: [{ key: "dns_cloudflare_api_token", value: kinds.dns }],
	});
	assert.equal(cred.status, 201, cred.text);
	await certbotSucceeds(api, await makeCertificate(path.join(api.root, "fake"), "secrets.example.com"));
	const certificate = await admin.post("/nginx/certificates", {
		provider: "letsencrypt",
		domain_names: ["*.secrets.example.com"],
		npmpro_dns_challenge: true,
		npmpro_dns_provider: "cloudflare",
		npmpro_dns_credential_id: cred.body.id,
	});
	assert.equal(certificate.status, 201, certificate.text);
	await api.outside.hookCommand(
		"certbot",
		`#!/bin/sh
case " $* " in
	*" delete "*) printf 'Failed to delete: dns_cloudflare_api_token = %s\\ndns_cloudflare_api_key = %s two\\n' "${kinds.dns}" "${kinds.dns}" >&2; exit 1 ;;
esac
exit 0
`,
	);
	const removed = await admin.delete(`/nginx/certificates/${certificate.body.id}`);
	assert.equal(removed.status, 200, removed.text);

	// OIDC: a discovery that answers 500 with the client secret in its body
	const idp = api.outside.http.get("https://down.example.com");
	idp.intercept({ path: "/.well-known/openid-configuration", method: "GET" }).reply(
		500,
		`client_secret=${kinds.oidc}`,
	);
	const oidc = await admin.post("/settings/oidc/test", {
		issuer_url: "https://down.example.com",
		client_id: "npmpro-client",
		client_secret: kinds.oidc,
	});
	assert.equal(oidc.status, 200, oidc.text);
	assert.equal(oidc.body.ok, false);

	// SMTP: a test mail the server refuses, with the saved password
	const saved = await admin.put("/settings/email", {
		host: "127.0.0.1",
		port: reject.port,
		security: "none",
		from_address: "npmpro@example.com",
		username: "mailer",
		password: kinds.smtp,
	});
	assert.equal(saved.status, 200, saved.text);
	const mail = await admin.post("/settings/email/test", {});
	assert.equal(mail.status, 400, mail.text);

	// GeoIP: a download MaxMind refuses with 401, its answer repeating the license key
	api.outside.http
		.get(MAXMIND)
		.intercept({ path: COUNTRY_DOWNLOAD, method: "GET" })
		.reply(401, `invalid license key ${kinds.geoip}`);
	const geo = await admin.put("/settings/geoip", {
		account_id: "777",
		license_key: kinds.geoip,
		editions: ["GeoLite2-Country"],
	});
	assert.equal(geo.status, 200, geo.text);
	let lastError = null;
	for (let waited = 0; waited < WAIT && !lastError; waited += 100) {
		lastError = (await admin.get("/settings/geoip")).body.last_error;
		if (!lastError) await new Promise((resolve) => setTimeout(resolve, 100));
	}
	assert.ok(lastError, `the GeoIP download did not record an error within ${WAIT} ms`);
	assert.match(lastError, HTTP_401);

	assert.equal((await admin.put("/settings/monitoring", { live_log_history: 1000 })).status, 200);
	const stream = await open(backendQuery(1000));
	try {
		assert.equal(stream.status, 200, JSON.stringify(stream.body));
		await stream.next(isEvent("live"), WAIT);
		const lines = stream.events.filter((item) => item.event === "line");
		// the DNS delete (a fixed line) and GeoIP failures wrote lines (the other two paths write none that holds their text)
		const shown = lines.map((item) => item.data.raw).join("\n");
		assert.match(shown, CERTBOT_DELETE_FAILED);
		assert.match(shown, GEOIP_FAILED);
		const everything = JSON.stringify(stream.events);
		for (const value of [...Object.values(kinds), PASSWORD]) {
			assert.equal(everything.includes(value), false, value);
		}
	} finally {
		stream.close();
	}
});
