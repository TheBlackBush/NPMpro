import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	EXCESS_MODES,
	excessChanged,
	excessSummary,
	exclusionList,
	LOCATION_MODES,
	locationRateLimitDefaults,
	locationRateLimitErrors,
	locationRateLimitPayload,
	locationRateLimitSummary,
	moreOptionsChanged,
	moreOptionsSummary,
	PRESETS,
	presetFields,
	presetOf,
	presetOpensMoreOptions,
	RATE_LIMIT_FIELDS,
	rateLimitBadge,
	rateLimitCardBadges,
	rateLimitDefaults,
	rateLimitErrors,
	rateLimitPayload,
	STATUSES,
	STREAM_RATE_LIMIT_FIELDS,
	streamLimitCardBadges,
	streamRateLimitDefaults,
	streamRateLimitErrors,
	streamRateLimitPayload,
	UNITS,
} from "./RateLimit.js";
import { createValidations } from "./ValidationRules.js";

const rules = createValidations({
	formatMessage: ({ id }, values) => (values ? `${id} ${JSON.stringify(values)}` : id),
});

const on = (over = {}) => ({ ...rateLimitDefaults({}), npmproRateLimitEnabled: true, ...over });

describe("tables", () => {
	it("lists the ten fields, the presets and the choices", () => {
		assert.equal(RATE_LIMIT_FIELDS.length, 10);
		assert.deepEqual(
			PRESETS.map((p) => p.id),
			["relaxed", "normal", "strict", "api"],
		);
		assert.deepEqual(PRESETS[3].values, { rate: 5, unit: "s", burst: 10, excess: "delay", delay: 5 });
		assert.equal(PRESETS[1].labelId, "rate-limit.preset.normal");
		assert.deepEqual(
			UNITS.map((u) => u.value),
			["s", "m"],
		);
		assert.deepEqual(
			EXCESS_MODES.map((u) => u.value),
			["nodelay", "delay", "delay_all"],
		);
		assert.deepEqual(
			STATUSES.map((u) => u.value),
			[429, 503],
		);
		assert.deepEqual(
			LOCATION_MODES.map((u) => u.value),
			["host", "own", "off"],
		);
		assert.equal(LOCATION_MODES[1].labelId, "rate-limit.location.mode.own");
	});
});

