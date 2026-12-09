import assert from "node:assert/strict";
import { it } from "node:test";
import { canRetry, listPathOf, RETRY_SECTIONS, retrySummary, retryTypes } from "./HostRetry.js";

it("canRetry is true only for an enabled host whose config failed", () => {
	assert.equal(canRetry({ enabled: true, npmproNginxOnline: false }), true);
	assert.equal(canRetry({ enabled: true, npmproNginxOnline: true }), false);
	assert.equal(canRetry({ enabled: false, npmproNginxOnline: false }), false);
	assert.equal(canRetry({ enabled: true }), false);
});

it("retrySummary picks the message of the counts", () => {
	assert.deepEqual(retrySummary({ fixed: 2, failed: 1 }), {
		id: "host-retry.summary.both",
		values: { fixed: 2, failed: 1 },
	});
	assert.deepEqual(retrySummary({ fixed: 2, failed: 0 }), {
		id: "host-retry.summary.fixed",
		values: { fixed: 2, failed: 0 },
	});
	assert.deepEqual(retrySummary({ fixed: 0, failed: 1 }), {
		id: "host-retry.summary.failed",
		values: { fixed: 0, failed: 1 },
	});
	assert.deepEqual(retrySummary({ fixed: 0, failed: 0 }), {
		id: "host-retry.summary.none",
		values: { fixed: 0, failed: 0 },
	});
});

it("listPathOf opens the list of each section filtered by error", () => {
	assert.equal(listPathOf("proxy_hosts"), "/nginx/proxy?status=error");
	assert.equal(listPathOf("redirection_hosts"), "/nginx/redirection?status=error");
	assert.equal(listPathOf("dead_hosts"), "/nginx/404?status=error");
	assert.equal(listPathOf("streams"), "/nginx/stream?status=error");
	assert.equal(listPathOf("other"), "/");
});

it("RETRY_SECTIONS are the four sections", () => {
	assert.deepEqual(
		RETRY_SECTIONS.map((s) => s.type),
		["proxy_hosts", "redirection_hosts", "dead_hosts", "streams"],
	);
});

it("retryTypes keeps the sections with errors the user may manage", () => {
	const errors = { proxy: 2, redirection: 0, dead: 1, stream: 3 };
	const manage = (section) => section !== "streams";
	assert.deepEqual(retryTypes(errors, manage), ["proxy_hosts", "dead_hosts"]);
	assert.deepEqual(
		retryTypes(undefined, () => true),
		[],
	);
});
