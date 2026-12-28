import db from "../../db.js";
import { NETWORK_CLASSES, networkClass } from "../network-class.js";
import { ALL_HOSTS, cutoffs, errorRate, fillSeries, minutesToHours, SPLIT_COLUMNS } from "./rollup.js";

const MINUTE = 60000;
const HOUR = 3600000;
const DAY = 24 * HOUR;

// unit "minute" reads traffic_minute, unit "hour" reads traffic_hour plus the minute rows not rolled up yet
const RANGES = {
	"1h": { unit: "minute", count: 60 },
	"24h": { unit: "minute", count: 24 * 60 },
	"7d": { unit: "hour", count: 7 * 24 },
	"30d": { unit: "hour", count: 30 * 24 },
};

const TOP = 10;
const TOP_IPS = 10;
// countries on the dashboard card
const TOP_COUNTRIES_TODAY = 7;

const num = (v) => Number(v);

const classCountry = (name) => NETWORK_CLASSES[name].country;
const CLASS_COUNTRIES = Object.keys(NETWORK_CLASSES).map(classCountry);
// a row of traffic_ip_hour: an address, "other", or the "other" of one class (its country value, see counter.js)
const ipClass = (ip) => Object.keys(NETWORK_CLASSES).find((name) => classCountry(name) === ip) ?? networkClass(ip);

const TABLES = {
	minutes: ["traffic_minute", ["bucket", "host", "status_class"], ["requests", "bytes", ...SPLIT_COLUMNS]],
	hours: ["traffic_hour", ["bucket", "host", "status_class"], ["requests", "bytes", ...SPLIT_COLUMNS]],
	countries: ["traffic_country_hour", ["bucket", "host", "country"], ["requests"]],
	asns: ["traffic_asn_hour", ["bucket", "host", "asn"], ["requests"]],
	ips: ["traffic_ip_hour", ["bucket", "host", "ip"], ["requests"]],
};

const ALL_TABLES = [
	"traffic_minute",
	"traffic_hour",
	"traffic_country_hour",
	"traffic_asn_hour",
	"traffic_ip_hour",
	"traffic_visitor",
];

const CHUNK_BUCKETS = 500;
const CHUNK_INSERT = 200;

const chunks = (list, size) => {
	const out = [];
	for (let i = 0; i < list.length; i += size) {
		out.push(list.slice(i, i + size));
	}
	return out;
};

/**
 * Adds the counters to the stored rows with the same unique key and inserts the rest: one select per bucket chunk,
 * chunked inserts for new rows, one update per existing row (`col = col + ?`). Portable across SQLite, MySQL and
 * Postgres; the caller runs it in a transaction.
 */
const addRows = async (trx, kind, rows = []) => {
	const [table, keys, adds] = TABLES[kind];
	const keyOf = (row) => keys.map((c) => String(row[c])).join("|");

	// merge duplicate keys inside the batch first
	const merged = new Map();
	for (const row of rows) {
		const hit = merged.get(keyOf(row));
		if (hit) {
			for (const c of adds) {
				hit[c] += row[c] ?? 0;
			}
			// the all-hosts ASN row keeps the greatest name, as a read of every host does (max(asn_name))
			if (kind === "asns" && row.asn_name > hit.asn_name) hit.asn_name = row.asn_name;
		} else {
			// every row of an insert names the same columns: a split column the counter left out is 0
			merged.set(keyOf(row), { ...Object.fromEntries(adds.map((c) => [c, 0])), ...row });
		}
	}
	if (merged.size === 0) {
		return;
	}

	const existing = new Map();
	const buckets = [...new Set([...merged.values()].map((r) => r.bucket))];
	for (const part of chunks(buckets, CHUNK_BUCKETS)) {
		for (const found of await trx(table)
			.whereIn("bucket", part)
			.select("id", ...keys)) {
			existing.set(keyOf(found), found.id);
		}
	}

	const fresh = [];
	for (const [key, row] of merged) {
		const id = existing.get(key);
		if (id === undefined) {
			fresh.push(row);
			continue;
		}
		const patch = {};
		for (const c of adds) {
			if (row[c] !== 0) patch[c] = trx.raw("?? + ?", [c, row[c]]);
		}
		if (kind === "asns" && row.host === ALL_HOSTS) {
			patch.asn_name = trx.raw("case when ?? < ? then ? else ?? end", [
				"asn_name",
				row.asn_name,
				row.asn_name,
				"asn_name",
			]);
		}
		if (Object.keys(patch).length > 0) await trx(table).where({ id }).update(patch);
	}
	for (const part of chunks(fresh, CHUNK_INSERT)) {
		await trx(table).insert(part);
	}
};

