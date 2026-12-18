import assert from "node:assert/strict";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, it, mock } from "node:test";
import { startApi } from "./support/api.js";
import { created } from "./support/hosts.js";

let api;
let admin;
let internalCertificate;
let counter = 0;

before(async () => {
	// before the backend loads: the OCSP fetcher takes Date.now at load
	mock.timers.enable({ apis: ["Date"], now: Date.now() });
	api = await startApi({ env: { ACME_OCSP_STAPLING: "true" } });
	admin = await api.admin();
	internalCertificate = (await import("../internal/certificate.js")).default;
});
after(() => {
	mock.timers.reset();
	return api?.stop();
});

const live = (id) => path.join(api.root, `data/tls/certbot/live/npm-${id}`);
const letsencrypt = async () => {
	counter += 1;
	const [id] = await api.db("certificate").insert({
		owner_user_id: 1,
		created_on: "2026-01-01 00:00:00",
		modified_on: "2026-01-01 00:00:00",
		provider: "letsencrypt",
		nice_name: `le${counter}`,
		domain_names: JSON.stringify([`le${counter}.example.com`]),
		expires_on: "2099-01-01 00:00:00",
		meta: "{}",
	});
	await mkdir(live(id), { recursive: true });
	await writeFile(path.join(live(id), "fullchain.pem"), "cert");
	await writeFile(path.join(live(id), "privkey.pem"), "key");
	return id;
};
const proxyHost = async (certificate) => {
	counter += 1;
	return created(
		await admin.post("/nginx/proxy-hosts", {
			domain_names: [`rr${counter}.example.com`],
			forward_scheme: "http",
			forward_host: "10.0.1.1",
			forward_port: 8000,
			certificate_id: certificate,
		}),
		"host",
	);
};

// the fake certbot rewrites each listed file during `renew`; the fake OCSP fetcher writes each listed file when it runs
const renewalWrites = (files) =>
	api.outside.hookCommand(
		"certbot",
		`#!/bin/sh
case " $* " in *" renew "*) for f in ${files.map((file) => `"${file}"`).join(" ")}; do echo more >> "$f"; done;; esac
`,
	);
const fetcherWrites = (files) =>
	writeFile(
		path.join(api.root, "bin/certbot-ocsp-fetcher.sh"),
		`#!/bin/sh\nfor f in ${files.map((file) => `"${file}"`).join(" ")}; do echo ocsp >> "$f"; done\n`,
		{ mode: 0o755 },
	);
const reloadsOfRun = async () => {
	internalCertificate.intervalProcessing = false;
	const start = api.outside.control.reloads;
	await internalCertificate.processExpiringHosts();
	return api.outside.control.reloads - start;
};
const chain = (id) => path.join(live(id), "fullchain.pem");

it("two runs with nothing to renew reload nothing", async () => {
	await renewalWrites([]);
	await fetcherWrites([]);
	assert.equal(await reloadsOfRun(), 0);
	assert.equal(await reloadsOfRun(), 0);
});

it("a certificate an enabled proxy host uses that is renewed reloads once", async () => {
	const id = await letsencrypt();
	await proxyHost(id);
	await renewalWrites([chain(id)]);
	assert.equal(await reloadsOfRun(), 1);
});

it("a renewed certificate no enabled host uses reloads nothing, also when its host is disabled", async () => {
	const unused = await letsencrypt();
	const disabled = await letsencrypt();
	const host = await proxyHost(disabled);
	await api.db("proxy_host").where({ id: host.id }).update({ enabled: 0 });
	await renewalWrites([chain(unused), chain(disabled)]);
	assert.equal(await reloadsOfRun(), 0);
});

it("a certificate only a stream uses reloads once", async () => {
	const id = await letsencrypt();
	await created(
		await admin.post("/nginx/streams", {
			incoming_port: "9190",
			forwarding_host: "10.0.2.1",
			forwarding_port: "22",
			tcp_forwarding: true,
			npmpro_proxy_tls: true,
			certificate_id: id,
		}),
		"stream",
	);
	await renewalWrites([chain(id)]);
	assert.equal(await reloadsOfRun(), 1);
});

