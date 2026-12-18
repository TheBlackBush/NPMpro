import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { it } from "node:test";

// The renewal timer on each database engine, through the real API: it reloads nginx only when a file nginx reads
// changed, so the query of the certificates in use must run on Postgres and MySQL too (servers-*.test.js).
const renewalReloadTests = (ctx) => {
	it("a renewal run reloads nothing when nothing changed and once when a chain in use is renewed", async () => {
		const { api } = ctx;
		const internalCertificate = (await import("../../internal/certificate.js")).default;
		const [inserted] = await api.db("certificate").insert(
			{
				owner_user_id: 1,
				created_on: "2026-01-01 00:00:00",
				modified_on: "2026-01-01 00:00:00",
				provider: "letsencrypt",
				nice_name: "renewal reload",
				domain_names: JSON.stringify(["renewal-reload.example.com"]),
				expires_on: "2099-01-01 00:00:00",
				meta: "{}",
			},
			["id"],
		);
		const id = typeof inserted === "object" ? inserted.id : inserted;
		const live = path.join(api.root, `data/tls/certbot/live/npm-${id}`);
		await mkdir(live, { recursive: true });
		await writeFile(path.join(live, "fullchain.pem"), "cert");
		await writeFile(path.join(live, "privkey.pem"), "key");
		const host = await ctx.admin.post("/nginx/proxy-hosts", {
			domain_names: ["renewal-reload.example.com"],
			forward_scheme: "http",
			forward_host: "10.0.1.1",
			forward_port: 8000,
			certificate_id: id,
		});
		assert.equal(host.status, 201, host.text);

		const reloadsOfRun = async () => {
			internalCertificate.intervalProcessing = false;
			const start = api.outside.control.reloads;
			await internalCertificate.processExpiringHosts();
			return api.outside.control.reloads - start;
		};
		const hook = path.join(api.root, "fake/certbot.hook");
		try {
			assert.equal(await reloadsOfRun(), 0);
			assert.equal(await reloadsOfRun(), 0);
			await api.outside.hookCommand(
				"certbot",
				`#!/bin/sh\ncase " $* " in *" renew "*) echo more >> "${live}/fullchain.pem";; esac\n`,
			);
			assert.equal(await reloadsOfRun(), 1);
		} finally {
			await rm(hook, { force: true });
		}
	});
};

export { renewalReloadTests };
