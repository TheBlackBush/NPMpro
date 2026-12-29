import assert from "node:assert/strict";
import { it } from "node:test";
import { createMonitoring } from "../internal/monitoring.js";
import { createHostResolver } from "../lib/traffic/host-resolver.js";

// What the traffic and dashboard answers say about the traffic they leave out (`hidden`), and that the setting reaches
// every read behind them.

const NOW = Date.UTC(2027, 0, 10, 12, 30, 30);
const HOUR = 3600000;
const DAY = 24 * HOUR;
const admin = { canAdmin: () => true };

const make = ({ values = {}, splitAt = null } = {}) => {
	const calls = { traffic: [], summary: [], visitors: [], recent: [], split: 0 };
	const config = { traffic_enabled: true, retention_days: 30, show_ips: false, unique_visitors: false, ...values };
	const api = createMonitoring({
		traffic: {
			status: () => ({}),
			hostResolver: () => Promise.resolve(createHostResolver([])),
			recent: (args) => {
				calls.recent.push(args);
				return [];
			},
		},
		crowdsec: { result: () => ({ configured: false }) },
		geoip: { available: () => ({ country: false, asn: false }), provider: () => "dbip" },
		store: {
			queryTraffic: (args) => {
				calls.traffic.push(args);
				return Promise.resolve({
					totals: { requests: 5, bytes: 5, error_rate: 0 },
					hidden_requests: args.hide.length * 7,
					series: [],
					hosts: [{ host: "a.example.com", requests: 5, bytes: 5 }],
					top_countries: [],
					top_asns: [],
					top_ips: [],
					countries: {},
				});
			},
			summary: (args) => {
				calls.summary.push(args);
				return Promise.resolve({ requests_today: 5, hidden_requests_today: args.hide.length * 3 });
			},
			countVisitors: (args) => {
				calls.visitors.push(args);
				return Promise.resolve({ visitors: 1, capped: false });
			},
		},
		getConfig: () => Promise.resolve({ values: config }),
		getSplitAt: () => {
			calls.split += 1;
			return Promise.resolve(splitAt);
		},
		now: () => NOW,
		log: { error: () => {} },
	});
	return { api, calls, config };
};
const LOCAL = { hide_local: true };
const BOTH = { hide_local: true, hide_tailscale: true };

it("with nothing hidden the answers say so, and the time of the split is not even read", async () => {
	const { api, calls } = make({ values: { hide_tailscale: true }, splitAt: NOW });
	const nothing = { classes: [], requests: 0, split_since: null };
	assert.deepEqual((await api.getTraffic(admin, { range: "24h" })).hidden, nothing);
	assert.deepEqual((await api.getSummary(admin)).hidden, nothing);
	assert.equal(calls.split, 0);
});

it("the classes reach the counts, the visitors, the recent requests and the summary", async () => {
	const { api, calls } = make({ values: { ...BOTH, unique_visitors: true } });
	const hide = ["local", "tailscale"];
	const traffic = await api.getTraffic(admin, { range: "24h" });
	assert.deepEqual(traffic.hidden, { classes: hide, requests: 14, split_since: null });
	assert.equal("hidden_requests" in traffic, false);
	assert.deepEqual((await api.getSummary(admin)).hidden, { classes: hide, requests: 6, split_since: null });
	assert.deepEqual(calls.traffic[0].hide, hide);
	assert.deepEqual(calls.summary[0].hide, hide);
	assert.deepEqual(calls.recent[0].hide, hide);
	// the total, one host and the dashboard
	assert.equal(calls.visitors.length, 3);
	assert.ok(calls.visitors.every((args) => args.hide.length === 2));
});

it("a changed setting is not answered from the cache", async () => {
	const { api, calls, config } = make();
	await api.getTraffic(admin, { range: "24h" });
	await api.getSummary(admin);
	config.hide_local = true;
	assert.equal((await api.getTraffic(admin, { range: "24h" })).hidden.requests, 7);
	assert.equal((await api.getSummary(admin)).hidden.requests, 3);
	assert.deepEqual([calls.traffic.length, calls.summary.length], [2, 2]);
});

it("names the time of the split while the range starts before it", async () => {
	const since = async (range, splitAt, values = LOCAL) => {
		const { api } = make({ values, splitAt });
		return (await api.getTraffic(admin, { range })).hidden.split_since;
	};
	const iso = (time) => new Date(time).toISOString();
	const twoHours = NOW - 2 * HOUR;
	assert.equal(await since("1h", twoHours), null);
	assert.equal(await since("24h", twoHours), iso(twoHours));
	assert.equal(await since("30d", twoHours), iso(twoHours));
	const twoDays = NOW - 2 * DAY;
	assert.equal(await since("24h", twoDays), null);
	assert.equal(await since("7d", twoDays), iso(twoDays));
	assert.equal(await since("30d", null), null);
});

it("unique visitors count whole UTC days, so the day of the split still counts as older", async () => {
	const since = async (range, splitAt) => {
		const { api } = make({ values: { ...LOCAL, unique_visitors: true }, splitAt });
		return (await api.getTraffic(admin, { range })).hidden.split_since;
	};
	const morning = Date.UTC(2027, 0, 10, 8);
	assert.equal(await since("1h", morning), new Date(morning).toISOString());
	assert.equal(await since("1h", Date.UTC(2027, 0, 10, 0)), null);
	assert.equal(await since("24h", Date.UTC(2027, 0, 9, 0)), null);
	assert.notEqual(await since("24h", Date.UTC(2027, 0, 9, 1)), null);
});

it("counts past the retention are gone, so their time is not named any more", async () => {
	const { api } = make({ values: { ...LOCAL, retention_days: 7 }, splitAt: NOW - 8 * DAY });
	assert.equal((await api.getTraffic(admin, { range: "30d" })).hidden.split_since, null);
	const kept = make({ values: LOCAL, splitAt: NOW - 8 * DAY });
	assert.notEqual((await kept.api.getTraffic(admin, { range: "30d" })).hidden.split_since, null);
});

it("visitor counts are deleted by whole UTC days, so the time is named until that day is gone", async () => {
	const since = async (splitAt, unique_visitors = true) => {
		const { api } = make({ values: { ...LOCAL, retention_days: 7, unique_visitors }, splitAt });
		return (await api.getTraffic(admin, { range: "30d" })).hidden.split_since;
	};
	const morning = Date.UTC(2027, 0, 3, 8);
	assert.equal(await since(morning), new Date(morning).toISOString());
	assert.equal(await since(Date.UTC(2027, 0, 3, 0)), null);
	assert.equal(await since(morning, false), null);
});

it("the dashboard names it while its 24 hour graph starts before the split", async () => {
	const since = async (splitAt) => (await make({ values: LOCAL, splitAt }).api.getSummary(admin)).hidden.split_since;
	assert.notEqual(await since(NOW - 20 * HOUR), null);
	assert.equal(await since(NOW - 25 * HOUR), null);
});
