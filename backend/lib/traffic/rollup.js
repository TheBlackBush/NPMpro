const MINUTE = 60000;
const HOUR = 3600000;
const CLASSES = ["2xx", "3xx", "4xx", "5xx"];
// the part of requests and bytes that came from the local network and from Tailscale, inside the totals
const SPLIT_COLUMNS = ["local_requests", "local_bytes", "tailscale_requests", "tailscale_bytes"];
const SUMS = ["requests", "bytes", ...SPLIT_COLUMNS];
// the host key of the all-hosts total rows, written next to the per-host rows by the same flush and roll-up
export const ALL_HOSTS = "*";

/**
 * Adds per-minute rows (bucket = unix minute) into per-hour rows (bucket = unix hour).
 *
 * @param   {Array<Object>}  rows  {bucket, host, status_class, requests, bytes} and the SPLIT_COLUMNS (absent: 0)
 * @returns {Array<Object>}
 */
export const minutesToHours = (rows) => {
	const out = new Map();
	for (const row of rows) {
		const bucket = Math.floor(row.bucket / 60);
		const key = `${bucket}|${row.host}|${row.status_class}`;
		let hit = out.get(key);
		if (!hit) {
			hit = { bucket, host: row.host, status_class: row.status_class };
			for (const column of SUMS) hit[column] = 0;
			out.set(key, hit);
		}
		for (const column of SUMS) hit[column] += Number(row[column] ?? 0);
	}
	return [...out.values()];
};

/**
 * @param   {Object}  options
 * @param   {Number}  options.now            epoch milliseconds
 * @param   {Number}  options.retentionDays
 * @returns {{minuteBefore: Number, hourBefore: Number}}  buckets strictly below are rolled up / deleted
 */
export const cutoffs = ({ now, retentionDays }) => ({
	minuteBefore: Math.floor(now / MINUTE) - 24 * 60,
	hourBefore: Math.floor(now / HOUR) - retentionDays * 24,
});

/**
 * Builds a series with every bucket from start to start + count - 1; missing ones are zero.
 * Buckets outside the range are ignored.
 *
 * @param   {Array<Object>}  rows   {bucket, status_class, requests}
 * @param   {Number}         start  first bucket
 * @param   {Number}         count
 * @returns {Array<{bucket: Number, by_class: Object}>}
 */
export const fillSeries = (rows, start, count) => {
	const series = [];
	for (let i = 0; i < count; i++) {
		series.push({ bucket: start + i, by_class: Object.fromEntries(CLASSES.map((c) => [c, 0])) });
	}
	for (const row of rows) {
		const point = series[row.bucket - start];
		if (point) {
			point.by_class[row.status_class] = (point.by_class[row.status_class] || 0) + Number(row.requests);
		}
	}
	return series;
};

/**
 * @param   {Array<Object>}  rows  {status_class, requests}
 * @returns {Number}  share of 4xx and 5xx requests, 0 without requests
 */
export const errorRate = (rows) => {
	let total = 0;
	let errors = 0;
	for (const row of rows) {
		const n = Number(row.requests);
		total += n;
		if (row.status_class === "4xx" || row.status_class === "5xx") {
			errors += n;
		}
	}
	return total === 0 ? 0 : errors / total;
};

export { SPLIT_COLUMNS };
