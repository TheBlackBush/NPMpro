import assert from "node:assert/strict";
import { it } from "node:test";
import { cutoffs, errorRate, fillSeries, minutesToHours } from "../lib/traffic/rollup.js";

const SPLIT_ZERO = { local_requests: 0, local_bytes: 0, tailscale_requests: 0, tailscale_bytes: 0 };

it("sums minute rows into hour rows and puts minutes on either side of an hour boundary into different hours", () => {
	{
		const m = 29_401_020; // a unix minute, divisible by 60
		const rows = [
			{ bucket: m, host: "a", status_class: "2xx", requests: 2, bytes: 10 },
			{ bucket: m + 1, host: "a", status_class: "2xx", requests: 3, bytes: 5 },
			{ bucket: m, host: "a", status_class: "5xx", requests: 1, bytes: 1 },
		];
		const hour = Math.floor(m / 60);
		assert.deepEqual(
			minutesToHours(rows).sort((x, y) => x.status_class.localeCompare(y.status_class)),
			[
				{ bucket: hour, host: "a", status_class: "2xx", requests: 5, bytes: 15, ...SPLIT_ZERO },
				{ bucket: hour, host: "a", status_class: "5xx", requests: 1, bytes: 1, ...SPLIT_ZERO },
			],
		);
	}
	{
		const m = 29_401_020;
		const out = minutesToHours([
			{ bucket: m - 1, host: "a", status_class: "2xx", requests: 1, bytes: 1 },
			{ bucket: m, host: "a", status_class: "2xx", requests: 1, bytes: 1 },
		]);
		assert.deepEqual(out.map((r) => r.bucket).sort(), [m / 60 - 1, m / 60]);
	}
});

it("sums the local and Tailscale parts, a missing or text value counts as its number", () => {
	const row = { bucket: 29_401_020, host: "a", status_class: "2xx" };
	const [hour] = minutesToHours([
		{ ...row, requests: 9, bytes: 90, local_requests: 4, local_bytes: 40 },
		{
			...row,
			requests: "5",
			bytes: "50",
			local_requests: "1",
			local_bytes: "10",
			tailscale_requests: "2",
			tailscale_bytes: "20",
		},
	]);
	assert.deepEqual(
		[
			hour.requests,
			hour.bytes,
			hour.local_requests,
			hour.local_bytes,
			hour.tailscale_requests,
			hour.tailscale_bytes,
		],
		[14, 140, 5, 50, 2, 20],
	);
});

it("computes cutoffs for 24 hours of minutes and the retention in hours", () => {
	const now = Date.UTC(2026, 9, 24, 12, 0, 0);
	assert.deepEqual(cutoffs({ now, retentionDays: 30 }), {
		minuteBefore: Math.floor(now / 60000) - 24 * 60,
		hourBefore: Math.floor(now / 3600000) - 30 * 24,
	});
});

it("fills missing buckets with zeros and sums classes", () => {
	const series = fillSeries(
		[
			{ bucket: 11, status_class: "2xx", requests: 2 },
			{ bucket: 11, status_class: "2xx", requests: 1 },
			{ bucket: 12, status_class: "5xx", requests: 4 },
			{ bucket: 99, status_class: "2xx", requests: 9 },
		],
		10,
		3,
	);
	assert.deepEqual(series, [
		{ bucket: 10, by_class: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0 } },
		{ bucket: 11, by_class: { "2xx": 3, "3xx": 0, "4xx": 0, "5xx": 0 } },
		{ bucket: 12, by_class: { "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 4 } },
	]);
});

it("computes the error rate as the 4xx and 5xx share", () => {
	assert.equal(
		errorRate([
			{ status_class: "2xx", requests: 6 },
			{ status_class: "4xx", requests: 1 },
			{ status_class: "5xx", requests: 1 },
		]),
		0.25,
	);
	assert.equal(errorRate([]), 0);
});
