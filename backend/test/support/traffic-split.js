import assert from "node:assert/strict";
import { it } from "node:test";
import { createStore } from "../../lib/traffic/store.js";
import { up } from "../../migrations/20261229120000_traffic_local_split.js";

// The local and Tailscale part of the traffic counts on each database engine: the migration, and what the reads leave
// out. ctx.knex: a database with the monitoring tables before the split and an empty `setting` table (settingTable).

const NOW = Date.UTC(2027, 0, 10, 12, 30, 0);
const MIN = Math.floor(NOW / 60000);
const HOUR = Math.floor(NOW / 3600000);
const DAY = Math.floor(NOW / 86400000);
const RANGES = ["1h", "24h", "7d", "30d"];
const LOCAL = ["local"];
const BOTH = ["local", "tailscale"];
const STATE = "traffic-state";

const settingTable = (knex) =>
	knex.schema.createTable("setting", (table) => {
		table.string("id").notNull().primary();
		table.string("name", 100).notNull();
		table.string("description", 255).notNull();
		table.string("value", 255).notNull();
		table.json("meta").notNull();
	});

const stateMeta = async (knex) => {
	const row = await knex("setting").where({ id: STATE }).first();
	return typeof row?.meta === "string" ? JSON.parse(row.meta) : row?.meta;
};

// [requests, the local part, the Tailscale part], 10 bytes each
const m = (bucket, host, status_class, [requests, local = 0, tailscale = 0]) => ({
	bucket,
	host,
	status_class,
	requests,
	bytes: requests * 10,
	...(local ? { local_requests: local, local_bytes: local * 10 } : {}),
	...(tailscale ? { tailscale_requests: tailscale, tailscale_bytes: tailscale * 10 } : {}),
});

const FLUSH = {
	minutes: [
		m(MIN - 5, "a.example.com", "2xx", [10, 4, 3]),
		m(MIN - 5, "a.example.com", "5xx", [4, 4]),
		m(MIN - 5, "home.example.com", "2xx", [6, 6]),
		m(MIN - 26 * 60, "a.example.com", "2xx", [8, 2, 1]),
	],
	countries: [
		{ bucket: HOUR, host: "a.example.com", country: "DE", requests: 3 },
		{ bucket: HOUR, host: "a.example.com", country: "~L", requests: 8 },
		{ bucket: HOUR, host: "a.example.com", country: "~T", requests: 3 },
		{ bucket: HOUR, host: "home.example.com", country: "~L", requests: 6 },
	],
	ips: [
		...Array.from({ length: 11 }, (_, i) => ({
			bucket: HOUR,
			host: "a.example.com",
			ip: `192.168.1.${i + 1}`,
			requests: 100 + i,
		})),
		{ bucket: HOUR, host: "a.example.com", ip: "100.64.1.5", requests: 50 },
		{ bucket: HOUR, host: "a.example.com", ip: "8.8.8.8", requests: 3 },
		{ bucket: HOUR, host: "a.example.com", ip: "other", requests: 2 },
		{ bucket: HOUR, host: "a.example.com", ip: "~L", requests: 40 },
		{ bucket: HOUR, host: "a.example.com", ip: "~T", requests: 30 },
	],
	visitors: [
		{ day: DAY, host: "a.example.com", hash: "11" },
		{ day: DAY, host: "a.example.com", hash: "22", net_class: 1 },
		{ day: DAY, host: "home.example.com", hash: "22", net_class: 1 },
		{ day: DAY, host: "a.example.com", hash: "33", net_class: 2 },
	],
};

