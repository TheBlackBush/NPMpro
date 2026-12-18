import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

let api;

before(async () => {
	api = await startApi({ env: { ENV_SHA512SUM: "start-sha" } });
});
after(() => api?.stop());

it("a start with the timer on and nothing changed reloads nginx once, the start one", async () => {
	const { prepareApp } = await import("../startup.js");
	const { default: internalCertificate } = await import("../internal/certificate.js");
	const reloads = api.outside.control.reloads;
	await prepareApp({ background: false });
	// background: true would also start the monitoring services; only the timer is started here, with no interval
	const realSetInterval = globalThis.setInterval;
	globalThis.setInterval = () => 1;
	try {
		internalCertificate.initTimer();
	} finally {
		globalThis.setInterval = realSetInterval;
	}
	await new Promise((resolve) => setTimeout(resolve, 100));
	while (internalCertificate.intervalProcessing) await new Promise((resolve) => setTimeout(resolve, 50));
	assert.equal(api.outside.control.reloads - reloads, 1);
});
