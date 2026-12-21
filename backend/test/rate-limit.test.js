import assert from "node:assert/strict";
import { describe, it } from "node:test";
import errs from "../lib/error.js";
import {
	cleanRateLimit,
	LOCATION_RATE_LIMIT_DEFAULTS,
	normalizeExclude,
	RATE_LIMIT_DEFAULTS,
	RATE_LIMIT_TYPES,
	rateLimitProblem,
	rateLimitSummary,
	renderRateLimit,
	renderStreamRateLimit,
} from "../lib/rate-limit.js";

const BAD_CONNECTIONS = /connections not 1 to 100000/u;
const BAD_STREAM_ID = /stream id is not a positive integer/u;
const NO_TYPE = /No rate limit for host type stream/u;
const ZONE_HOST = /npmpro_rl_proxy_5/u;
const ZONE_LOC = /npmpro_rl_proxy_5_loc_0/u;
const on = (extra = {}) => ({ id: 5, npmpro_rate_limit_enabled: true, ...extra });
const placeOf = (zone, extra = {}) => ({
	zone,
	burst: 20,
	excess: "nodelay",
	delay: 0,
	status: 429,
	dry_run: false,
	...extra,
});
const entries = (count) => Array.from({ length: count }, (_v, i) => `10.${Math.floor(i / 250)}.${i % 250}.1`);

describe("rate limit defaults", () => {
	it("freezes the defaults of the host and of a location", () => {
		assert.ok(Object.isFrozen(RATE_LIMIT_DEFAULTS));
		assert.ok(Object.isFrozen(LOCATION_RATE_LIMIT_DEFAULTS));
		assert.equal(Object.keys(RATE_LIMIT_DEFAULTS).length, 10);
		assert.deepEqual(RATE_LIMIT_DEFAULTS.npmpro_rate_limit_exclude, []);
		assert.equal(LOCATION_RATE_LIMIT_DEFAULTS.npmpro_rate_limit_mode, "host");
		assert.deepEqual(RATE_LIMIT_TYPES, { proxy_host: "proxy", redirection_host: "redirection", dead_host: "dead" });
	});
});

