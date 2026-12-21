import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { CERTIFICATE_REQUEST_TIMEOUT_MS, MAX_PROPAGATION_SECONDS } from "../lib/certificate-timeouts.js";

// time for the ACME order and the challenge besides the propagation wait
const MARGIN_SECONDS = 1800;
const TIMEOUT_CALL = /req\.setTimeout\(CERTIFICATE_REQUEST_TIMEOUT_MS\)/gu;
const OLD_TIMEOUT = /setTimeout\(900000\)/u;

it("the certificate routes wait longer than the longest propagation time plus a margin", () => {
	assert.equal(MAX_PROPAGATION_SECONDS, 3600);
	assert.ok(CERTIFICATE_REQUEST_TIMEOUT_MS >= (MAX_PROPAGATION_SECONDS + MARGIN_SECONDS) * 1000);
});

it("the schema maximum is the constant", async () => {
	const schema = JSON.parse(
		await readFile(new URL("../schema/components/certificate-object.json", import.meta.url), "utf8"),
	);
	assert.equal(schema.properties.npmpro_propagation_seconds.maximum, MAX_PROPAGATION_SECONDS);
});

it("the four long certificate routes use the constant", async () => {
	const source = await readFile(new URL("../routes/nginx/certificates.js", import.meta.url), "utf8");
	assert.equal(source.match(TIMEOUT_CALL)?.length, 4);
	assert.doesNotMatch(source, OLD_TIMEOUT);
});