describe("defaults and payload", () => {
	it("gives the ten defaults of an empty object", () => {
		assert.deepEqual(rateLimitDefaults({}), {
			npmproRateLimitEnabled: false,
			npmproRateLimitRate: "10",
			npmproRateLimitUnit: "s",
			npmproRateLimitBurst: "20",
			npmproRateLimitExcess: "nodelay",
			npmproRateLimitDelay: "0",
			npmproRateLimitStatus: "429",
			npmproRateLimitDryRun: false,
			npmproRateLimitExclude: "",
			npmproRateLimitPrivate: false,
		});
	});

	it("reads a full object and round trips", () => {
		const data = {
			npmproRateLimitEnabled: true,
			npmproRateLimitRate: 5,
			npmproRateLimitUnit: "m",
			npmproRateLimitBurst: 10,
			npmproRateLimitExcess: "delay",
			npmproRateLimitDelay: 5,
			npmproRateLimitStatus: 503,
			npmproRateLimitDryRun: true,
			npmproRateLimitExclude: ["203.0.113.7", "2001:db8::/32"],
			npmproRateLimitPrivate: true,
		};
		const values = rateLimitDefaults(data);
		assert.equal(values.npmproRateLimitExclude, "203.0.113.7\n2001:db8::/32");
		assert.equal(values.npmproRateLimitStatus, "503");
		assert.deepEqual(rateLimitPayload(values), data);
	});

	it("splits, trims, drops empty lines and sends the exclusions canonical", () => {
		const payload = rateLimitPayload(on({ npmproRateLimitExclude: "\n 203.0.113.7 \n\n2001:DB8::1\r\n" }));
		assert.deepEqual(payload.npmproRateLimitExclude, ["203.0.113.7", "2001:db8::1"]);
		const repeats = rateLimitPayload(
			on({ npmproRateLimitExclude: "10.0.0.5/24\n10.0.0.0/24\n192.0.2.1/32\n192.0.2.1" }),
		);
		assert.deepEqual(repeats.npmproRateLimitExclude, ["10.0.0.0/24", "192.0.2.1"]);
		assert.deepEqual(exclusionList(" 192.0.2.1/32 \n"), ["192.0.2.1"]);
		assert.deepEqual(rateLimitPayload(on({ npmproRateLimitExclude: "" })).npmproRateLimitExclude, []);
	});

	it("sends a hidden invalid delay as 0 and a hidden valid one as kept", () => {
		for (const enabled of [true, false]) {
			for (const excess of ["nodelay", "delay_all"]) {
				for (const delay of ["-1", "1.5", "2.5", "abc"]) {
					const values = on({
						npmproRateLimitEnabled: enabled,
						npmproRateLimitExcess: excess,
						npmproRateLimitDelay: delay,
					});
					assert.equal(rateLimitPayload(values).npmproRateLimitDelay, 0, `${enabled} ${excess} ${delay}`);
				}
				const kept = on({
					npmproRateLimitEnabled: enabled,
					npmproRateLimitExcess: excess,
					npmproRateLimitDelay: "7",
				});
				assert.equal(rateLimitPayload(kept).npmproRateLimitDelay, 7);
			}
		}
		const shown = on({ npmproRateLimitExcess: "delay", npmproRateLimitBurst: "20", npmproRateLimitDelay: "7" });
		assert.equal(rateLimitPayload(shown).npmproRateLimitDelay, 7);
	});

	it("does the same for a location", () => {
		assert.deepEqual(locationRateLimitDefaults({}), {
			npmproRateLimitMode: "host",
			npmproRateLimitRate: "10",
			npmproRateLimitUnit: "s",
			npmproRateLimitBurst: "20",
			npmproRateLimitExcess: "nodelay",
			npmproRateLimitDelay: "0",
		});
		const location = {
			npmproRateLimitMode: "own",
			npmproRateLimitRate: 2,
			npmproRateLimitUnit: "m",
			npmproRateLimitBurst: 4,
			npmproRateLimitExcess: "delay",
			npmproRateLimitDelay: 2,
		};
		assert.deepEqual(locationRateLimitPayload(locationRateLimitDefaults(location)), location);
	});
});

describe("presets", () => {
	it("recognises each preset", () => {
		for (const preset of PRESETS) {
			assert.equal(presetOf(preset.values), preset.id);
		}
	});

	it("ignores the delay without Delay after", () => {
		assert.equal(presetOf({ rate: 10, unit: "s", burst: 20, excess: "nodelay", delay: 7 }), "normal");
	});

	it("is custom when a value differs", () => {
		assert.equal(presetOf({ rate: 5, unit: "s", burst: 10, excess: "delay", delay: 4 }), "custom");
		assert.equal(presetOf({ rate: 10, unit: "m", burst: 20, excess: "nodelay", delay: 0 }), "custom");
	});

	it("compares form text", () => {
		assert.equal(presetOf({ rate: "10", unit: "s", burst: "20", excess: "nodelay", delay: "0" }), "normal");
	});

	it("gives the form text of a preset under a base", () => {
		assert.deepEqual(presetFields("api", "locations.0."), {
			"locations.0.npmproRateLimitRate": "5",
			"locations.0.npmproRateLimitUnit": "s",
			"locations.0.npmproRateLimitBurst": "10",
			"locations.0.npmproRateLimitExcess": "delay",
			"locations.0.npmproRateLimitDelay": "5",
		});
		assert.equal(presetFields("strict").npmproRateLimitRate, "2");
		assert.deepEqual(presetFields("custom"), {});
	});
});