describe("renderRateLimit", () => {
	it("renders nothing while off, for every type", () => {
		for (const type of Object.keys(RATE_LIMIT_TYPES)) {
			assert.deepEqual(renderRateLimit(type, { id: 1 }), { zones: "", place: null, locations: [] });
			const off = { id: 1, npmpro_rate_limit_enabled: false, npmpro_rate_limit_rate: 0, locations: [{}, {}] };
			assert.deepEqual(renderRateLimit(type, off), { zones: "", place: null, locations: [null, null] });
			assert.equal(rateLimitSummary(off), null);
		}
	});

	it("renders the spec example", () => {
		const host = on({
			npmpro_rate_limit_exclude: ["203.0.113.7", "198.51.100.0/24"],
			locations: [
				{ path: "/a" },
				{ path: "/off", npmpro_rate_limit_mode: "off" },
				{
					path: "/api",
					npmpro_rate_limit_mode: "own",
					npmpro_rate_limit_rate: 5,
					npmpro_rate_limit_unit: "m",
					npmpro_rate_limit_burst: 0,
					npmpro_rate_limit_excess: "nodelay",
				},
			],
		});
		const out = renderRateLimit("proxy_host", host);
		assert.equal(
			out.zones,
			[
				"# rate limit (Advanced tab)",
				"geo $npmpro_rl_proxy_5_skip {",
				"  default 0;",
				"  203.0.113.7 1;",
				"  198.51.100.0/24 1;",
				"}",
				'map "$npmpro_rl_proxy_5_skip:$npmpro_geo_private" $npmpro_rl_proxy_5 {',
				"  default $binary_remote_addr;",
				'  "~^1:" "";',
				'  "0:1" "";',
				"}",
				"limit_req_zone $npmpro_rl_proxy_5 zone=npmpro_rl_proxy_5:1m rate=10r/s;",
				"limit_req_zone $npmpro_rl_proxy_5 zone=npmpro_rl_proxy_5_loc_2:1m rate=5r/m;",
				"",
			].join("\n"),
		);
		assert.deepEqual(out.place, placeOf("npmpro_rl_proxy_5"));
		assert.deepEqual(out.locations[0], placeOf("npmpro_rl_proxy_5"));
		assert.equal(out.locations[1], null);
		assert.deepEqual(out.locations[2], placeOf("npmpro_rl_proxy_5_loc_2", { burst: 0 }));
		assert.equal(rateLimitSummary(host), "10r/s burst 20");
	});

	it("renders a stored list in its canonical form, so nginx prints no warning (M1)", () => {
		const out = renderRateLimit(
			"proxy_host",
			on({ npmpro_rate_limit_exclude: '["203.0.113.7", "203.0.113.7/32", "198.51.100.5/24", "FE80:0::1"]' }),
		);
		const geo = out.zones.split("\n").filter((line) => line.endsWith(" 1;"));
		assert.deepEqual(geo, ["  203.0.113.7 1;", "  198.51.100.0/24 1;", "  fe80::1 1;"]);
	});

	it("writes an empty geo without exclusions and drops the private line when private is limited", () => {
		const out = renderRateLimit("dead_host", { id: 3, npmpro_rate_limit_enabled: 1 });
		assert.ok(out.zones.includes("geo $npmpro_rl_dead_3_skip {\n  default 0;\n}"));
		assert.ok(out.zones.includes('  "0:1" "";'));
		const limited = renderRateLimit("dead_host", {
			id: 3,
			npmpro_rate_limit_enabled: 1,
			npmpro_rate_limit_private: true,
		});
		assert.ok(!limited.zones.includes('"0:1"'));
		assert.ok(limited.zones.includes('  "~^1:" "";'));
	});

	it("keys every zone on the host variable", () => {
		for (const exclude of [[], ["10.0.0.1", "10.0.1.0/24"]]) {
			for (const priv of [false, true]) {
				for (const locations of [
					[],
					[{ npmpro_rate_limit_mode: "own" }],
					[{ npmpro_rate_limit_mode: "off" }],
				]) {
					const host = on({ npmpro_rate_limit_exclude: exclude, npmpro_rate_limit_private: priv, locations });
					const lines = renderRateLimit("proxy_host", host)
						.zones.split("\n")
						.filter((line) => line.startsWith("limit_req_zone"));
					assert.notEqual(lines.length, 0);
					for (const line of lines) assert.ok(line.startsWith("limit_req_zone $npmpro_rl_proxy_5 "), line);
				}
			}
		}
	});

	it("skips a disabled location without a zone and keeps the index of the next", () => {
		const own = { npmpro_rate_limit_mode: "own" };
		const out = renderRateLimit("proxy_host", on({ locations: [{ ...own, npmpro_enabled: false }, { ...own }] }));
		assert.equal(out.locations[0], null);
		assert.equal(out.locations[1].zone, "npmpro_rl_proxy_5_loc_1");
		assert.ok(!out.zones.includes("_loc_0"));
		assert.ok(out.zones.includes("zone=npmpro_rl_proxy_5_loc_1:1m"));
	});

	it("skips inheritance for an ACME-only location but keeps its own limit (R7)", () => {
		const acme = { location_type: "", path: "/.well-known/acme-challenge/" };
		const out = renderRateLimit(
			"proxy_host",
			on({ locations: [acme, { ...acme, npmpro_rate_limit_mode: "own" }] }),
		);
		assert.equal(out.locations[0], null);
		assert.equal(out.locations[1].zone, "npmpro_rl_proxy_5_loc_1");
	});

	it("passes the excess modes, the status and the dry run through", () => {
		const nodelay = renderRateLimit("proxy_host", on({ npmpro_rate_limit_delay: 7 })).place;
		assert.equal(nodelay.delay, 0);
		const all = renderRateLimit(
			"proxy_host",
			on({ npmpro_rate_limit_excess: "delay_all", npmpro_rate_limit_delay: 7 }),
		);
		assert.deepEqual(all.place, placeOf("npmpro_rl_proxy_5", { excess: "delay_all" }));
		const delayed = renderRateLimit(
			"proxy_host",
			on({
				npmpro_rate_limit_excess: "delay",
				npmpro_rate_limit_delay: 7,
				npmpro_rate_limit_status: 503,
				npmpro_rate_limit_dry_run: true,
			}),
		);
		assert.deepEqual(
			delayed.place,
			placeOf("npmpro_rl_proxy_5", { excess: "delay", delay: 7, status: 503, dry_run: true }),
		);
		assert.equal(
			rateLimitSummary(
				on({
					npmpro_rate_limit_rate: 5,
					npmpro_rate_limit_unit: "m",
					npmpro_rate_limit_burst: 0,
					npmpro_rate_limit_dry_run: true,
				}),
			),
			"5r/m burst 0 (dry run)",
		);
	});

	it("names the zone after the type and refuses an unknown type", () => {
		assert.ok(renderRateLimit("redirection_host", on()).zones.includes("npmpro_rl_redirection_5"));
		assert.ok(renderRateLimit("dead_host", on()).zones.includes("npmpro_rl_dead_5"));
		assert.throws(() => renderRateLimit("stream", on()), NO_TYPE);
	});

	it("refuses every value the rules would refuse", () => {
		const bad = [
			{ npmpro_rate_limit_rate: 0 },
			{ npmpro_rate_limit_rate: 10001 },
			{ npmpro_rate_limit_rate: "1e1" },
			{ npmpro_rate_limit_unit: "h" },
			{ npmpro_rate_limit_burst: -1 },
			{ npmpro_rate_limit_burst: 10001 },
			{ npmpro_rate_limit_excess: "x" },
			{ npmpro_rate_limit_excess: "delay", npmpro_rate_limit_delay: 0 },
			{ npmpro_rate_limit_excess: "delay", npmpro_rate_limit_delay: 20 },
			{ npmpro_rate_limit_status: 500 },
			{ npmpro_rate_limit_exclude: ["10.0.0.1; allow all"] },
			{ npmpro_rate_limit_exclude: entries(101) },
			{ npmpro_rate_limit_exclude: "not json" },
			{ id: 1.5 },
			{ id: 0 },
			{ locations: [{ npmpro_rate_limit_mode: "x" }] },
			{ locations: [{ npmpro_rate_limit_mode: "own", npmpro_rate_limit_rate: 0 }] },
		];
		for (const extra of bad) {
			assert.throws(() => renderRateLimit("proxy_host", on(extra)), Error, JSON.stringify(extra).slice(0, 60));
		}
		assert.throws(() => renderRateLimit("proxy_host", on({ npmpro_rate_limit_rate: 0 })), ZONE_HOST);
		assert.throws(
			() =>
				renderRateLimit(
					"proxy_host",
					on({ locations: [{ npmpro_rate_limit_mode: "own", npmpro_rate_limit_burst: -1 }] }),
				),
			ZONE_LOC,
		);
	});

	it("reads a stored row", () => {
		const stored = renderRateLimit("proxy_host", {
			id: 5,
			npmpro_rate_limit_enabled: 1,
			npmpro_rate_limit_exclude: '["10.0.0.1"]',
			npmpro_rate_limit_rate: "10",
			npmpro_rate_limit_burst: "20",
			npmpro_rate_limit_status: "429",
		});
		const typed = renderRateLimit("proxy_host", on({ npmpro_rate_limit_exclude: ["10.0.0.1"] }));
		assert.deepEqual(stored, typed);
		assert.ok(typed.zones.includes("  10.0.0.1 1;"));
		assert.equal(
			renderRateLimit("proxy_host", on({ npmpro_rate_limit_exclude: null })).zones.includes(" 1;\n"),
			false,
		);
	});
});

