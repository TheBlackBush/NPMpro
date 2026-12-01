import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cellChoice, choiceText, isTick, MODES, withMode } from "./HostDnsChoice.js";

const covered = { available: false, ownAllowed: true, coveredBy: "*.example.com" };
const rights = { canTick: true, readOnly: false, isNew: false };
const free = (extra = {}) => ({
	available: true,
	onTick: "exists",
	adoptAllowed: true,
	existing: [{ type: "A", values: ["198.51.100.9"] }],
	...extra,
});

describe("cellChoice of a name under a wildcard", () => {
	it("picks for a new host and converts for a saved one", () => {
		assert.deepEqual(cellChoice(covered, null, { ...rights, isNew: true }), {
			kind: "pick",
			wildcard: "*.example.com",
		});
		assert.deepEqual(cellChoice(covered, undefined, rights), { kind: "to-own", wildcard: "*.example.com" });
	});
	it("offers nothing without the right, in a View window, on a disabled host or when own is not allowed", () => {
		assert.equal(cellChoice(covered, null, { ...rights, canTick: false }), null);
		assert.equal(cellChoice(covered, null, { ...rights, readOnly: true }), null);
		assert.equal(cellChoice(covered, null, { ...rights, hostDisabled: true }), null);
		assert.equal(cellChoice(undefined, null, rights), null);
		const other = { available: false, ownAllowed: false, coveredBy: null, reason: "host-dns.covered-by-other" };
		assert.equal(cellChoice(other, null, rights), null);
		assert.equal(cellChoice({ available: false, ownAllowed: true, coveredBy: null }, null, rights), null);
	});
	it("treats a covered state as no record", () => {
		assert.deepEqual(cellChoice(covered, { state: "covered" }, rights), {
			kind: "to-own",
			wildcard: "*.example.com",
		});
	});
});

describe("cellChoice of a name over another record", () => {
	it("offers adopt with the found record, a note when it may not, nothing otherwise", () => {
		assert.deepEqual(cellChoice(free(), null, rights), {
			kind: "adopt",
			found: { type: "A", value: "198.51.100.9" },
		});
		assert.equal(cellChoice(free({ adoptAllowed: false }), null, rights).kind, "no-adopt");
		assert.equal(cellChoice(free({ onTick: "create" }), null, rights), null);
		assert.equal(cellChoice(free({ onTick: "adopt" }), null, rights), null);
		assert.equal(cellChoice(free({ existing: [] }), null, rights).found, null);
	});
});

describe("cellChoice of a kept record", () => {
	const above = { available: true, wildcardAbove: "*.example.com" };
	it("goes back to the wildcard only for a record NPMpro created", () => {
		assert.deepEqual(cellChoice(above, { state: "ok", origin: "created" }, rights), {
			kind: "to-wildcard",
			wildcard: "*.example.com",
		});
		assert.deepEqual(cellChoice(above, { state: "ok", origin: "created", ipv6: true }, rights), {
			kind: "to-wildcard",
			wildcard: "*.example.com",
			ipv6: true,
		});
		assert.equal(cellChoice(above, { state: "ok", origin: "adopted" }, rights).kind, "kept-adopted");
		assert.equal(cellChoice(above, { state: "failed", origin: "created" }, rights).kind, "to-wildcard");
		assert.equal(cellChoice({ available: true }, { state: "ok", origin: "created" }, rights), null);
		assert.equal(cellChoice(above, { state: "exists", origin: "created" }, rights), null);
		assert.equal(cellChoice(above, { state: "orphan", origin: "created" }, rights), null);
		assert.equal(cellChoice(above, { state: "ok", reason: "host-dns.other-owner" }, rights), null);
	});
});

describe("withMode and isTick", () => {
	it("adds, sets and restores exactly", () => {
		assert.deepEqual(withMode([], "a.example.com", MODES.own), [
			{ name: "a.example.com", proxied: false, ipv6: false, reachConfirmed: false, mode: "own_record" },
		]);
		assert.deepEqual(withMode([], "a.example.com", undefined), []);
		const stored = [{ name: "a.example.com", ipv6: true, reachConfirmed: true }];
		const set = withMode(stored, "A.example.com", MODES.wildcard);
		assert.deepEqual(set, [{ name: "a.example.com", ipv6: true, reachConfirmed: true, mode: "wildcard" }]);
		assert.deepEqual(withMode(set, "a.example.com", undefined), stored);
	});
	it("removes an entry the choice added when the choice is undone", () => {
		const added = withMode([], "a.example.com", MODES.own);
		assert.deepEqual(withMode(added, "a.example.com", undefined, false), []);
		const stored = [{ name: "a.example.com", proxied: false, ipv6: false, reachConfirmed: false }];
		const converted = withMode(stored, "a.example.com", MODES.own);
		assert.deepEqual(withMode(converted, "a.example.com", undefined, true), stored);
		assert.deepEqual(withMode(converted, "a.example.com", undefined), stored);
	});
	it("knows a tick", () => {
		assert.equal(isTick(undefined), false);
		assert.equal(isTick({ name: "a" }), true);
		assert.equal(isTick({ name: "a", mode: "wildcard" }), false);
		assert.equal(isTick({ name: "a", mode: "own_record" }), true);
	});
});

describe("choiceText", () => {
	const plan = {
		address: "203.0.113.7",
		providerLabel: "Cloudflare",
		zone: "example.com",
		coveredBy: "*.example.com",
		ttl: 300,
	};
	const choice = { kind: "x", wildcard: "*.example.com", found: { type: "A", value: "198.51.100.9" } };
	it("names the three modes", () => {
		assert.deepEqual(choiceText(choice, { mode: "own_record" }, plan), {
			id: "host-dns.will-create-own",
			values: { address: "203.0.113.7", provider: "Cloudflare", zone: "example.com", wildcard: "*.example.com" },
		});
		assert.deepEqual(choiceText(choice, { mode: "adopt" }, plan), {
			id: "host-dns.will-replace",
			values: { type: "A", value: "198.51.100.9", address: "203.0.113.7" },
		});
		assert.deepEqual(choiceText(choice, { mode: "wildcard" }, plan), {
			id: "host-dns.will-delete",
			values: { address: "203.0.113.7", provider: "Cloudflare", wildcard: "*.example.com" },
		});
	});
	it("names the AAAA record too when the record was made with IPv6", () => {
		assert.deepEqual(choiceText({ ...choice, ipv6: true }, { mode: "wildcard" }, plan), {
			id: "host-dns.will-delete-ipv6",
			values: { address: "203.0.113.7", provider: "Cloudflare", wildcard: "*.example.com" },
		});
	});
	it("is null without a choice or a mode and fills blanks", () => {
		assert.equal(choiceText(null, { mode: "adopt" }, plan), null);
		assert.equal(choiceText(choice, {}, plan), null);
		assert.equal(choiceText({ kind: "x" }, { mode: "own_record" }, undefined).values.wildcard, "");
		assert.equal(choiceText({ kind: "x" }, { mode: "adopt" }, undefined).values.type, "A");
		assert.equal(choiceText({ kind: "x" }, { mode: "wildcard" }, undefined).values.address, "");
	});
});
