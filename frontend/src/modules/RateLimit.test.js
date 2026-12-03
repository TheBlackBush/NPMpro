import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	EXCESS_MODES,
	LOCATION_MODES,
	locationRateLimitDefaults,
	locationRateLimitErrors,
	locationRateLimitPayload,
	locationRateLimitSummary,
	PRESETS,
	presetFields,
	presetOf,
	RATE_LIMIT_FIELDS,
	rateLimitBadge,
	rateLimitDefaults,
	rateLimitErrors,
	rateLimitPayload,
	STATUSES,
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

	it("splits, trims and drops empty exclusion lines without changing the entries", () => {
		const payload = rateLimitPayload(on({ npmproRateLimitExclude: "\n 203.0.113.7 \n\n2001:DB8::1\r\n" }));
		assert.deepEqual(payload.npmproRateLimitExclude, ["203.0.113.7", "2001:DB8::1"]);
		assert.deepEqual(rateLimitPayload(on({ npmproRateLimitExclude: "" })).npmproRateLimitExclude, []);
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
	it("checks only the exclusions while off (D24)", () => {
		const off = rateLimitDefaults({});
		assert.deepEqual(rateLimitErrors(rules, { ...off, npmproRateLimitRate: "0", npmproRateLimitBurst: "x" }), {});
		const errors = rateLimitErrors(rules, { ...off, npmproRateLimitExclude: "300.0.0.1" });
		assert.deepEqual(Object.keys(errors), ["npmproRateLimitExclude"]);
		assert.match(errors.npmproRateLimitExclude, /error\.rate-limit\.exclude .*300\.0\.0\.1/u);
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
		assert.match(errors.npmproRateLimitExclude, /300\.0\.0\.1/u);
		const long = rateLimitErrors(rules, on({ npmproRateLimitExclude: `${"1".repeat(44)}` }));
		assert.ok(long.npmproRateLimitExclude);
	});

	it("limits the exclusions to 100 distinct entries", () => {
		const lines = (count) => Array.from({ length: count }, (_v, i) => `10.0.${Math.floor(i / 250)}.${i % 250}`);
		const over = rateLimitErrors(rules, on({ npmproRateLimitExclude: lines(101).join("\n") }));
		assert.equal(over.npmproRateLimitExclude, 'rate-limit.error.exclude-count {"max":100}');
		const repeats = [...lines(100), ...lines(1).map((l) => l.toUpperCase())].join("\n");
		assert.deepEqual(rateLimitErrors(rules, on({ npmproRateLimitExclude: repeats })), {});
		const upper = ["2001:DB8::1", "2001:db8::1"].join("\n");
		assert.deepEqual(rateLimitErrors(rules, on({ npmproRateLimitExclude: upper })), {});
	});
});

describe("location errors", () => {
	const row = { ...locationRateLimitDefaults({}), npmproRateLimitMode: "own" };
	it("checks only an own limit under a host that is on", () => {
		const bad = { ...row, npmproRateLimitRate: "0", npmproRateLimitBurst: "10001" };
		assert.deepEqual(Object.keys(locationRateLimitErrors(rules, true, bad)), [
			"npmproRateLimitRate",
			"npmproRateLimitBurst",
		]);
		assert.deepEqual(locationRateLimitErrors(rules, false, bad), {});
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