describe("normalizeExclude", () => {
	it("trims, lower-cases and drops repeats", () => {
		assert.deepEqual(normalizeExclude([" 2001:DB8::1 ", "2001:db8::1", "10.0.0.1"]), ["2001:db8::1", "10.0.0.1"]);
		assert.deepEqual(normalizeExclude([5, 5, { a: 1 }]), [5, { a: 1 }]);
	});

	it("returns a non-array as it is", () => {
		assert.equal(normalizeExclude("x"), "x");
		assert.equal(normalizeExclude(null), null);
	});

	it("stores each entry as its network: host bits masked, a full prefix bare, repeats by network dropped (M1)", () => {
		assert.deepEqual(normalizeExclude(["203.0.113.7", "203.0.113.7/32", "198.51.100.5/24"]), [
			"203.0.113.7",
			"198.51.100.0/24",
		]);
		assert.deepEqual(normalizeExclude(["203.0.113.7/32"]), ["203.0.113.7"]);
		assert.deepEqual(normalizeExclude(["FE80:0::1", "fe80::1", "fe80::1/128"]), ["fe80::1"]);
		assert.deepEqual(normalizeExclude(["2001:DB8:0:0:1::5/64", "2001:db8::/64"]), ["2001:db8::/64"]);
		assert.deepEqual(normalizeExclude(["2001:0db8:0000:0000:0000:0000:0000:0001/128"]), ["2001:db8::1"]);
		assert.deepEqual(normalizeExclude(["::ffff:192.0.2.1", "0.0.0.0/0", "::/0", "10.255.255.255/0"]), [
			"::ffff:192.0.2.1",
			"0.0.0.0/0",
			"::/0",
		]);
		assert.deepEqual(normalizeExclude(["2001:db8::ffff/120", "2001:db8:1:2:3:4:5:6/127"]), [
			"2001:db8::ff00/120",
			"2001:db8:1:2:3:4:5:6/127",
		]);
	});

	it("keeps nested networks and leaves an invalid entry as typed for the check (M1)", () => {
		assert.deepEqual(normalizeExclude(["10.0.0.0/8", "10.1.0.0/16"]), ["10.0.0.0/8", "10.1.0.0/16"]);
		assert.deepEqual(normalizeExclude([" 10.0.0.300 ", "10.0.0.1/33", "10.0.0.300"]), [
			"10.0.0.300",
			"10.0.0.1/33",
		]);
	});
});