// the rows plus their all-hosts copy: addRows merges the copies per key, so the "*" row holds the sum of the batch's
// host rows, the same rows a read of every host adds up (also the ASN and IP rows a host's cap turned into "other")
const withTotals = (rows = []) => [...rows, ...rows.map((row) => ({ ...row, host: ALL_HOSTS }))];

const top = (rows, limit) => rows.slice(0, limit);

/**
 * Single-writer assumption: flush and rollUpAndPrune must run through one queue (never concurrently), because the
 * select-then-write upserts would race on the unique indexes. The traffic service serialises them.
 *
 * @param   {Object}  knex  knex instance
 * @returns {Object}  store functions
 */
const createStore = (knex) => {
	// host: one key, a list of keys (an empty list matches nothing), or empty for all hosts: their total rows
	const hostFilter = (query, host) => {
		if (Array.isArray(host)) {
			return query.whereIn("host", host);
		}
		return query.where("host", host || ALL_HOSTS);
	};

	/** Adds the drained counters to the stored rows in one transaction. */
	const flush = ({ minutes, countries, asns, ips, visitors = [] }) =>
		knex.transaction(async (trx) => {
			await addRows(trx, "minutes", withTotals(minutes));
			await addRows(trx, "countries", withTotals(countries));
			await addRows(trx, "asns", withTotals(asns));
			await addRows(trx, "ips", withTotals(ips));
			// duplicates (re-sent after a restart) are ignored by the unique index
			for (const part of chunks(visitors, CHUNK_INSERT)) {
				const rows = part.map((row) => ({ net_class: 0, ...row }));
				await trx("traffic_visitor").insert(rows).onConflict(["day", "host", "hash"]).ignore();
			}
		});

	/**
	 * Rolls minute rows older than 24 hours into traffic_hour, then deletes the hour, top list and visitor rows past the
	 * retention.
	 */
	const rollUpAndPrune = async ({ now, retentionDays }) => {
		const { minuteBefore, hourBefore } = cutoffs({ now, retentionDays });
		await knex.transaction(async (trx) => {
			const old = await trx("traffic_minute").where("bucket", "<", minuteBefore);
			await addRows(trx, "hours", minutesToHours(old));
			await trx("traffic_minute").where("bucket", "<", minuteBefore).del();
			for (const table of ["traffic_hour", "traffic_country_hour", "traffic_asn_hour", "traffic_ip_hour"]) {
				await trx(table).where("bucket", "<", hourBefore).del();
			}
			await trx("traffic_visitor")
				.where("day", "<", Math.floor(now / DAY) - retentionDays)
				.del();
		});
	};

	const deleteIps = () => knex("traffic_ip_hour").del();

	const deleteVisitors = async () => {
		await knex("traffic_visitor").del();
	};

	/** Deletes every stored count, top list row, IP row and visitor hash in one transaction. */
	const deleteAll = () =>
		knex.transaction(async (trx) => {
			for (const table of ALL_TABLES) {
				await trx(table).del();
			}
		});

	/**
	 * Distinct visitor hashes from startDay (UTC day number) on. The empty hash is the cap marker: it is not counted and
	 * sets `capped` when it matches the same filter. A marker stays when the cap is raised later, so a day that reached
	 * the old cap still reports `capped` while it counts more visitors.
	 *
	 * @param   {Object}         args
	 * @param   {Number}         args.startDay
	 * @param   {String[]|null}  args.hosts     host keys, null for all hosts
	 * @param   {String[]}       [args.hide]    classes left out ("local", "tailscale"); the marker has no class
	 * @returns {Promise<{visitors: Number, capped: Boolean}>}
	 */
	const countVisitors = async ({ startDay, hosts = null, hide = [] }) => {
		const base = () => {
			const query = knex("traffic_visitor").where("day", ">=", startDay);
			return hosts === null ? query : query.whereIn("host", hosts);
		};
		const hashes = base().where("hash", "<>", "");
		if (hide.length > 0) {
			hashes.whereNotIn(
				"net_class",
				hide.map((name) => NETWORK_CLASSES[name].id),
			);
		}
		const [counted] = await hashes.countDistinct({ visitors: "hash" });
		const marker = await base().where("hash", "").first("id");
		return { visitors: num(counted?.visitors ?? 0), capped: Boolean(marker) };
	};

	/**
	 * Stored visitor hashes (without the empty marker) and the cap marker per (day, host) for the given days, so the
	 * counter can keep the per day cap across restarts without counting returning visitors twice.
	 *
	 * @param   {Object}    args
	 * @param   {Number[]}  args.days  UTC day numbers
	 * @returns {Promise<Array<{day: Number, host: String, hashes: String[], capped: Boolean}>>}
	 */
	const visitorDayHashes = async ({ days }) => {
		const out = new Map();
		const entry = (day, host) => {
			const key = `${day}|${host}`;
			let row = out.get(key);
			if (!row) {
				row = { day: num(day), host, hashes: [], capped: false };
				out.set(key, row);
			}
			return row;
		};
		const stored = await knex("traffic_visitor")
			.whereIn("day", days)
			.where("hash", "<>", "")
			.select("day", "host", "hash");
		for (const row of stored) entry(row.day, row.host).hashes.push(row.hash);
		const markers = await knex("traffic_visitor").whereIn("day", days).where("hash", "").distinct("day", "host");
		for (const row of markers) entry(row.day, row.host).capped = true;
		return [...out.values()];
	};

	// the hour of a minute bucket (integer division; bucket is an integer column in every dialect)
	const client = knex.client?.config?.client;
	const hourOfMinute = client === "mysql2" || client === "mysql" ? "bucket DIV 60" : "bucket / 60";

	// requests and bytes without the hidden classes, `hidden` the requests left out
	const toRows = (rows) =>
		rows.map(({ hidden_requests: requests = 0, hidden_bytes: bytes = 0, ...r }) => ({
			...r,
			bucket: num(r.bucket),
			requests: num(r.requests) - num(requests),
			bytes: num(r.bytes) - num(bytes),
			hidden: num(requests),
		}));

	/** The sums of a read; the hidden part is only summed while something is hidden. */
	const sums = (query, hide) => {
		query.sum({ requests: "requests", bytes: "bytes" });
		if (hide.length === 0) return query;
		const part = (kind) => hide.map((name) => `${name}_${kind}`);
		const total = (columns) => columns.map(() => "??").join(" + ");
		return query.select(
			knex.raw(`sum(${total(hide)}) as hidden_requests`, part("requests")),
			knex.raw(`sum(${total(hide)}) as hidden_bytes`, part("bytes")),
		);
	};

	/**
	 * Requests and bytes per bucket and status class, summed in SQL: minute buckets, or with hourly the minute rows
	 * summed per hour. Grouped by the expression, not an alias (Postgres would take the column of the same name).
	 */
	const seriesRows = async ({ table, from, host, hide, hourly = false }) => {
		const bucket = hourly ? hourOfMinute : "bucket";
		const query = knex(table)
			.where("bucket", ">=", from)
			.select(knex.raw(`${bucket} as bucket`), "status_class")
			.groupByRaw(`${bucket}, status_class`);
		return toRows(await hostFilter(sums(query, hide), host));
	};

	/** Requests and bytes per host key, summed in SQL; for all hosts every key but the total. */
	const hostRows = async (table, from, host, hide) => {
		const query = sums(knex(table).where("bucket", ">=", from).select("host").groupBy("host"), hide);
		const filtered = host ? hostFilter(query, host) : query.whereNot("host", ALL_HOSTS);
		return toRows(await filtered).map(({ bucket: _bucket, ...row }) => row);
	};

	/** Series and per host sums from startHour on: stored hour rows plus the minute rows not rolled up yet. */
	const hourSeries = async (startHour, host, hide) => [
		...(await seriesRows({ table: "traffic_hour", from: startHour, host, hide })),
		...(await seriesRows({ table: "traffic_minute", from: startHour * 60, host, hide, hourly: true })),
	];

	const hiddenRequests = (rows) => rows.reduce((n, r) => n + r.hidden, 0);
	// a row whose requests are all hidden is as if it was never counted (no empty "other" class, no host with 0)
	const visible = (rows, hide) => (hide.length === 0 ? rows : rows.filter((r) => r.requests > 0));

	const sumBy = (rows, keyOf, make) => {
		const out = new Map();
		for (const row of rows) {
			const key = keyOf(row);
			const hit = out.get(key) || make(row);
			hit.requests += num(row.requests);
			if ("bytes" in hit) {
				hit.bytes += num(row.bytes);
			}
			out.set(key, hit);
		}
		return [...out.values()].sort((a, b) => b.requests - a.requests);
	};

	// Top lists read whole hour rows from the range's first hour on, so for 1h and 24h they can include up to
	// one extra partial hour compared with the totals, which count exact minutes.
	const hourTop = async (table, startHour, host, columns) => {
		const query = knex(table)
			.where("bucket", ">=", startHour)
			.groupBy(columns)
			.select(columns)
			.sum({ requests: "requests" });
		return (await hostFilter(query, host)).map((r) => ({ ...r, requests: num(r.requests) }));
	};

	// the country rows without the values of the hidden classes
	const countryTop = async (startHour, host, hide) => {
		const hidden = hide.map(classCountry);
		return (await hourTop("traffic_country_hour", startHour, host, ["country"])).filter(
			(r) => !hidden.includes(r.country),
		);
	};

	const queryTraffic = async ({ range, host = "", showIps = false, hide = [], now = Date.now() }) => {
		const spec = RANGES[range];
		if (!spec) {
			throw new Error(`Unknown range ${range}`);
		}
		const size = spec.unit === "minute" ? MINUTE : HOUR;
		const current = Math.floor(now / size);
		const start = current - spec.count + 1;
		const startHour = Math.floor((start * size) / HOUR);

		let rows;
		let hostSums;
		if (spec.unit === "minute") {
			rows = await seriesRows({ table: "traffic_minute", from: start, host, hide });
			hostSums = await hostRows("traffic_minute", start, host, hide);
		} else {
			rows = await hourSeries(start, host, hide);
			hostSums = [
				...(await hostRows("traffic_hour", start, host, hide)),
				...(await hostRows("traffic_minute", start * 60, host, hide)),
			];
		}
		rows = rows.filter((r) => r.bucket >= start);
		const hidden = hiddenRequests(rows);
		rows = visible(rows, hide);

		const totals = {
			requests: rows.reduce((n, r) => n + r.requests, 0),
			bytes: rows.reduce((n, r) => n + r.bytes, 0),
			error_rate: errorRate(rows),
		};

		const countryRows = await countryTop(startHour, host, hide);
		const asnRows = await hourTop("traffic_asn_hour", startHour, host, ["asn"]);
		// asn_name: an upsert keeps the first name seen for a row; across hours max() picks one name per asn
		const asnNames = await hostFilter(
			knex("traffic_asn_hour")
				.where("bucket", ">=", startHour)
				.groupBy("asn")
				.select("asn")
				.max({ asn_name: "asn_name" }),
			host,
		);
		const names = new Map(asnNames.map((r) => [num(r.asn), r.asn_name]));
		const byCountry = sumBy(
			countryRows,
			(r) => r.country,
			(r) => ({ country: r.country, requests: 0 }),
		);
		const byAsn = sumBy(
			asnRows,
			(r) => num(r.asn),
			(r) => ({ asn: num(r.asn), asn_name: names.get(num(r.asn)) || "", requests: 0 }),
		);
		// hidden addresses go before the list is cut; the "other" of a class that is shown counts as "other"
		const ipRows = (showIps ? await hourTop("traffic_ip_hour", startHour, host, ["ip"]) : [])
			.filter((r) => hide.length === 0 || !hide.includes(ipClass(r.ip)))
			.map((r) => (CLASS_COUNTRIES.includes(r.ip) ? { ...r, ip: "other" } : r));

		return {
			totals,
			hidden_requests: hidden,
			series: fillSeries(rows, start, spec.count),
			// every host key of the range, sorted by requests: the API groups them per NPMpro host before trimming
			hosts: sumBy(
				visible(hostSums, hide),
				(r) => r.host,
				(r) => ({ host: r.host, requests: 0, bytes: 0 }),
			),
			top_countries: top(byCountry, TOP),
			top_asns: top(byAsn, TOP),
			top_ips: showIps
				? top(
						sumBy(
							ipRows,
							(r) => r.ip,
							(r) => ({ ip: r.ip, requests: 0 }),
						),
						TOP_IPS,
					)
				: [],
			countries: Object.fromEntries(byCountry.map((r) => [r.country, r.requests])),
		};
	};

	// the requests of one status class ("4xx", "5xx") in hour rows
	const countClass = (rows, statusClass) =>
		rows.reduce((n, r) => (r.status_class === statusClass ? n + Number(r.requests) : n), 0);

	/**
	 * Numbers for the dashboard. "Today" is the UTC day so far (since 00:00 UTC).
	 *
	 * @returns {Promise<{requests_today: Number, hidden_requests_today: Number, series_24h: Array, error_rate_today: Number,
	 *   client_errors_today: Number, server_errors_today: Number, top_country_today: String|null, top_countries_today: Array<{country: String, requests: Number}>}>}
	 */
	const summary = async ({ now = Date.now(), hide = [] } = {}) => {
		const currentHour = Math.floor(now / HOUR);
		const startHour = currentHour - 23;
		const todayHour = Math.floor(now / DAY) * 24;
		const rows = (await hourSeries(startHour, "", hide)).filter((r) => r.bucket >= startHour);
		const today = rows.filter((r) => r.bucket >= todayHour);
		const countries = await countryTop(todayHour, "", hide);
		// most requests first and equal counts by code, so two reads give the same order; unknown (--), the local
		// network (~L) and Tailscale (~T) left out, hidden or not
		const known = sumBy(
			countries,
			(r) => r.country,
			(r) => ({ country: r.country, requests: 0 }),
		)
			.filter((r) => r.country !== "--" && !CLASS_COUNTRIES.includes(r.country))
			.sort((a, b) => b.requests - a.requests || (a.country < b.country ? -1 : 1));
		return {
			requests_today: today.reduce((n, r) => n + r.requests, 0),
			hidden_requests_today: hiddenRequests(today),
			series_24h: fillSeries(rows, startHour, 24).map((p) => ({
				bucket: p.bucket,
				requests: Object.values(p.by_class).reduce((a, b) => a + b, 0),
			})),
			error_rate_today: errorRate(today),
			client_errors_today: countClass(today, "4xx"),
			server_errors_today: countClass(today, "5xx"),
			top_country_today: known[0]?.country ?? null,
			top_countries_today: known.slice(0, TOP_COUNTRIES_TODAY),
		};
	};

	return {
		flush,
		rollUpAndPrune,
		deleteIps,
		deleteVisitors,
		deleteAll,
		countVisitors,
		visitorDayHashes,
		queryTraffic,
		summary,
	};
};

// Bound to the application database on first use, so importing this file does not open it.
let instance = null;
const lazy =
	(name) =>
	(...args) => {
		instance ??= createStore(db());
		return instance[name](...args);
	};

const flush = lazy("flush");
// biome-ignore lint/security/noSecrets: a function name, not a secret
const rollUpAndPrune = lazy("rollUpAndPrune");
const deleteIps = lazy("deleteIps");
const deleteVisitors = lazy("deleteVisitors");
const deleteAll = lazy("deleteAll");
const countVisitors = lazy("countVisitors");
const visitorDayHashes = lazy("visitorDayHashes");
const queryTraffic = lazy("queryTraffic");
const summary = lazy("summary");

export {
	countVisitors,
	createStore,
	deleteAll,
	deleteIps,
	deleteVisitors,
	flush,
	queryTraffic,
	rollUpAndPrune,
	summary,
	visitorDayHashes,
};
