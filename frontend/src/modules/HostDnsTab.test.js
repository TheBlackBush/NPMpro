import assert from "node:assert/strict";
import { describe, it } from "node:test";
import en from "../../translations/ui/en.json" with { type: "json" };
import { ticksOf, wantedFromForm, withChange, withoutTick, withTick } from "./HostDnsRecords.js";
import { DNS_TAB, dropsOnSave, leftOverRows, summaryOf, tabRows } from "./HostDnsTab.js";

const rights = { canTick: true, readOnly: false, ipv6Address: null, hostDisabled: false };
const result = (name, state, extra = {}) => ({ name, state, ipv4: { found: [] }, ipv6: { found: [] }, ...extra });
const plan = (name, extra = {}) => ({
	name,
	available: true,
	reason: null,
	message: null,
	coveredBy: null,
	zone: "example.com",
	providerLabel: "Cloudflare",
	address: "203.0.113.7",
	ipv6Address: null,
	ttl: 300,
	proxiedAllowed: true,
	existing: null,
	...extra,
});

describe("DNS_TAB", () => {
	it("is the dns tab with the record field", () => {
		assert.equal(DNS_TAB.id, "dns");
		assert.equal(DNS_TAB.labelId, "host-dns.tab");
		assert.deepEqual(DNS_TAB.fields, ["npmproDnsRecords"]);
		assert.ok(Object.isFrozen(DNS_TAB));
	});
});

describe("tabRows", () => {
	it("gives one row per name in form order, the ticked one with its entry", () => {
		const rows = tabRows({
			names: ["b.example.com", "a.example.com", "B.example.com"],
			check: { names: [result("a.example.com", "here"), result("b.example.com", "none")] },
			plan: { names: [plan("a.example.com"), plan("b.example.com")] },
			records: [],
			ticks: [{ name: "a.example.com", proxied: false, ipv6: false }],
			rights,
		});
		assert.deepEqual(
			rows.map((row) => row.name),
			["b.example.com", "a.example.com"],
		);
		assert.equal(rows[0].entry, undefined);
		assert.equal(rows[1].entry.name, "a.example.com");
		assert.equal(rows[0].line.state, "none");
		assert.equal(rows[1].line.state, "here");
		assert.equal(rows[0].row.tickable, true);
		assert.deepEqual(rows[0].actions, []);
	});

	it("has no line for a name without a check, and copes with no plan", () => {
		const [row] = tabRows({ names: ["a.example.com"], records: [], ticks: [], rights });
		assert.equal(row.line, null);
		assert.equal(row.row.tickable, false);
		assert.deepEqual(tabRows({ names: undefined, records: [], ticks: [], rights }), []);
	});

	it("offers adopt and leave for an existing record, leave only when adopting is not allowed", () => {
		const found = [{ type: "A", values: ["1.2.3.4"] }];
		const make = (adoptAllowed) =>
			tabRows({
				names: ["a.example.com"],
				records: [{ name: "a.example.com", state: "exists", adoptAllowed, found }],
				ticks: [],
				rights,
			})[0];
		assert.deepEqual(make(true).actions, ["adopt", "leave"]);
		assert.deepEqual(make(false).actions, ["leave"]);
	});

	it("offers remove for an orphan of a present name and nothing in a View window", () => {
		const records = [{ name: "a.example.com", state: "orphan" }];
		assert.deepEqual(tabRows({ names: ["a.example.com"], records, ticks: [], rights })[0].actions, ["remove"]);
		const view = { ...rights, readOnly: true };
		assert.deepEqual(tabRows({ names: ["a.example.com"], records, ticks: [], rights: view })[0].actions, []);
	});

	it("puts keep-updated first only for a name the caller passes it for", () => {
		const keepUpdated = new Map([["a.example.com", { name: "a.example.com" }]]);
		const records = [{ name: "a.example.com", state: "orphan" }];
		const rows = tabRows({ names: ["A.example.com", "b.example.com"], records, ticks: [], rights, keepUpdated });
		assert.deepEqual(rows[0].actions, ["keep-updated", "remove"]);
		assert.deepEqual(rows[1].actions, []);
	});

	it("leaves keep-updated out in a View window", () => {
		const keepUpdated = new Map([["a.example.com", { name: "a.example.com" }]]);
		const [row] = tabRows({
			names: ["a.example.com"],
			records: [],
			ticks: [],
			rights: { ...rights, readOnly: true },
			keepUpdated,
		});
		assert.deepEqual(row.actions, []);
	});
});

