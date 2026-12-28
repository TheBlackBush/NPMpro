import assert from "node:assert/strict";
import { it } from "node:test";
import knexFactory from "knex";
import { isLocalNetworkAddress, LOCAL_NETWORK } from "../lib/blocked-address.js";
import { ACCESS_FIELDS, tokenizeClassic } from "../lib/log-format.js";
import { createTrafficReader } from "../lib/traffic/reader.js";
import { createStore } from "../lib/traffic/store.js";
import { up } from "../migrations/20261024120000_monitoring.js";
import { up as upVisitors } from "../migrations/20261024200000_monitoring_visitors.js";
import { up as upSplit } from "../migrations/20261229120000_traffic_local_split.js";

it("the local network marker is ~L", () => {
	assert.equal(LOCAL_NETWORK, "~L");
});

it("isLocalNetworkAddress knows private, loopback, link-local and CGNAT addresses", () => {
	for (const ip of [
		"10.1.2.3",
		"172.16.0.1",
		"172.31.255.255",
		"192.168.1.5",
		"fc00::1",
		"fd12::1",
		"127.0.0.1",
		"::1",
		"169.254.1.1",
		"fe80::1",
		"100.64.0.1",
		"100.127.255.255",
		"::ffff:192.168.1.5",
		"::ffff:10.0.0.1",
	]) {
		assert.equal(isLocalNetworkAddress(ip), true, ip);
	}
	for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "2001:db8::1", "", "x"]) {
		assert.equal(isLocalNetworkAddress(ip), false, ip);
	}
});

const line = (ip) =>
	JSON.stringify(
		Object.fromEntries(
			Object.entries(
				tokenizeClassic(
					`[24/Oct/2026:10:15:30 +0200] a.example.com ${ip} 0.012 "GET /a HTTP/2.0" 200 512 "-" "curl/8" "-" "text/html" - - - - 443 "a.example.com" proxy-1 0123456789abcdef0123456789abcdef 7 "200" "0.001"`,
					ACCESS_FIELDS,
				),
			).map(([key, value]) => [key, value === "-" ? "" : value]),
		),
	);

const setup = (available, lines) => {
	const added = [];
	const recent = [];
	const looked = [];
	const reader = createTrafficReader({
		createReader: () => ({ read: () => Promise.resolve({ lines, state: { offset: 1 } }) }),
		counter: { add: (entry, geo) => added.push({ entry, geo }) },
		recent: { add: (entry) => recent.push(entry) },
		geo: {
			available: () => available,
			lookup: (ip) => {
				looked.push(ip);
				return { country: "DE", asn: 1, asnName: "N" };
			},
		},
		hostList: { map: (host) => host, loadedSince: () => Promise.resolve() },
		settings: { enabled: true, showIps: false },
		position: { lastState: null },
		adminPort: "81",
		bindAddresses: [],
		now: () => 1000,
		logOnce: () => {},
	});
	return { reader, added, recent, looked };
};

it("a LAN client is counted as ~L without a lookup when a country database exists", async () => {
	const { reader, added, recent, looked } = setup({ country: true, asn: true }, [
		line("192.168.1.5"),
		line("8.8.8.8"),
	]);
	await reader.read();
	assert.deepEqual(added[0].geo, { country: "~L" });
	assert.equal(added[1].geo.country, "DE");
	assert.deepEqual(looked, ["8.8.8.8"]);
	assert.equal(recent[0].country, "~L");
	assert.equal(recent[1].country, "DE");
});

it("a Tailscale client is counted as ~T without a lookup, with its class", async () => {
	const { reader, added, recent, looked } = setup({ country: true, asn: true }, [
		line("100.64.1.5"),
		line("fd7a:115c:a1e0::5"),
		line("192.168.1.5"),
		line("8.8.8.8"),
	]);
	await reader.read();
	assert.deepEqual(
		added.map((item) => item.geo.country),
		["~T", "~T", "~L", "DE"],
	);
	assert.deepEqual(
		added.map((item) => item.entry.netClass),
		["tailscale", "tailscale", "local", null],
	);
	assert.deepEqual(
		recent.map((item) => [item.country, item.netClass]),
		[
			["~T", "tailscale"],
			["~T", "tailscale"],
			["~L", "local"],
			["DE", null],
		],
	);
	assert.deepEqual(looked, ["8.8.8.8"]);
});

it("the class does not need a country database", async () => {
	const { reader, added } = setup({ country: false, asn: false }, [line("192.168.1.5"), line("100.64.1.5")]);
	await reader.read();
	assert.deepEqual(
		added.map((item) => item.entry.netClass),
		["local", "tailscale"],
	);
});

it("without a country database a LAN client is not counted as ~L", async () => {
	const { reader, added, recent } = setup({ country: false, asn: true }, [line("192.168.1.5")]);
	await reader.read();
	assert.notEqual(added[0].geo?.country, "~L");
	assert.notEqual(recent[0].country, "~L");
});

it("the summary leaves ~L and ~T out of the top countries like --", async () => {
	const knex = knexFactory({
		client: "better-sqlite3",
		connection: { filename: ":memory:" },
		useNullAsDefault: true,
	});
	await up(knex);
	await upVisitors(knex);
	await upSplit(knex);
	const store = createStore(knex);
	const now = Date.UTC(2026, 9, 24, 12, 30, 0);
	const bucket = Math.floor(now / 3600000);
	await store.flush({
		minutes: [{ bucket: Math.floor(now / 60000), host: "a", status_class: "2xx", requests: 10, bytes: 1 }],
		countries: [
			{ bucket, host: "a", country: "~L", requests: 6 },
			{ bucket, host: "a", country: "~T", requests: 5 },
			{ bucket, host: "a", country: "--", requests: 2 },
			{ bucket, host: "a", country: "FR", requests: 2 },
		],
	});
	const s = await store.summary({ now });
	assert.equal(s.top_country_today, "FR");
	assert.deepEqual(s.top_countries_today, [{ country: "FR", requests: 2 }]);
	await knex.destroy();
});