const trafficSplitTests = (ctx) => {
	it("the migration adds the columns, notes no time on empty tables, and can run again after a partial run", async () => {
		await up(ctx.knex);
		assert.equal(await stateMeta(ctx.knex), undefined);
		await ctx.knex.schema.alterTable("traffic_hour", (table) => table.dropColumn("tailscale_bytes"));
		await up(ctx.knex);
		for (const table of ["traffic_minute", "traffic_hour"]) {
			for (const column of ["local_requests", "local_bytes", "tailscale_requests", "tailscale_bytes"]) {
				assert.equal(await ctx.knex.schema.hasColumn(table, column), true, `${table}.${column}`);
			}
		}
		assert.equal(await ctx.knex.schema.hasColumn("traffic_visitor", "net_class"), true);
	});

	it("with older counts the migration notes the time once and keeps the rest of the state row", async () => {
		const store = createStore(ctx.knex);
		await ctx.knex("traffic_hour").insert({
			bucket: HOUR - 50,
			host: "a.example.com",
			status_class: "2xx",
			requests: 5,
			bytes: 50,
		});
		const before = Date.now();
		await up(ctx.knex);
		const created = await stateMeta(ctx.knex);
		assert.ok(created.split_at >= before && created.split_at <= Date.now());
		await ctx
			.knex("setting")
			.where({ id: STATE })
			.update({ meta: JSON.stringify({ inode: 3, offset: 9, visitor_key: "k" }) });
		await up(ctx.knex);
		const { split_at: at, ...rest } = await stateMeta(ctx.knex);
		assert.deepEqual(rest, { inode: 3, offset: 9, visitor_key: "k" });
		await up(ctx.knex);
		assert.equal((await stateMeta(ctx.knex)).split_at, at);
		// an older row counts as not local
		const [row] = await ctx.knex("traffic_hour");
		assert.deepEqual([row.local_requests, row.tailscale_bytes].map(Number), [0, 0]);
		await store.deleteAll();
	});

	it("stores the parts next to the totals, for each host and for all, also after the roll-up", async () => {
		const store = createStore(ctx.knex);
		await store.deleteAll();
		await store.flush(FLUSH);
		await store.flush({ minutes: [m(MIN - 26 * 60, "a.example.com", "2xx", [1, 1])] });
		await store.rollUpAndPrune({ now: NOW, retentionDays: 30 });
		const parts = async (table, host) => {
			const row = await ctx.knex(table).where({ host, status_class: "2xx" }).first();
			return [row.requests, row.local_requests, row.local_bytes, row.tailscale_requests, row.tailscale_bytes].map(
				Number,
			);
		};
		assert.deepEqual(await parts("traffic_hour", "a.example.com"), [9, 3, 30, 1, 10]);
		assert.deepEqual(await parts("traffic_hour", "*"), [9, 3, 30, 1, 10]);
		assert.deepEqual(await parts("traffic_minute", "a.example.com"), [10, 4, 40, 3, 30]);
		assert.deepEqual(await parts("traffic_minute", "*"), [16, 10, 100, 3, 30]);
		const classes = await ctx.knex("traffic_visitor").where({ host: "a.example.com" }).orderBy("hash");
		assert.deepEqual(
			classes.map((row) => [row.hash, Number(row.net_class)]),
			[
				["11", 0],
				["22", 1],
				["33", 2],
			],
		);
	});

	it("leaves the hidden classes out of totals, error rate, chart and hosts, before and after the roll-up", async () => {
		const store = createStore(ctx.knex);
		await store.deleteAll();
		await store.flush(FLUSH);
		await store.flush({ minutes: [m(MIN - 5, "a.example.com", "2xx", [1, 1])] });
		const read = (range, hide, host = "") => store.queryTraffic({ range, host, hide, now: NOW });
		const check = async () => {
			for (const [hide, day, month, hidden] of [
				[[], 21, 29, [0, 0]],
				[LOCAL, 6, 12, [15, 17]],
				[BOTH, 3, 8, [18, 21]],
			]) {
				const short = await read("24h", hide);
				const long = await read("30d", hide);
				assert.deepEqual([short.totals.requests, long.totals.requests], [day, month]);
				assert.deepEqual([short.hidden_requests, long.hidden_requests], hidden);
				assert.equal(long.totals.bytes, month * 10);
				const chart = long.series.flatMap((point) => Object.values(point.by_class)).reduce((a, b) => a + b, 0);
				assert.equal(chart, month);
				assert.equal(
					long.hosts.reduce((sum, row) => sum + row.requests, 0),
					month,
				);
				// every 5xx answer went to a local client
				assert.equal(short.totals.error_rate, hide.length === 0 ? 4 / 21 : 0);
				// a host only the local network used is not in the list
				assert.equal(
					long.hosts.some((row) => row.host === "home.example.com"),
					hide.length === 0,
				);
			}
			for (const range of RANGES) {
				const all = await read(range, BOTH);
				assert.deepEqual(all, await read(range, BOTH, ["a.example.com", "home.example.com"]), range);
			}
		};
		await check();
		await store.rollUpAndPrune({ now: NOW, retentionDays: 30 });
		await check();
		const today = await store.summary({ now: NOW, hide: BOTH });
		assert.deepEqual([today.requests_today, today.hidden_requests_today, today.server_errors_today], [3, 18, 0]);
		assert.equal((await store.summary({ now: NOW })).requests_today, 21);
	});

	it("leaves hidden countries and addresses out before the list is cut", async () => {
		const store = createStore(ctx.knex);
		await store.deleteAll();
		await store.flush(FLUSH);
		const read = (hide) => store.queryTraffic({ range: "24h", showIps: true, hide, now: NOW });
		const all = await read([]);
		assert.deepEqual(all.countries, { DE: 3, "~L": 14, "~T": 3 });
		assert.equal(all.top_ips.length, 10);
		assert.equal(
			all.top_ips.some((row) => row.ip === "8.8.8.8"),
			false,
		);
		const local = await read(LOCAL);
		assert.deepEqual(local.countries, { DE: 3, "~T": 3 });
		assert.deepEqual(local.top_ips, [
			{ ip: "100.64.1.5", requests: 50 },
			{ ip: "other", requests: 32 },
			{ ip: "8.8.8.8", requests: 3 },
		]);
		const both = await read(BOTH);
		assert.deepEqual(both.countries, { DE: 3 });
		assert.deepEqual(both.top_ips, [
			{ ip: "8.8.8.8", requests: 3 },
			{ ip: "other", requests: 2 },
		]);
	});

	it("counts visitors without the hidden classes; a full day stays marked", async () => {
		const store = createStore(ctx.knex);
		await store.deleteAll();
		await store.flush(FLUSH);
		const count = (hide, hosts = null) => store.countVisitors({ startDay: DAY, hosts, hide });
		assert.deepEqual(await count([]), { visitors: 3, capped: false });
		assert.deepEqual(await count(LOCAL), { visitors: 2, capped: false });
		assert.deepEqual(await count(BOTH), { visitors: 1, capped: false });
		assert.deepEqual(await count(BOTH, ["home.example.com"]), { visitors: 0, capped: false });
		await store.flush({ visitors: [{ day: DAY, host: "a.example.com", hash: "" }] });
		assert.deepEqual(await count(BOTH), { visitors: 1, capped: true });
	});
};

export { settingTable, trafficSplitTests };