describe("errors", () => {
	it("checks the exclusions while off, not the delay relation to the burst (D24)", () => {
		const off = rateLimitDefaults({});
		assert.deepEqual(
			rateLimitErrors(rules, { ...off, npmproRateLimitExcess: "delay", npmproRateLimitDelay: "0" }),
			{},
		);
		const errors = rateLimitErrors(rules, { ...off, npmproRateLimitExclude: "300.0.0.1" });
		assert.deepEqual(Object.keys(errors), ["npmproRateLimitExclude"]);
		assert.equal(errors.npmproRateLimitExclude, 'error.rate-limit.exclude {"entry":"300.0.0.1"}');
	});

	it("accepts the defaults while on", () => {
		assert.deepEqual(rateLimitErrors(rules, on()), {});
	});

	it("refuses a rate that is not 1 to 10000", () => {
		for (const bad of ["0", "1.5", "", "10001", "-1"]) {
			assert.ok(rateLimitErrors(rules, on({ npmproRateLimitRate: bad })).npmproRateLimitRate, bad);
		}
		assert.deepEqual(rateLimitErrors(rules, on({ npmproRateLimitRate: "10000" })), {});
	});

	it("refuses a burst that is not 0 to 10000", () => {
		assert.ok(rateLimitErrors(rules, on({ npmproRateLimitBurst: "10001" })).npmproRateLimitBurst);
		assert.deepEqual(rateLimitErrors(rules, on({ npmproRateLimitBurst: "0" })), {});
	});

	it("checks the delay only with Delay after", () => {
		const delay = { npmproRateLimitExcess: "delay", npmproRateLimitBurst: "10" };
		const bad = rateLimitErrors(rules, on({ ...delay, npmproRateLimitDelay: "10" }));
		assert.equal(bad.npmproRateLimitDelay, 'error.rate-limit.delay {"max":9}');
		assert.ok(rateLimitErrors(rules, on({ ...delay, npmproRateLimitDelay: "0" })).npmproRateLimitDelay);
		assert.ok(rateLimitErrors(rules, on({ ...delay, npmproRateLimitDelay: "" })).npmproRateLimitDelay);
		assert.deepEqual(rateLimitErrors(rules, on({ ...delay, npmproRateLimitDelay: "9" })), {});
		for (const excess of ["nodelay", "delay_all"]) {
			const ok = on({ npmproRateLimitExcess: excess, npmproRateLimitDelay: "99" });
			assert.deepEqual(rateLimitErrors(rules, ok), {}, excess);
		}
	});

	it("names the bad exclusion", () => {
		const errors = rateLimitErrors(rules, on({ npmproRateLimitExclude: "10.0.0.1\n300.0.0.1" }));
		assert.ok(errors.npmproRateLimitExclude.includes("300.0.0.1"));
		const long = rateLimitErrors(rules, on({ npmproRateLimitExclude: `${"1".repeat(44)}` }));
		assert.ok(long.npmproRateLimitExclude);
	});

	it("limits the exclusions to 100 distinct entries", () => {
		const lines = (count) => Array.from({ length: count }, (_v, i) => `10.0.${Math.floor(i / 250)}.${i % 250}`);
		const over = rateLimitErrors(rules, on({ npmproRateLimitExclude: lines(101).join("\n") }));
		assert.equal(over.npmproRateLimitExclude, 'error.rate-limit.exclude-list {"max":100}');
		const repeats = [...lines(100), ...lines(1).map((l) => l.toUpperCase())].join("\n");
		assert.deepEqual(rateLimitErrors(rules, on({ npmproRateLimitExclude: repeats })), {});
		const upper = ["2001:DB8::1", "2001:db8::1"].join("\n");
		assert.deepEqual(rateLimitErrors(rules, on({ npmproRateLimitExclude: upper })), {});
	});
});

describe("ranges in every state", () => {
	it("refuses a rate or burst out of range while the limit is off", () => {
		const off = rateLimitDefaults({});
		for (const bad of ["", "0", "10001", "1.5"]) {
			assert.ok(rateLimitErrors(rules, { ...off, npmproRateLimitRate: bad }).npmproRateLimitRate, bad);
		}
		assert.ok(rateLimitErrors(rules, { ...off, npmproRateLimitBurst: "10001" }).npmproRateLimitBurst);
		assert.deepEqual(rateLimitErrors(rules, { ...off, npmproRateLimitBurst: "0" }), {});
	});
});

