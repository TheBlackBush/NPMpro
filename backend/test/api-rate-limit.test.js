import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";
import { created } from "./support/hosts.js";

// The rate limit fields of the host API and their save rules (schema common.json, lib/rate-limit.js).

const ctx = {};
let counter = 0;
const TYPES = {
	proxy: ["/nginx/proxy-hosts", (name) => ({ domain_names: [name], forward_host: "10.0.0.1", forward_port: 80 })],
	redirection: [
		"/nginx/redirection-hosts",
		(name) => ({ domain_names: [name], forward_domain_name: "t.example.org" }),
	],
	dead: ["/nginx/dead-hosts", (name) => ({ domain_names: [name] })],
};
const body = (type, extra = {}) => {
	counter += 1;
	return { ...TYPES[type][1](`rl${counter}.example.com`), ...extra };
};
const post = async (type, extra) => ctx.admin.post(TYPES[type][0], body(type, extra));
const make = async (type, extra) => created(await post(type, extra), `create ${type}`);
const DEFAULTS = {
	npmpro_rate_limit_enabled: false,
	npmpro_rate_limit_rate: 10,
	npmpro_rate_limit_unit: "s",
	npmpro_rate_limit_burst: 20,
	npmpro_rate_limit_excess: "nodelay",
	npmpro_rate_limit_delay: 0,
	npmpro_rate_limit_status: 429,
	npmpro_rate_limit_dry_run: false,
	npmpro_rate_limit_exclude: [],
	npmpro_rate_limit_private: false,
};
const LOCATION_DEFAULTS = {
	npmpro_rate_limit_mode: "host",
	npmpro_rate_limit_rate: 10,
	npmpro_rate_limit_unit: "s",
	npmpro_rate_limit_burst: 20,
	npmpro_rate_limit_excess: "nodelay",
	npmpro_rate_limit_delay: 0,
};
const pick = (row, defaults) => Object.fromEntries(Object.keys(defaults).map((key) => [key, row[key]]));
const location = (extra = {}) => ({
	path: "/api",
	forward_scheme: "http",
	forward_host: "10.0.0.2",
	forward_port: 8080,
	...extra,
});
const refused = async (promise, key) => {
	const res = await promise;
	const wrong = res.status !== 400 || (key && res.body.error.message_i18n !== key);
	if (wrong) throw new Error(`expected a 400 ${key ?? ""}, got ${res.status} ${res.text}`);
	return res;
};

before(async () => {
	ctx.api = await startApi();
	ctx.admin = await ctx.api.admin();
});
after(() => ctx.api?.stop());

it("returns the defaults for a host created without the fields, on every type and its locations", async () => {
	for (const type of Object.keys(TYPES)) {
		assert.deepEqual(pick(await make(type), DEFAULTS), DEFAULTS, type);
	}
	const host = await make("proxy", { locations: [location()] });
	assert.deepEqual(pick(host.locations[0], LOCATION_DEFAULTS), LOCATION_DEFAULTS);
});

it("stores every field and normalizes the exclusions", async () => {
	const set = {
		npmpro_rate_limit_enabled: true,
		npmpro_rate_limit_rate: 5,
		npmpro_rate_limit_unit: "m",
		npmpro_rate_limit_burst: 8,
		npmpro_rate_limit_excess: "delay",
		npmpro_rate_limit_delay: 3,
		npmpro_rate_limit_status: 503,
		npmpro_rate_limit_dry_run: true,
		npmpro_rate_limit_private: true,
	};
	for (const type of Object.keys(TYPES)) {
		const host = await make(type, {
			...set,
			npmpro_rate_limit_exclude: [" 2001:DB8::1 ", "2001:db8::1/128", "10.0.0.0/8", "198.51.100.5/24"],
		});
		assert.deepEqual(pick(host, set), set, type);
		assert.deepEqual(host.npmpro_rate_limit_exclude, ["2001:db8::1", "10.0.0.0/8", "198.51.100.0/24"], type);
		const again = await ctx.admin.get(`${TYPES[type][0]}/${host.id}`);
		assert.deepEqual(again.body.npmpro_rate_limit_exclude, ["2001:db8::1", "10.0.0.0/8", "198.51.100.0/24"], type);
	}
	const own = {
		npmpro_rate_limit_mode: "own",
		npmpro_rate_limit_rate: 7,
		npmpro_rate_limit_unit: "m",
		npmpro_rate_limit_burst: 4,
		npmpro_rate_limit_excess: "delay_all",
		npmpro_rate_limit_delay: 0,
	};
	const host = await make("proxy", { ...set, locations: [location(own)] });
	assert.deepEqual(pick(host.locations[0], own), own);
});