describe("tabRows plan values", () => {
	it("takes the host disabled flag and the IPv6 address from the plan, else from the rights", () => {
		const names = ["a.example.com"];
		const disabled = tabRows({
			names,
			plan: { hostDisabled: true, names: [plan("a.example.com")] },
			rights,
			ticks: [],
		});
		assert.equal(disabled[0].row.blocked.id, "error.host-dns-host-disabled");
		assert.equal(disabled[0].row.tickable, false);
		const viaRights = tabRows({
			names,
			plan: { names: [plan("a.example.com")] },
			rights: { ...rights, ipv6Address: "2001:db8::1", hostDisabled: false },
			ticks: [],
		});
		assert.equal(viaRights[0].row.showIpv6, true);
		const viaPlan = tabRows({
			names,
			plan: { ipv6Address: "2001:db8::2", names: [plan("a.example.com")] },
			rights,
			ticks: [],
		});
		assert.equal(viaPlan[0].row.showIpv6, true);
		const hostOff = tabRows({
			names,
			plan: { names: [plan("a.example.com")] },
			rights: { ...rights, hostDisabled: true },
			ticks: [],
		});
		assert.equal(hostOff[0].row.tickable, false);
	});
});

describe("tabRows without parts", () => {
	it("copes with a plan without names and with no records or ticks", () => {
		const [row] = tabRows({ names: ["a.example.com"], plan: {}, rights: { canTick: true, readOnly: false } });
		assert.equal(row.entry, undefined);
		assert.equal(row.row.tickable, false);
	});
});

describe("leftOverRows", () => {
	it("lists the orphans of names the host no longer has, not the ones it has", () => {
		const records = [
			{ name: "gone.example.com", state: "orphan" },
			{ name: "gone2.example.com", state: "ok" },
			{ name: "A.example.com", state: "orphan" },
		];
		assert.deepEqual(leftOverRows(records, ["a.example.com"]), [records[0]]);
		assert.deepEqual(leftOverRows(undefined, undefined), []);
		assert.deepEqual(leftOverRows([records[0]], undefined), [records[0]]);
	});

	it("keeps an orphan out of tabRows", () => {
		const rows = tabRows({
			names: ["a.example.com"],
			records: [{ name: "gone.example.com", state: "orphan" }],
			ticks: [],
			rights,
		});
		assert.deepEqual(
			rows.map((row) => row.name),
			["a.example.com"],
		);
	});
});

describe("summaryOf", () => {
	it("counts the states worst first and the names not checked", () => {
		const check = {
			names: [
				result("a.example.com", "here"),
				result("b.example.com", "elsewhere"),
				result("c.example.com", "none"),
				result("d.example.com", "skipped"),
			],
		};
		const summary = summaryOf(
			["a.example.com", "b.example.com", "c.example.com", "d.example.com", "e.example.com"],
			check,
		);
		assert.deepEqual(summary.counts, [
			{ state: "none", count: 1 },
			{ state: "elsewhere", count: 1 },
			{ state: "here", count: 1 },
		]);
		assert.equal(summary.unchecked, 2);
		assert.equal(summary.changed, true);
		assert.equal(summary.checked, true);
	});

	it("says names changed after a name was added or removed, not otherwise", () => {
		const check = { names: [result("a.example.com", "here")] };
		assert.equal(summaryOf(["a.example.com"], check).changed, false);
		assert.equal(summaryOf(["a.example.com", "b.example.com"], check).changed, true);
		assert.equal(summaryOf([], check).changed, true);
	});

	it("is not checked, nothing changed, for a host without a check", () => {
		assert.deepEqual(summaryOf(["a.example.com", "A.example.com"], undefined), {
			counts: [],
			unchecked: 1,
			changed: false,
			checked: false,
		});
		assert.equal(summaryOf(undefined, undefined).unchecked, 0);
	});
});

describe("the payload wantedFromForm builds from the ticks the tab sets", () => {
	const names = ["a.example.com", "b.example.com"];
	it("pins the payload of a tick, an untick of a stored row, and the AAAA and proxied options", () => {
		let ticks = withTick([], "a.example.com");
		ticks = withTick(ticks, "b.example.com");
		ticks = withChange(ticks, { ...ticks[0], proxied: true, reachConfirmed: true });
		ticks = withChange(ticks, { ...ticks[1], ipv6: true });
		assert.deepEqual(wantedFromForm({ domainNames: names, npmproDnsRecords: ticks }), [
			{ name: "a.example.com", proxied: true, reachConfirmed: true },
			{ name: "b.example.com", ipv6: true },
		]);
		// a stored row's untick leaves the field as an empty list for the one name, not a missing field
		const stored = [
			{ name: "a.example.com", ipv6: false },
			{ name: "b.example.com", ipv6: true },
		];
		const rest = withoutTick(stored, "a.example.com");
		assert.deepEqual(wantedFromForm({ domainNames: names, npmproDnsRecords: rest }), [
			{ name: "b.example.com", ipv6: true },
		]);
		assert.deepEqual(
			wantedFromForm({ domainNames: names, npmproDnsRecords: withoutTick(rest, "b.example.com") }),
			[],
		);
	});

	it("shows a name edited on Details in the tab at once, with names changed", () => {
		const check = { names: [result("a.example.com", "here")] };
		const edited = ["a.example.com", "new.example.com"];
		const rows = tabRows({ names: edited, check, records: [], ticks: [], rights });
		assert.deepEqual(
			rows.map((row) => row.name),
			edited,
		);
		assert.equal(rows[1].line, null);
		const summary = summaryOf(edited, check);
		assert.equal(summary.changed, true);
		assert.equal(summary.unchecked, 1);
	});
});