describe("canonical exclusions", () => {
	const hundred = Array.from({ length: 100 }, (_v, i) => `10.${Math.floor(i / 250)}.${i % 250}.0/24`);
	it("counts networks, not spellings", () => {
		const text = [...hundred, "10.0.0.5/24", "10.0.1.0/24", "10.0.2.9/24"].join("\n");
		assert.deepEqual(rateLimitErrors(rules, on({ npmproRateLimitExclude: text })), {});
		const bare = ["192.0.2.1", "192.0.2.1/32"];
		assert.deepEqual(
			rateLimitErrors(rules, on({ npmproRateLimitExclude: [...hundred.slice(1), ...bare].join("\n") })),
			{},
		);
		const over = [...hundred, "192.0.2.1"].join("\n");
		assert.ok(rateLimitErrors(rules, on({ npmproRateLimitExclude: over })).npmproRateLimitExclude);
	});

	it("measures the canonical entry", () => {
		const long = "0000:0000:0000:0000:0000:ffff:255.255.255.255";
		assert.equal(long.length, 45);
		const longer = "0000:0000:0000:0000:0000:ffff:255.255.255.255/128";
		assert.deepEqual(rateLimitErrors(rules, on({ npmproRateLimitExclude: longer })), {});
	});

	it("names a bad entry as the backend does", () => {
		const errors = rateLimitErrors(rules, on({ npmproRateLimitExclude: " 300.0.0.1 " }));
		assert.equal(errors.npmproRateLimitExclude, 'error.rate-limit.exclude {"entry":"300.0.0.1"}');
	});
});

describe("location errors", () => {
	it("skips a switched-off location", () => {
		const row = {
			...locationRateLimitDefaults({}),
			npmproEnabled: false,
			npmproRateLimitMode: "own",
			npmproRateLimitExcess: "delay",
			npmproRateLimitBurst: "10",
			npmproRateLimitDelay: "0",
		};
		assert.deepEqual(locationRateLimitErrors(rules, true, row), {});
		assert.ok(locationRateLimitErrors(rules, true, { ...row, npmproEnabled: true }).npmproRateLimitDelay);
		assert.ok(locationRateLimitErrors(rules, true, { ...row, npmproEnabled: undefined }).npmproRateLimitDelay);
	});

	const row = { ...locationRateLimitDefaults({}), npmproRateLimitMode: "own" };
	it("checks the ranges of an own limit only", () => {
		const bad = { ...row, npmproRateLimitRate: "0", npmproRateLimitBurst: "10001" };
		assert.deepEqual(Object.keys(locationRateLimitErrors(rules, true, bad)), [
			"npmproRateLimitRate",
			"npmproRateLimitBurst",
		]);
		assert.deepEqual(Object.keys(locationRateLimitErrors(rules, false, bad)), [
			"npmproRateLimitRate",
			"npmproRateLimitBurst",
		]);
		assert.deepEqual(locationRateLimitErrors(rules, true, { ...bad, npmproRateLimitMode: "host" }), {});
		assert.deepEqual(locationRateLimitErrors(rules, true, { ...bad, npmproRateLimitMode: "off" }), {});
	});

	it("checks the delay of an own limit", () => {
		const bad = { ...row, npmproRateLimitExcess: "delay", npmproRateLimitBurst: "5", npmproRateLimitDelay: "5" };
		assert.equal(
			locationRateLimitErrors(rules, true, bad).npmproRateLimitDelay,
			'error.rate-limit.delay {"max":4}',
		);
		assert.deepEqual(locationRateLimitErrors(rules, true, row), {});
	});
});