it("an update that leaves the fields out keeps them, and the locations keep theirs by type and path", async () => {
	const own = { npmpro_rate_limit_mode: "own", npmpro_rate_limit_rate: 7, npmpro_rate_limit_burst: 4 };
	const host = await make("proxy", {
		npmpro_rate_limit_enabled: true,
		npmpro_rate_limit_rate: 3,
		npmpro_rate_limit_exclude: ["203.0.113.7"],
		locations: [location(own)],
	});
	const url = `${TYPES.proxy[0]}/${host.id}`;
	const first = await ctx.admin.put(url, { npmpro_description: "x" });
	assert.equal(first.status, 200, first.text);
	assert.equal(first.body.npmpro_rate_limit_enabled, true);
	assert.equal(first.body.npmpro_rate_limit_rate, 3);
	assert.deepEqual(first.body.npmpro_rate_limit_exclude, ["203.0.113.7"]);
	const second = await ctx.admin.put(url, { locations: [location(), location({ path: "/new" })] });
	assert.equal(second.status, 200, second.text);
	assert.deepEqual(pick(second.body.locations[0], own), own);
	assert.deepEqual(pick(second.body.locations[1], LOCATION_DEFAULTS), LOCATION_DEFAULTS);
	const redirection = await make("redirection", { npmpro_rate_limit_enabled: true, npmpro_rate_limit_rate: 9 });
	const kept = await ctx.admin.put(`${TYPES.redirection[0]}/${redirection.id}`, { npmpro_description: "y" });
	assert.equal(kept.body.npmpro_rate_limit_rate, 9);
	assert.equal(kept.body.npmpro_rate_limit_enabled, true);
});

it("refuses values outside the schema and names the property that failed", async () => {
	const bad = [
		[{ npmpro_rate_limit_rate: 0 }, "data/npmpro_rate_limit_rate "],
		[{ npmpro_rate_limit_rate: 10001 }, "data/npmpro_rate_limit_rate "],
		[{ npmpro_rate_limit_rate: 1.5 }, "data/npmpro_rate_limit_rate "],
		[{ npmpro_rate_limit_unit: "h" }, "data/npmpro_rate_limit_unit "],
		[{ npmpro_rate_limit_burst: 10001 }, "data/npmpro_rate_limit_burst "],
		[{ npmpro_rate_limit_excess: "x" }, "data/npmpro_rate_limit_excess "],
		[{ npmpro_rate_limit_status: 404 }, "data/npmpro_rate_limit_status "],
		[
			{
				npmpro_rate_limit_exclude: Array.from(
					{ length: 101 },
					(_unused, i) => `10.0.${Math.floor(i / 200)}.${i}`,
				),
			},
			"data/npmpro_rate_limit_exclude ",
		],
		[{ npmpro_rate_limit_exclude: ["1".repeat(44)] }, "data/npmpro_rate_limit_exclude/0 "],
		[{ npmpro_rate_limit_exclude: ["10.0.0.1 1"] }, "data/npmpro_rate_limit_exclude/0 "],
		[{ locations: [location({ npmpro_rate_limit_mode: "other" })] }, "data/locations/0/npmpro_rate_limit_mode "],
		[{ locations: [location({ npmpro_rate_limit_unknown: 1 })] }, "data/locations/0 must NOT have additional"],
	];
	for (const [extra, field] of bad) {
		const res = await refused(post("proxy", extra));
		assert.ok(
			res.body.error.message.startsWith(field),
			`${JSON.stringify(extra).slice(0, 60)}: ${res.body.error.message}`,
		);
	}
	for (const [type, extra, field] of [
		["redirection", { npmpro_rate_limit_rate: 0 }, "data/npmpro_rate_limit_rate "],
		["dead", { npmpro_rate_limit_status: 404 }, "data/npmpro_rate_limit_status "],
	]) {
		const res = await refused(post(type, extra));
		assert.ok(res.body.error.message.startsWith(field), res.body.error.message);
	}
});

it("keeps the fields of a 404 host on an update that leaves them out", async () => {
	const host = await make("dead", {
		npmpro_rate_limit_enabled: true,
		npmpro_rate_limit_rate: 4,
		npmpro_rate_limit_status: 503,
	});
	const res = await ctx.admin.put(`${TYPES.dead[0]}/${host.id}`, { npmpro_description: "d" });
	assert.equal(res.status, 200, res.text);
	assert.equal(res.body.npmpro_rate_limit_enabled, true);
	assert.equal(res.body.npmpro_rate_limit_rate, 4);
	assert.equal(res.body.npmpro_rate_limit_status, 503);
});

