import assert from "node:assert/strict";
import { it } from "node:test";
import { mergeSummary, mergeTargets, sameKeyGroup } from "./DnsCredentialMerge.js";

const row = (id, extra = {}) => ({
	id,
	name: `c${id}`,
	provider: "cloudflare",
	ownerUserId: 1,
	sameKeyAs: null,
	...extra,
});

it("mergeTargets lists the other rows of the same provider and owner by name", () => {
	const source = row(1, { name: "b" });
	const rows = [
		source,
		row(2, { name: "z" }),
		row(3, { name: "a" }),
		row(4, { provider: "ovh" }),
		row(5, { ownerUserId: 2 }),
	];
	assert.deepEqual(
		mergeTargets(source, rows).map((r) => r.id),
		[3, 2],
	);
});

it("mergeTargets is empty with no rows or no other match", () => {
	assert.deepEqual(mergeTargets(row(1), undefined), []);
	assert.deepEqual(mergeTargets(row(1), [row(1)]), []);
});

it("sameKeyGroup is true when one points at the other or both point at a third", () => {
	assert.equal(sameKeyGroup(row(2, { sameKeyAs: 1 }), row(1)), true);
	assert.equal(sameKeyGroup(row(1), row(2, { sameKeyAs: 1 })), true);
	assert.equal(sameKeyGroup(row(2, { sameKeyAs: 1 }), row(3, { sameKeyAs: 1 })), true);
});

it("sameKeyGroup is false for unrelated rows, also when both have no hint", () => {
	assert.equal(sameKeyGroup(row(1), row(2)), false);
	assert.equal(sameKeyGroup(row(2, { sameKeyAs: 1 }), row(3, { sameKeyAs: 4 })), false);
	assert.equal(sameKeyGroup(row(2, { sameKeyAs: 1 }), row(3)), false);
});

it("mergeSummary counts certificates, DDNS records, the domains that move and the ones the target holds", () => {
	const source = row(1, {
		certificates: [{ id: 1 }, { id: 2 }],
		domains: ["a.com", "held.com", "b.com"],
		ddnsRecordCount: 3,
	});
	const target = row(2, { domains: ["held.com", "other.com"] });
	assert.deepEqual(mergeSummary(source, target), { certificates: 2, ddns: 3, domains: 2, dropped: 1 });
	assert.deepEqual(mergeSummary(source, row(3)), { certificates: 2, ddns: 3, domains: 3, dropped: 0 });
	assert.deepEqual(mergeSummary(row(1), target), { certificates: 0, ddns: 0, domains: 0, dropped: 0 });
});
