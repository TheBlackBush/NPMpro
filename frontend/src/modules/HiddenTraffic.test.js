import assert from "node:assert/strict";
import { it } from "node:test";
import { hiddenNote, hiddenShortId, hideLinesId } from "./HiddenTraffic.js";

const OFF = { classes: [], requests: 0, splitSince: null };
const LOCAL = { classes: ["local"], requests: 12, splitSince: null };
const BOTH = { classes: ["local", "tailscale"], requests: 12, splitSince: "2026-12-29T10:00:00.000Z" };

it("says nothing while nothing is hidden or the answer has no such part", () => {
	for (const hidden of [OFF, null, undefined, {}]) {
		assert.equal(hiddenNote(hidden, 5), null);
		assert.equal(hiddenShortId(hidden), null);
		assert.equal(hideLinesId(hidden, "access"), null);
	}
});

it("names what is hidden and how many requests", () => {
	assert.deepEqual(hiddenNote(LOCAL, 5), {
		id: "monitoring.hidden.local",
		count: 12,
		since: null,
		all: false,
	});
	assert.deepEqual(hiddenNote(BOTH, 5), {
		id: "monitoring.hidden.local-tailscale",
		count: 12,
		since: BOTH.splitSince,
		all: false,
	});
});

it("says that everything is hidden only when requests are hidden and none is left", () => {
	assert.equal(hiddenNote(LOCAL, 0).all, true);
	assert.equal(hiddenNote({ ...LOCAL, requests: 0 }, 0).all, false);
});

it("has a short form for the dashboard", () => {
	assert.equal(hiddenShortId(LOCAL), "dashboard.monitoring.hidden.local");
	assert.equal(hiddenShortId(BOTH), "dashboard.monitoring.hidden.local-tailscale");
});

it("offers the filter for every nginx log of the Live log, never the backend log", () => {
	for (const source of ["access", "stream", "error", "tls"]) {
		assert.equal(hideLinesId(LOCAL, source), "monitoring.live.hide-local");
		assert.equal(hideLinesId(BOTH, source), "monitoring.live.hide-local-tailscale");
	}
	assert.equal(hideLinesId(BOTH, "backend"), null);
});
