import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

// The start-up line of saved settings an environment variable hides: variable names and group.key only, sorted by
// variable name, absent when nothing is hidden, never a value.

const ZONES = existsSync("/usr/share/zoneinfo/Europe/Berlin") && existsSync("/usr/share/zoneinfo/America/New_York");
const MAIL_SECRET = "env-mail-password-7731";
const SAVED_HOST = "smtp.saved.example";
let api;
let shadowed;
let invalidate;
let backendRing;

const capture = () => {
	const lines = [];
	return { lines, info: (line) => lines.push(["info", line]), warn: (line) => lines.push(["warn", line]) };
};
const save = async (id, meta) => {
	await api.db("setting").where({ id }).delete();
	await api.db("setting").insert({ id, name: id, description: id, value: id, meta: JSON.stringify(meta) });
};

before(async () => {
	api = await startApi({
		env: { SMTP_PASSWORD: MAIL_SECRET, SMTP_HOST: "smtp.env.example", ...(ZONES ? { TZ: "Europe/Berlin" } : {}) },
	});
	shadowed = await import("../internal/shadowed-all.js");
	({ invalidate } = await import("../lib/runtime-config.js"));
	({ backendRing } = await import("../lib/logs/backend-ring.js"));
});
after(() => api?.stop());

it("is silent when nothing is hidden", async () => {
	invalidate();
	const log = capture();
	await shadowed.logShadowed(log);
	assert.deepEqual(log.lines, []);
	assert.equal(shadowed.shadowedLine([]), null);
});

it("names variables and group.key, sorted by variable name, with no value", async () => {
	await save("email", { password: "sealed-fake", host: SAVED_HOST });
	if (ZONES) await save("advanced", { time_zone: "America/New_York" });
	invalidate();
	const log = capture();
	await shadowed.logShadowed(log);
	assert.equal(log.lines.length, 1);
	const [[level, line]] = log.lines;
	assert.equal(level, "info");
	const expected = [
		"SMTP_HOST (email.host)",
		"SMTP_PASSWORD (email.password)",
		...(ZONES ? ["TZ (advanced.time_zone)"] : []),
	];
	assert.equal(
		line,
		`Saved settings hidden by environment variables (they apply again when the variable is removed): ${expected.join(", ")}`,
	);
	for (const value of [MAIL_SECRET, SAVED_HOST, "sealed-fake", "smtp.env.example"]) assert.ok(!line.includes(value));
});

it("a pass without background writes no line", async () => {
	const { prepareApp } = await import("../startup.js");
	await prepareApp({ background: false });
	const lines = backendRing
		.ring()
		.last(500)
		.map((entry) => entry.raw);
	assert.ok(!lines.some((raw) => raw.includes("Saved settings hidden by environment variables")));
});

it("prepareApp writes the line at start, once per process even when the start is retried", async () => {
	await save("email", { password: "sealed-fake", host: SAVED_HOST });
	invalidate();
	const { prepareApp } = await import("../startup.js");
	const written = () =>
		backendRing
			.ring()
			.last(2000)
			.filter((entry) => entry.raw.includes("Saved settings hidden by environment variables"));
	await prepareApp({ background: false, logDrift: true });
	assert.equal(written().length, 1);
	assert.ok(written()[0].raw.includes("SMTP_HOST (email.host)"));
	for (const value of [MAIL_SECRET, SAVED_HOST, "sealed-fake"]) assert.ok(!written()[0].raw.includes(value));
	// index.js retries prepareApp every second after a later failure: the line is not repeated
	await prepareApp({ background: false, logDrift: true });
	assert.equal(written().length, 1);
});
