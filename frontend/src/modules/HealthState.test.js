import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	classifyError,
	HEALTHY_REFETCH_MS,
	healthRefetchInterval,
	healthStateAt,
	nextShownState,
	nextStartingSince,
	RECOVERY_REFETCH_MS,
	rawHealthState,
	STARTING_LIMIT_MS,
} from "./HealthState.js";

describe("classifyError", () => {
	it("no answer is starting", () => {
		assert.equal(classifyError(new TypeError("Failed to fetch")), "starting");
		assert.equal(classifyError(null), "starting");
	});
	it("502, 503 and 504 are starting", () => {
		for (const status of [502, 503, 504]) assert.equal(classifyError({ status }), "starting");
	});
	it("other statuses are unhealthy", () => {
		for (const status of [400, 404, 500]) assert.equal(classifyError({ status }), "unhealthy");
	});
});

describe("rawHealthState", () => {
	it("is loading before the first answer", () => {
		assert.equal(rawHealthState({}), "loading");
	});
	it("is ok for status OK", () => {
		assert.equal(rawHealthState({ data: { status: "OK" } }), "ok");
	});
	it("is unhealthy for another status or a null body", () => {
		assert.equal(rawHealthState({ data: { status: "FAIL" } }), "unhealthy");
		assert.equal(rawHealthState({ data: null }), "unhealthy");
	});
	it("reads a failure that is still being retried", () => {
		assert.equal(rawHealthState({ failureReason: { status: 502 } }), "starting");
		assert.equal(rawHealthState({ failureReason: { status: 500 } }), "unhealthy");
	});
	it("keeps an earlier answer while a failed check is retried", () => {
		assert.equal(rawHealthState({ data: { status: "OK" }, failureReason: { status: 502 } }), "ok");
		assert.equal(rawHealthState({ data: { status: "OK" }, failureReason: {} }), "ok");
	});
	it("reads the final error", () => {
		assert.equal(rawHealthState({ error: { status: 503 } }), "starting");
		assert.equal(rawHealthState({ error: { status: 500 }, data: { status: "OK" } }), "unhealthy");
	});
});

describe("starting time", () => {
	it("keeps the first failure while starting and resets otherwise", () => {
		assert.equal(nextStartingSince(null, "starting", 100), 100);
		assert.equal(nextStartingSince(100, "starting", 500), 100);
		assert.equal(nextStartingSince(100, "ok", 500), null);
		assert.equal(nextStartingSince(100, "unhealthy", 500), null);
	});
	it("turns unhealthy after the limit", () => {
		assert.equal(healthStateAt("starting", 0, STARTING_LIMIT_MS), "starting");
		assert.equal(healthStateAt("starting", 0, STARTING_LIMIT_MS + 1), "unhealthy");
		assert.equal(healthStateAt("starting", null, STARTING_LIMIT_MS + 1), "starting");
		assert.equal(healthStateAt("ok", 0, STARTING_LIMIT_MS + 1), "ok");
	});
});

describe("healthRefetchInterval", () => {
	it("is fast until the health is OK", () => {
		assert.equal(healthRefetchInterval({ status: "error" }), RECOVERY_REFETCH_MS);
		assert.equal(healthRefetchInterval({ status: "pending" }), RECOVERY_REFETCH_MS);
		assert.equal(healthRefetchInterval({ status: "success", data: { status: "FAIL" } }), RECOVERY_REFETCH_MS);
		assert.equal(healthRefetchInterval({ status: "success", data: { status: "OK" } }), HEALTHY_REFETCH_MS);
	});
});

describe("nextShownState", () => {
	it("keeps the starting or unhealthy page while a later check is running", () => {
		// a refetch before any answer resets the query to pending: that is no new first load
		assert.equal(nextShownState("starting", "loading"), "starting");
		assert.equal(nextShownState("unhealthy", "loading"), "unhealthy");
	});
	it("shows loading only on the first load", () => {
		assert.equal(nextShownState(null, "loading"), "loading");
		assert.equal(nextShownState("loading", "loading"), "loading");
	});
	it("follows every answer", () => {
		assert.equal(nextShownState("starting", "ok"), "ok");
		assert.equal(nextShownState("loading", "starting"), "starting");
		assert.equal(nextShownState("ok", "unhealthy"), "unhealthy");
	});
});