describe("rateLimitProblem", () => {
	it("is null while off, whatever the rate values", () => {
		assert.equal(rateLimitProblem({ npmpro_rate_limit_rate: 0, npmpro_rate_limit_excess: "delay" }), null);
		assert.equal(rateLimitProblem({}), null);
	});

	it("checks the exclusions while off (D24)", () => {
		const bad = rateLimitProblem({ npmpro_rate_limit_exclude: ["300.0.0.1"] });
		assert.equal(bad.field, "npmpro_rate_limit_exclude");
		assert.equal(bad.key, "error.rate-limit.exclude");
		assert.deepEqual(bad.values, { entry: "300.0.0.1" });
		assert.deepEqual(rateLimitProblem({ npmpro_rate_limit_exclude: ["x".repeat(44)] }).values, {
			entry: "x".repeat(44),
		});
		assert.equal(rateLimitProblem({ npmpro_rate_limit_exclude: [1] }).values.entry, "1");
		assert.equal(rateLimitProblem({ npmpro_rate_limit_exclude: [null] }).values.entry, "null");
	});

	it("gives a fixed message for the count and for a stored value that is not a list (C5)", () => {
		const fixed = {
			field: "npmpro_rate_limit_exclude",
			key: "error.rate-limit.exclude-list",
			values: { max: 100 },
		};
		for (const value of [entries(101), "null", '"x"', "not json", '{"a":1}', "5", { a: 1 }, 5, "10.0.0.1"]) {
			const problem = rateLimitProblem({ npmpro_rate_limit_exclude: value });
			assert.deepEqual({ field: problem.field, key: problem.key, values: problem.values }, fixed, String(value));
			assert.ok(!problem.message.includes("10.0.0.1"));
		}
		assert.equal(rateLimitProblem({ npmpro_rate_limit_exclude: entries(100) }), null);
	});

	it("reads a stored null as no exclusions", () => {
		// an SQL null (no value stored) is not a problem; the text "null" is covered above
		assert.equal(rateLimitProblem({ npmpro_rate_limit_exclude: null }), null);
	});

	it("refuses a delay out of range while on", () => {
		const host = on({
			npmpro_rate_limit_excess: "delay",
			npmpro_rate_limit_delay: 20,
			npmpro_rate_limit_burst: 20,
		});
		const problem = rateLimitProblem(host);
		assert.equal(problem.field, "npmpro_rate_limit_delay");
		assert.equal(problem.key, "error.rate-limit.delay");
		assert.deepEqual(problem.values, { max: 19 });
		assert.equal(rateLimitProblem(on({ npmpro_rate_limit_delay: 9999, npmpro_rate_limit_burst: 0 })), null);
		assert.deepEqual(
			rateLimitProblem(
				on({ npmpro_rate_limit_excess: "delay", npmpro_rate_limit_delay: 1, npmpro_rate_limit_burst: 0 }),
			).values,
			{ max: 0 },
		);
	});

	it("checks a location delay only with its own limit", () => {
		const location = { path: "/x", npmpro_rate_limit_excess: "delay", npmpro_rate_limit_delay: 0 };
		assert.equal(rateLimitProblem(on({ locations: [{ ...location, npmpro_rate_limit_mode: "host" }] })), null);
		assert.equal(rateLimitProblem(on({ locations: [{ ...location, npmpro_rate_limit_mode: "off" }] })), null);
		const problem = rateLimitProblem(
			on({ locations: [{ path: "/a" }, { ...location, npmpro_rate_limit_mode: "own" }] }),
		);
		assert.equal(problem.field, "locations[1].npmpro_rate_limit_delay");
		assert.equal(problem.key, "error.rate-limit.location-delay");
		assert.deepEqual(problem.values, { path: "/x", max: 19 });
		const noPath = rateLimitProblem(
			on({ locations: [{ ...location, path: undefined, npmpro_rate_limit_mode: "own" }] }),
		);
		assert.equal(noPath.values.path, "");
	});
});