describe("location rows in every state", () => {
	const own = { ...locationRateLimitDefaults({}), npmproRateLimitMode: "own" };

	it("checks the ranges of an own row whatever the host state or the enabled flag", () => {
		const bad = { ...own, npmproRateLimitRate: "0" };
		assert.ok(locationRateLimitErrors(rules, false, bad).npmproRateLimitRate);
		const disabled = { ...own, npmproEnabled: false, npmproRateLimitBurst: "99999" };
		assert.ok(locationRateLimitErrors(rules, true, disabled).npmproRateLimitBurst);
		assert.ok(locationRateLimitErrors(rules, false, disabled).npmproRateLimitBurst);
	});

	it("checks the delay relation only for an enabled own row under a host that is on", () => {
		const delay = { ...own, npmproRateLimitExcess: "delay", npmproRateLimitBurst: "5", npmproRateLimitDelay: "5" };
		assert.deepEqual(locationRateLimitErrors(rules, false, delay), {});
		assert.deepEqual(locationRateLimitErrors(rules, true, { ...delay, npmproEnabled: false }), {});
		assert.ok(locationRateLimitErrors(rules, true, delay).npmproRateLimitDelay);
	});

	it("sends the defaults for an invalid hidden value of a host or off row", () => {
		for (const mode of ["host", "off"]) {
			for (const bad of ["", "abc"]) {
				const row = {
					...own,
					npmproRateLimitMode: mode,
					npmproRateLimitRate: bad,
					npmproRateLimitBurst: bad,
					npmproRateLimitDelay: bad,
				};
				const payload = locationRateLimitPayload(row);
				assert.equal(payload.npmproRateLimitRate, 10, mode + bad);
				assert.equal(payload.npmproRateLimitBurst, 20, mode + bad);
				assert.equal(payload.npmproRateLimitDelay, 0, mode + bad);
			}
		}
		for (const bad of ["0", "10001", "1.5"]) {
			assert.equal(
				locationRateLimitPayload({ ...own, npmproRateLimitMode: "host", npmproRateLimitRate: bad })
					.npmproRateLimitRate,
				10,
				bad,
			);
		}
		assert.equal(
			locationRateLimitPayload({ ...own, npmproRateLimitMode: "host", npmproRateLimitDelay: "10001" })
				.npmproRateLimitDelay,
			0,
		);
	});

	it("keeps a valid hidden value", () => {
		const row = {
			...own,
			npmproRateLimitMode: "off",
			npmproRateLimitRate: "7",
			npmproRateLimitBurst: "0",
			npmproRateLimitDelay: "3",
		};
		const payload = locationRateLimitPayload(row);
		assert.deepEqual(
			[payload.npmproRateLimitRate, payload.npmproRateLimitBurst, payload.npmproRateLimitDelay],
			[7, 0, 3],
		);
	});

	it("sends a delay of 0 for an own row whose delay is not in use and not valid", () => {
		const row = { ...own, npmproRateLimitExcess: "nodelay", npmproRateLimitDelay: "abc" };
		assert.equal(locationRateLimitPayload(row).npmproRateLimitDelay, 0);
	});
});

describe("delay range when the relation is not checked", () => {
	it("refuses a delay that is not a number while the host limit is off", () => {
		const off = { ...rateLimitDefaults({}), npmproRateLimitExcess: "delay" };
		assert.ok(rateLimitErrors(rules, { ...off, npmproRateLimitDelay: "abc" }).npmproRateLimitDelay);
		assert.ok(rateLimitErrors(rules, { ...off, npmproRateLimitDelay: "10001" }).npmproRateLimitDelay);
		assert.deepEqual(rateLimitErrors(rules, { ...off, npmproRateLimitDelay: "0" }), {});
	});

	it("refuses it for an own row of a disabled location", () => {
		const row = {
			...locationRateLimitDefaults({}),
			npmproEnabled: false,
			npmproRateLimitMode: "own",
			npmproRateLimitExcess: "delay",
			npmproRateLimitDelay: "abc",
		};
		assert.ok(locationRateLimitErrors(rules, true, row).npmproRateLimitDelay);
		assert.deepEqual(locationRateLimitErrors(rules, true, { ...row, npmproRateLimitDelay: "0" }), {});
	});
});

describe("badge and summary", () => {
	it("has no badge while off", () => {
		assert.equal(rateLimitBadge({ npmproRateLimitEnabled: false }), null);
		assert.equal(rateLimitBadge({}), null);
	});

	it("describes the limit", () => {
		const host = {
			npmproRateLimitEnabled: true,
			npmproRateLimitRate: 10,
			npmproRateLimitUnit: "s",
			npmproRateLimitBurst: 20,
			npmproRateLimitDryRun: false,
		};
		assert.deepEqual(rateLimitBadge(host), {
			textId: "rate-limit.badge.per-second",
			titleId: "rate-limit.badge.title",
			values: { rate: 10, burst: 20 },
			dryRun: false,
		});
		const minute = rateLimitBadge({ ...host, npmproRateLimitUnit: "m", npmproRateLimitDryRun: true });
		assert.equal(minute.textId, "rate-limit.badge.per-minute");
		assert.equal(minute.dryRun, true);
	});

	it("summarises a location", () => {
		assert.deepEqual(locationRateLimitSummary({ npmproRateLimitMode: "host" }), {
			id: "rate-limit.location.summary.host",
		});
		assert.deepEqual(locationRateLimitSummary({ npmproRateLimitMode: "off" }), {
			id: "rate-limit.location.summary.off",
		});
		assert.deepEqual(
			locationRateLimitSummary({
				npmproRateLimitMode: "own",
				npmproRateLimitRate: "3",
				npmproRateLimitUnit: "m",
			}),
			{ id: "rate-limit.location.summary.own", values: { rate: "3", unit: "r/m" } },
		);
	});
});