it("a certificate only a redirection host or a 404 host uses reloads once", async () => {
	const forRedirection = await letsencrypt();
	await created(
		await admin.post("/nginx/redirection-hosts", {
			domain_names: ["rd.example.com"],
			forward_domain_name: "t.example.org",
			certificate_id: forRedirection,
		}),
		"redirection",
	);
	await renewalWrites([chain(forRedirection)]);
	assert.equal(await reloadsOfRun(), 1);
	const forDead = await letsencrypt();
	await created(
		await admin.post("/nginx/dead-hosts", { domain_names: ["dd.example.com"], certificate_id: forDead }),
		"dead",
	);
	await renewalWrites([chain(forDead)]);
	assert.equal(await reloadsOfRun(), 1);
});

it("a certificate only the default site uses reloads once", async () => {
	const id = await letsencrypt();
	const done = await admin.put("/settings/runtime/certificates", { default_certificate_id: id });
	assert.equal(done.status, 200, done.text);
	await renewalWrites([chain(id)]);
	assert.equal(await reloadsOfRun(), 1);
	await admin.put("/settings/runtime/certificates", { default_certificate_id: 0 });
});

it("an OCSP response file that changed reloads once, one that did not reloads nothing", async () => {
	const id = await letsencrypt();
	const der = path.join(api.root, `data/tls/certbot/live/npm-${id}.der`);
	await renewalWrites([]);
	await fetcherWrites([der]);
	// the OCSP fetch is bound to one run in 10 minutes
	mock.timers.tick(11 * 60 * 1000);
	assert.equal(await reloadsOfRun(), 1);
	await fetcherWrites([]);
	assert.equal(await reloadsOfRun(), 0);
});

it("a reload that failed is tried again at the next run, once", async () => {
	const id = await letsencrypt();
	await proxyHost(id);
	await renewalWrites([chain(id)]);
	api.outside.control.failNext = "nginx is down";
	assert.equal(await reloadsOfRun(), 1);
	await renewalWrites([]);
	assert.equal(await reloadsOfRun(), 1);
	assert.equal(await reloadsOfRun(), 0);
});

it("an OCSP response rewritten with the same bytes reloads nothing", async () => {
	const id = await letsencrypt();
	const der = path.join(api.root, `data/tls/certbot/live/npm-${id}.der`);
	await renewalWrites([]);
	const rewrite = (text) =>
		writeFile(path.join(api.root, "bin/certbot-ocsp-fetcher.sh"), `#!/bin/sh\nprintf '${text}' > "${der}"\n`, {
			mode: 0o755,
		});
	await rewrite("first");
	mock.timers.tick(11 * 60 * 1000);
	assert.equal(await reloadsOfRun(), 1);
	await rewrite("first");
	mock.timers.tick(11 * 60 * 1000);
	assert.equal(await reloadsOfRun(), 0);
	await rewrite("second");
	mock.timers.tick(11 * 60 * 1000);
	assert.equal(await reloadsOfRun(), 1);
});

it("a file that cannot be read reloads at every run until it can", { skip: process.getuid?.() === 0 }, async () => {
	const id = await letsencrypt();
	await proxyHost(id);
	await renewalWrites([]);
	await fetcherWrites([]);
	assert.equal(await reloadsOfRun(), 1);
	assert.equal(await reloadsOfRun(), 0);
	await chmod(chain(id), 0o000);
	try {
		assert.equal(await reloadsOfRun(), 1);
		assert.equal(await reloadsOfRun(), 1);
	} finally {
		await chmod(chain(id), 0o644);
	}
	assert.equal(await reloadsOfRun(), 1);
	assert.equal(await reloadsOfRun(), 0);
});

it("a failed OCSP fetch does not stop the run and the files are still compared", async () => {
	const id = await letsencrypt();
	await proxyHost(id);
	await writeFile(path.join(api.root, "bin/certbot-ocsp-fetcher.sh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
	mock.timers.tick(11 * 60 * 1000);
	await renewalWrites([chain(id)]);
	assert.equal(await reloadsOfRun(), 1);
	mock.timers.tick(11 * 60 * 1000);
	await renewalWrites([]);
	assert.equal(await reloadsOfRun(), 0);
	assert.equal(internalCertificate.intervalProcessing, false);
});

it("the first run of the timer adds no reload to the one of the start", async () => {
	await renewalWrites([]);
	await fetcherWrites([]);
	const realSetInterval = globalThis.setInterval;
	globalThis.setInterval = () => 1;
	const start = api.outside.control.reloads;
	try {
		internalCertificate.initTimer();
	} finally {
		globalThis.setInterval = realSetInterval;
	}
	for (let i = 0; i < 100 && internalCertificate.intervalProcessing; i += 1) {
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.equal(internalCertificate.intervalProcessing, false);
	assert.equal(api.outside.control.reloads - start, 0);
});