describe("dropsOnSave", () => {
	const created = (name) => ({ name, state: "ok", origin: "created" });
	it("is true for a created record whose box is unticked", () => {
		assert.equal(dropsOnSave([created("a.example.com")], []), true);
	});
	it("is true for a created record of a name removed from the form (the server releases it)", () => {
		const records = [created("a.example.com"), created("gone.example.com")];
		const ticks = ticksOf(records, ["a.example.com"]);
		assert.equal(dropsOnSave(records, ticks), true);
	});
	it("is false while every created record is ticked, for adopted records and in a View window", () => {
		const records = [created("a.example.com")];
		assert.equal(dropsOnSave(records, ticksOf(records, ["a.example.com"])), false);
		assert.equal(dropsOnSave([{ name: "a.example.com", state: "ok", origin: "adopted" }], []), false);
		assert.equal(dropsOnSave(records, [], [], true), false);
		assert.equal(dropsOnSave(undefined, undefined), false);
	});
});

describe("a row of another owner", () => {
	const other = { name: "a.example.com", state: "ok", origin: "created", reason: "host-dns.other-owner" };
	const names = ["A.example.com"];
	it("is never said to be deleted while the host has its name, whatever the ticks", () => {
		assert.equal(dropsOnSave([other], [], names), false);
		assert.equal(dropsOnSave([other], [{ name: "a.example.com", mode: "wildcard" }], names), false);
		assert.equal(dropsOnSave([other], ticksOf([other], names), names), false);
	});
	it("is deleted when its name leaves the host, also with its tick still in the form", () => {
		assert.equal(dropsOnSave([other], [], []), true);
		assert.equal(dropsOnSave([other], [{ name: "a.example.com" }], ["b.example.com"]), true);
	});
	it("does not hide the note for an own row", () => {
		const own = { name: "b.example.com", state: "ok", origin: "created", reason: null };
		assert.equal(dropsOnSave([other, own], [{ name: "a.example.com" }], [...names, "b.example.com"]), true);
	});
	it("is a ticked, locked box without a choice or an action", () => {
		const [row] = tabRows({
			names,
			plan: { names: [plan("a.example.com", { wildcardAbove: "*.example.com" })] },
			records: [other],
			ticks: ticksOf([other], names),
			rights,
		});
		assert.equal(row.entry.name, "a.example.com");
		assert.deepEqual([row.row.locked, row.row.tickable, row.choice], [true, false, null]);
		assert.deepEqual(row.actions, []);
	});
});

describe("host-dns.summary.count", () => {
	it("reads as the state's label, then its count", () => {
		const text = en["host-dns.summary.count"]
			.replace("{state}", en["dns-check.state.here"])
			.replace("{count}", "2");
		assert.equal(text, "Reaches this instance: 2");
	});
});

describe("the choice on the rows", () => {
	it("puts choice and converting on each row and no tick for a wildcard entry", () => {
		const covered = plan("a.example.com", { available: false, ownAllowed: true, coveredBy: "*.example.com" });
		const rows = tabRows({
			names: ["a.example.com", "b.example.com"],
			plan: { names: [covered] },
			records: [],
			ticks: [
				{ name: "a.example.com", mode: "wildcard" },
				{ name: "b.example.com", mode: "own_record" },
			],
			rights: { ...rights, isNew: true },
		});
		assert.equal(rows[0].entry, undefined);
		assert.equal(rows[0].converting, "wildcard");
		assert.equal(rows[0].choice.kind, "pick");
		assert.equal(rows[1].entry.mode, "own_record");
		assert.equal(rows[1].choice, null);
		const plain = tabRows({ names: ["c.example.com"], records: [], ticks: [], rights })[0];
		assert.equal(plain.converting, null);
	});
	it("drops a created record whose entry goes back to the wildcard", () => {
		const records = [{ name: "a.example.com", state: "ok", origin: "created" }];
		assert.equal(dropsOnSave(records, [{ name: "a.example.com", mode: "wildcard" }]), true);
		assert.equal(dropsOnSave(records, [{ name: "a.example.com" }]), false);
	});
	it("leaves the PR 3 payload without a mode key", () => {
		let ticks = withTick([], "a.example.com");
		ticks = withTick(ticks, "b.example.com");
		ticks = withChange(ticks, { ...ticks[0], proxied: true, reachConfirmed: true });
		ticks = withChange(ticks, { ...ticks[1], ipv6: true });
		const body = wantedFromForm({ domainNames: ["a.example.com", "b.example.com"], npmproDnsRecords: ticks });
		assert.equal(JSON.stringify(body).includes("mode"), false);
	});
});