describe("stream connection limit", () => {
	const stored = { npmproRateLimitEnabled: true, npmproRateLimitConnections: 25, npmproRateLimitDryRun: true };

	it("names its three fields", () => {
		assert.deepEqual(STREAM_RATE_LIMIT_FIELDS, [
			"npmproRateLimitEnabled",
			"npmproRateLimitConnections",
			"npmproRateLimitDryRun",
		]);
	});

	it("starts off with 10 connections, a stored limit as form text", () => {
		assert.deepEqual(streamRateLimitDefaults({}), {
			npmproRateLimitEnabled: false,
			npmproRateLimitConnections: "10",
			npmproRateLimitDryRun: false,
		});
		assert.deepEqual(streamRateLimitDefaults(stored), {
			npmproRateLimitEnabled: true,
			npmproRateLimitConnections: "25",
			npmproRateLimitDryRun: true,
		});
	});

	it("sends numbers, and the default for a hidden bad value", () => {
		assert.deepEqual(streamRateLimitPayload(streamRateLimitDefaults(stored)), stored);
		const bad = { ...streamRateLimitDefaults(stored), npmproRateLimitConnections: "abc" };
		assert.equal(streamRateLimitPayload(bad).npmproRateLimitConnections, 10);
		assert.equal(streamRateLimitPayload({ ...bad, npmproRateLimitConnections: "7" }).npmproRateLimitConnections, 7);
	});

	it("checks 1 to 100000 whatever the state", () => {
		const check = (value, over = {}) =>
			streamRateLimitErrors(rules, { npmproRateLimitEnabled: true, npmproRateLimitConnections: value, ...over });
		assert.deepEqual(check("1"), {});
		assert.deepEqual(check("100000"), {});
		for (const bad of ["", "0", "100001", "x", "1.5"]) {
			assert.ok(check(bad).npmproRateLimitConnections, bad);
			assert.ok(check(bad, { npmproRateLimitEnabled: false }).npmproRateLimitConnections, `off ${bad}`);
		}
	});

	it("shows a connections badge while on, with the dry run flag", () => {
		assert.equal(rateLimitBadge({ npmproRateLimitEnabled: false, npmproRateLimitConnections: 10 }), null);
		assert.deepEqual(rateLimitBadge(stored), {
			textId: "rate-limit.badge.connections",
			titleId: "rate-limit.badge.connections-title",
			values: { connections: 25 },
			dryRun: true,
		});
	});
});

const OFF_BADGE = { key: "state", variant: "outline", parts: [{ id: "rate-limit.card.off" }] };
const ON_BADGE = { key: "state", variant: "secondary", parts: [{ id: "rate-limit.card.on" }] };
const DRY_RUN_BADGE = { key: "dry-run", variant: "outline", parts: [{ id: "rate-limit.badge.dry-run" }] };

describe("card badges", () => {
	it("shows only Off while the limit is off", () => {
		assert.deepEqual(rateLimitCardBadges(rateLimitDefaults({})), [OFF_BADGE]);
		assert.deepEqual(streamLimitCardBadges(streamRateLimitDefaults({})), [OFF_BADGE]);
	});

	it("shows On, the rate with its burst, the status and the dry run while on", () => {
		assert.deepEqual(rateLimitCardBadges(on({ npmproRateLimitDryRun: true })), [
			ON_BADGE,
			{
				key: "rate",
				variant: "secondary",
				parts: [
					{ id: "rate-limit.badge.per-second", values: { rate: "10", burst: "20" } },
					{ id: "rate-limit.badge.burst", values: { burst: "20" } },
				],
			},
			{ key: "status", variant: "outline", parts: [{ text: "429" }] },
			DRY_RUN_BADGE,
		]);
	});

	it("uses the per minute text and the 503 status, without a dry run badge", () => {
		const badges = rateLimitCardBadges(
			on({ npmproRateLimitUnit: "m", npmproRateLimitRate: "30", npmproRateLimitStatus: "503" }),
		);
		assert.equal(badges.length, 3);
		assert.deepEqual(badges[1].parts[0], {
			id: "rate-limit.badge.per-minute",
			values: { rate: "30", burst: "20" },
		});
		assert.deepEqual(badges[2].parts, [{ text: "503" }]);
	});

	it("shows On, the connections and the dry run of a stream", () => {
		const stream = {
			...streamRateLimitDefaults({}),
			npmproRateLimitEnabled: true,
			npmproRateLimitConnections: "20",
			npmproRateLimitDryRun: true,
		};
		assert.deepEqual(streamLimitCardBadges(stream), [
			ON_BADGE,
			{
				key: "connections",
				variant: "secondary",
				parts: [{ id: "rate-limit.badge.connections", values: { connections: "20" } }],
			},
			DRY_RUN_BADGE,
		]);
		assert.deepEqual(streamLimitCardBadges({ ...stream, npmproRateLimitDryRun: false }).length, 2);
	});
});