it("saves a disabled location with bad own values, and refuses the same location once enabled", async () => {
	const badOwn = { npmpro_rate_limit_mode: "own", npmpro_rate_limit_excess: "delay", npmpro_rate_limit_delay: 0 };
	const host = await make("proxy", {
		npmpro_rate_limit_enabled: true,
		locations: [location({ ...badOwn, npmpro_enabled: false })],
	});
	assert.equal(host.locations[0].npmpro_rate_limit_excess, "delay");
	const res = await ctx.admin.put(`${TYPES.proxy[0]}/${host.id}`, {
		locations: [location({ ...badOwn, npmpro_enabled: true })],
	});
	assert.equal(res.status, 400, res.text);
	assert.equal(res.body.error.message_i18n, "error.rate-limit.location-delay");
});

it("refuses a location delay on update", async () => {
	const host = await make("proxy", { npmpro_rate_limit_enabled: true, locations: [location()] });
	const res = await ctx.admin.put(`${TYPES.proxy[0]}/${host.id}`, {
		locations: [
			location({ npmpro_rate_limit_mode: "own", npmpro_rate_limit_excess: "delay", npmpro_rate_limit_delay: 0 }),
		],
	});
	assert.equal(res.status, 400, res.text);
	assert.equal(res.body.error.message_i18n, "error.rate-limit.location-delay");
});

it("stores and returns a location with mode off", async () => {
	const host = await make("proxy", {
		npmpro_rate_limit_enabled: true,
		locations: [location({ npmpro_rate_limit_mode: "off" })],
	});
	assert.equal(host.locations[0].npmpro_rate_limit_mode, "off");
	const again = await ctx.admin.get(`${TYPES.proxy[0]}/${host.id}`);
	assert.equal(again.body.locations[0].npmpro_rate_limit_mode, "off");
});

it("refuses a bad exclusion or delay with its message key", async () => {
	for (const type of Object.keys(TYPES)) {
		const res = await refused(post(type, { npmpro_rate_limit_exclude: ["300.0.0.1"] }), "error.rate-limit.exclude");
		assert.equal(res.body.error.message_values.entry, "300.0.0.1");
	}
	const delay = await refused(
		post("proxy", {
			npmpro_rate_limit_enabled: true,
			npmpro_rate_limit_excess: "delay",
			npmpro_rate_limit_delay: 20,
			npmpro_rate_limit_burst: 20,
		}),
		"error.rate-limit.delay",
	);
	assert.equal(delay.body.error.message_values.max, 19);
	await refused(
		post("proxy", {
			npmpro_rate_limit_enabled: true,
			locations: [location({ npmpro_rate_limit_mode: "own", npmpro_rate_limit_excess: "delay" })],
		}),
		"error.rate-limit.location-delay",
	);
});

it("checks only the values in use (rule 2)", async () => {
	const off = await make("proxy", {
		npmpro_rate_limit_excess: "delay",
		npmpro_rate_limit_delay: 0,
		npmpro_rate_limit_burst: 0,
	});
	assert.equal(off.npmpro_rate_limit_excess, "delay");
	const nodelay = await make("proxy", {
		npmpro_rate_limit_enabled: true,
		npmpro_rate_limit_excess: "nodelay",
		npmpro_rate_limit_delay: 500,
		npmpro_rate_limit_burst: 5,
	});
	assert.equal(nodelay.npmpro_rate_limit_delay, 500);
	const hostMode = await make("proxy", {
		npmpro_rate_limit_enabled: true,
		locations: [location({ npmpro_rate_limit_mode: "host", npmpro_rate_limit_excess: "delay" })],
	});
	assert.equal(hostMode.locations[0].npmpro_rate_limit_excess, "delay");
});

it("always checks the exclusions, also while the limit is off, on create and update", async () => {
	for (const type of Object.keys(TYPES)) {
		const host = await make(type);
		const res = await refused(
			ctx.admin.put(`${TYPES[type][0]}/${host.id}`, { npmpro_rate_limit_exclude: ["300.0.0.1"] }),
			"error.rate-limit.exclude",
		);
		assert.equal(res.body.error.message_values.entry, "300.0.0.1", type);
		const ok = await make(type, { npmpro_rate_limit_exclude: [" 10.0.0.0/8 ", "FE80::1"] });
		assert.deepEqual(ok.npmpro_rate_limit_exclude, ["10.0.0.0/8", "fe80::1"], type);
	}
});

it("saves a stored host with a valid delay again when only the description changes", async () => {
	const host = await make("proxy", {
		npmpro_rate_limit_enabled: true,
		npmpro_rate_limit_excess: "delay",
		npmpro_rate_limit_delay: 5,
		npmpro_rate_limit_burst: 10,
	});
	const res = await ctx.admin.put(`${TYPES.proxy[0]}/${host.id}`, { npmpro_description: "again" });
	assert.equal(res.status, 200, res.text);
	assert.equal(res.body.npmpro_rate_limit_delay, 5);
});