describe("cleanRateLimit", () => {
	it("stores the normalized list and returns the host", () => {
		const host = { npmpro_rate_limit_exclude: [" 10.0.0.1 ", "10.0.0.1"] };
		assert.equal(cleanRateLimit(host), host);
		assert.deepEqual(host.npmpro_rate_limit_exclude, ["10.0.0.1"]);
		const masked = { npmpro_rate_limit_exclude: ["198.51.100.5/24", "198.51.100.0/24", "203.0.113.7/32"] };
		cleanRateLimit(masked);
		assert.deepEqual(masked.npmpro_rate_limit_exclude, ["198.51.100.0/24", "203.0.113.7"]);
		const untouched = { npmpro_rate_limit_exclude: "null" };
		assert.throws(() => cleanRateLimit(untouched), errs.ValidationError);
		assert.equal(untouched.npmpro_rate_limit_exclude, "null");
	});

	it("throws a ValidationError with the key and the filled English text", () => {
		const host = on({ npmpro_rate_limit_excess: "delay", npmpro_rate_limit_delay: 20 });
		assert.throws(
			() => cleanRateLimit(host),
			(error) => {
				assert.ok(error instanceof errs.ValidationError);
				assert.equal(error.message_i18n, "error.rate-limit.delay");
				assert.deepEqual(error.message_values, { max: 19 });
				assert.equal(error.message, "With Delay after, the delay must be from 1 to the burst minus 1 (19).");
				return true;
			},
		);
	});
});

describe("fix round 1", () => {
	it("does not refuse the values of a disabled location", () => {
		const own = { npmpro_rate_limit_mode: "own", npmpro_rate_limit_excess: "delay", npmpro_rate_limit_delay: 0 };
		for (const flag of [false, 0, "0", "false"]) {
			assert.equal(rateLimitProblem(on({ locations: [{ ...own, npmpro_enabled: flag }] })), null, String(flag));
			assert.equal(
				renderRateLimit("proxy_host", on({ locations: [{ ...own, npmpro_enabled: flag }] })).locations[0],
				null,
			);
		}
		assert.notEqual(rateLimitProblem(on({ locations: [{ ...own, npmpro_enabled: true }] })), null);
		assert.notEqual(rateLimitProblem(on({ locations: [{ ...own, npmpro_enabled: 1 }] })), null);
		assert.notEqual(rateLimitProblem(on({ locations: [{ ...own, npmpro_enabled: null }] })), null);
	});

	it("reads a stored flag as on only for true or 1", () => {
		for (const flag of ["0", "false", "1", "true", 2, "", null]) {
			assert.equal(
				renderRateLimit("proxy_host", { id: 5, npmpro_rate_limit_enabled: flag }).place,
				null,
				String(flag),
			);
			assert.equal(rateLimitSummary({ npmpro_rate_limit_enabled: flag }), null, String(flag));
		}
		for (const flag of ["0", "false"]) {
			const out = renderRateLimit(
				"proxy_host",
				on({ npmpro_rate_limit_dry_run: flag, npmpro_rate_limit_private: flag }),
			);
			assert.equal(out.place.dry_run, false);
			assert.ok(out.zones.includes('"0:1"'));
			assert.ok(!rateLimitSummary(on({ npmpro_rate_limit_dry_run: flag })).includes("dry run"));
		}
		const set = renderRateLimit(
			"proxy_host",
			on({ npmpro_rate_limit_dry_run: 1, npmpro_rate_limit_private: true }),
		);
		assert.equal(set.place.dry_run, true);
		assert.ok(!set.zones.includes('"0:1"'));
	});

	it("renders the delay of an own location", () => {
		const out = renderRateLimit(
			"proxy_host",
			on({
				locations: [
					{
						npmpro_rate_limit_mode: "own",
						npmpro_rate_limit_burst: 10,
						npmpro_rate_limit_excess: "delay",
						npmpro_rate_limit_delay: 4,
					},
				],
			}),
		);
		assert.deepEqual(
			out.locations[0],
			placeOf("npmpro_rl_proxy_5_loc_0", { burst: 10, excess: "delay", delay: 4 }),
		);
		assert.throws(
			() =>
				renderRateLimit(
					"proxy_host",
					on({
						locations: [
							{
								npmpro_rate_limit_mode: "own",
								npmpro_rate_limit_excess: "delay",
								npmpro_rate_limit_delay: 0,
							},
						],
					}),
				),
			ZONE_LOC,
		);
	});

	it("never gives a NaN maximum for a burst that is not an integer", () => {
		const problem = rateLimitProblem(
			on({ npmpro_rate_limit_excess: "delay", npmpro_rate_limit_delay: 1, npmpro_rate_limit_burst: "abc" }),
		);
		assert.deepEqual(problem.values, { max: 0 });
		const location = {
			path: "/x",
			npmpro_rate_limit_mode: "own",
			npmpro_rate_limit_excess: "delay",
			npmpro_rate_limit_burst: 1.5,
		};
		assert.deepEqual(rateLimitProblem(on({ locations: [location] })).values, { path: "/x", max: 0 });
	});
});