describe("More options", () => {
	it("sums up the defaults as status, excess and no exclusions", () => {
		assert.deepEqual(moreOptionsSummary(on()), [
			{ id: "rate-limit.more.status", values: { status: "429" } },
			{ id: "rate-limit.more.excess.nodelay" },
			{ id: "rate-limit.more.exclusions", values: { count: 0 } },
		]);
	});

	it("counts the exclusions as saved and adds dry run and private when on", () => {
		const values = on({
			npmproRateLimitExcess: "delay",
			npmproRateLimitDelay: "5",
			npmproRateLimitStatus: "503",
			npmproRateLimitDryRun: true,
			npmproRateLimitExclude: "203.0.113.7\n\n 2001:DB8::1 \n2001:db8::1",
			npmproRateLimitPrivate: true,
		});
		assert.deepEqual(moreOptionsSummary(values), [
			{ id: "rate-limit.more.status", values: { status: "503" } },
			{ id: "rate-limit.more.excess.delay", values: { delay: "5" } },
			{ id: "rate-limit.more.exclusions", values: { count: 2 } },
			{ id: "rate-limit.more.dry-run" },
			{ id: "rate-limit.more.private" },
		]);
	});

	it("names each excess mode", () => {
		assert.deepEqual(excessSummary({ npmproRateLimitExcess: "delay_all", npmproRateLimitDelay: "3" }), {
			id: "rate-limit.more.excess.delay-all",
		});
		assert.deepEqual(excessSummary(locationRateLimitDefaults({})), { id: "rate-limit.more.excess.nodelay" });
	});

	it("is unchanged at the defaults, also with blank exclusion lines or a delay kept with Serve at once", () => {
		assert.equal(moreOptionsChanged(rateLimitDefaults({})), false);
		assert.equal(moreOptionsChanged(on()), false);
		assert.equal(moreOptionsChanged(on({ npmproRateLimitExclude: "\n  \n" })), false);
		assert.equal(moreOptionsChanged(on({ npmproRateLimitDelay: "5" })), false);
		// a stored host: the API's numbers become form text
		assert.equal(
			moreOptionsChanged(rateLimitDefaults({ npmproRateLimitStatus: 429, npmproRateLimitExclude: [] })),
			false,
		);
	});

	it("is changed by any value other than the default", () => {
		for (const over of [
			{ npmproRateLimitExcess: "delay" },
			{ npmproRateLimitExcess: "delay_all" },
			{ npmproRateLimitStatus: "503" },
			{ npmproRateLimitDryRun: true },
			{ npmproRateLimitExclude: "203.0.113.7" },
			{ npmproRateLimitPrivate: true },
		]) {
			assert.equal(moreOptionsChanged(on(over)), true, JSON.stringify(over));
		}
		// a limit that is off counts too: a saved host keeps its values while off
		assert.equal(moreOptionsChanged(rateLimitDefaults({ npmproRateLimitPrivate: true })), true);
	});

	it("looks only at the excess of a location", () => {
		assert.equal(excessChanged(locationRateLimitDefaults({})), false);
		assert.equal(excessChanged(locationRateLimitDefaults({ npmproRateLimitExcess: "delay" })), true);
	});

	it("opens for a preset that sets a value other than the default (API)", () => {
		assert.deepEqual(
			PRESETS.filter((preset) => presetOpensMoreOptions(preset.id)).map((preset) => preset.id),
			["api"],
		);
		assert.equal(presetOpensMoreOptions("custom"), false);
	});
});
