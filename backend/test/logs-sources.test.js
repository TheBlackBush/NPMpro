import assert from "node:assert/strict";
import { it } from "node:test";
import { LOG_FILES, SOURCES, sourceStates } from "../lib/logs/sources.js";

const state = (options, id) => sourceStates(options).find((s) => s.id === id);

it("lists the four nginx sources and their files, and the backend source that has no file", () => {
	assert.deepEqual(SOURCES, ["access", "error", "stream", "tls", "backend"]);
	assert.deepEqual(Object.keys(LOG_FILES), ["access", "error", "stream", "tls"]);
	assert.ok(LOG_FILES.access.endsWith("/data/nginx/logs/access.log"));
	assert.ok(LOG_FILES.tls.endsWith("/data/nginx/logs/tls.log"));
});

it("log files and the TLS log on: everything is available", () => {
	const states = sourceStates({ writeLogFiles: true, tlsHandshakeLog: true, trafficEnabled: false });
	assert.deepEqual(
		states.map((s) => [s.id, s.available]),
		[
			["access", true],
			["error", true],
			["stream", true],
			["tls", true],
		],
	);
	assert.ok(states.every((s) => s.reason === undefined));
});

it("traffic statistics alone make only the access log available", () => {
	const options = { writeLogFiles: false, tlsHandshakeLog: false, trafficEnabled: true };
	assert.deepEqual(state(options, "access"), { id: "access", available: true });
	assert.deepEqual(state(options, "error"), { id: "error", available: false, reason: "files-off" });
	assert.deepEqual(state(options, "stream"), { id: "stream", available: false, reason: "files-off" });
	assert.deepEqual(state(options, "tls"), { id: "tls", available: false, reason: "files-off" });
});

it("neither switch: access-off for the access log", () => {
	const options = { writeLogFiles: false, tlsHandshakeLog: false, trafficEnabled: false };
	assert.deepEqual(state(options, "access"), { id: "access", available: false, reason: "access-off" });
	assert.equal(state(options, "error").reason, "files-off");
});

it("tls needs both switches", () => {
	assert.deepEqual(state({ writeLogFiles: true, tlsHandshakeLog: false, trafficEnabled: false }, "tls"), {
		id: "tls",
		available: false,
		reason: "tls-off",
	});
	assert.deepEqual(state({ writeLogFiles: false, tlsHandshakeLog: true, trafficEnabled: true }, "tls"), {
		id: "tls",
		available: false,
		reason: "files-off",
	});
	assert.equal(
		state({ writeLogFiles: true, tlsHandshakeLog: false, trafficEnabled: false }, "access").available,
		true,
	);
});