describe("renderStreamRateLimit", () => {
	const stream = (extra = {}) => ({ id: 4, npmpro_rate_limit_enabled: true, ...extra });

	it("renders nothing while off", () => {
		assert.deepEqual(renderStreamRateLimit({ id: 4 }), { zones: "", place: null });
		assert.deepEqual(renderStreamRateLimit({ id: 0, npmpro_rate_limit_enabled: false }), {
			zones: "",
			place: null,
		});
	});

	it("renders the zone with the protocol in the key and the default count", () => {
		assert.deepEqual(renderStreamRateLimit(stream()), {
			zones: "# connection limit (Advanced tab)\nlimit_conn_zone $protocol$binary_remote_addr zone=npmpro_rl_stream_4:1m;\n",
			place: { zone: "npmpro_rl_stream_4", connections: 10, dry_run: false },
		});
	});

	it("takes the count and the dry run, also as a stored row holds them", () => {
		assert.deepEqual(
			renderStreamRateLimit(stream({ npmpro_rate_limit_connections: 20, npmpro_rate_limit_dry_run: true })).place,
			{
				zone: "npmpro_rl_stream_4",
				connections: 20,
				dry_run: true,
			},
		);
		assert.equal(
			renderStreamRateLimit({ id: 4, npmpro_rate_limit_enabled: 1, npmpro_rate_limit_connections: "20" }).place
				.connections,
			20,
		);
	});

	it("refuses a bad count and a bad id", () => {
		for (const connections of [0, 100001, 1.5, "x", -1]) {
			assert.throws(
				() => renderStreamRateLimit(stream({ npmpro_rate_limit_connections: connections })),
				BAD_CONNECTIONS,
			);
		}
		for (const id of [0, -1, 1.5, "4", undefined]) {
			assert.throws(() => renderStreamRateLimit(stream({ id })), BAD_STREAM_ID);
		}
	});

	it("summarizes a stream", () => {
		assert.equal(
			rateLimitSummary({ npmpro_rate_limit_enabled: true, npmpro_rate_limit_connections: 20 }),
			"20 connections",
		);
		assert.equal(
			rateLimitSummary({
				npmpro_rate_limit_enabled: true,
				npmpro_rate_limit_connections: 20,
				npmpro_rate_limit_dry_run: true,
			}),
			"20 connections (dry run)",
		);
		assert.equal(rateLimitSummary({ npmpro_rate_limit_enabled: false, npmpro_rate_limit_connections: 20 }), null);
		assert.equal(Object.hasOwn(RATE_LIMIT_TYPES, "stream"), false);
	});
});
