import assert from "node:assert/strict";
import { it } from "node:test";
import {
	allowedProxyHostsOf,
	isOthersHost,
	isReachable,
	MAX_HOSTS,
	metaOfProxyHostIds,
	proxyHostIdsOf,
	whereReachable,
} from "../lib/allowed-proxy-hosts.js";

const NO_TABLE = /No table proxy with an owner/u;
const accessOf = (over = {}) => ({
	visibility: "user",
	allowedProxyHosts: [7],
	token: { getUserId: () => 2 },
	...over,
});

it("reads a stored list as text and as an object, each id once", () => {
	assert.deepEqual(proxyHostIdsOf('{"proxy_host_ids":[3,1,3]}'), [3, 1]);
	assert.deepEqual(proxyHostIdsOf({ proxy_host_ids: [3, 1] }), [3, 1]);
	assert.deepEqual(proxyHostIdsOf(metaOfProxyHostIds([5])), [5]);
});

it("a list that is missing, unreadable, too long or holds anything but ids is empty", () => {
	for (const meta of [
		null,
		undefined,
		"",
		"{",
		"[]",
		"null",
		'"text"',
		{},
		{ proxy_host_ids: null },
		{ proxy_host_ids: "1" },
		{ proxy_host_ids: [1, "2"] },
		{ proxy_host_ids: [1, 0] },
		{ proxy_host_ids: [1.5] },
		{ proxy_host_ids: [2_147_483_648] },
		{ proxy_host_ids: Array.from({ length: MAX_HOSTS + 1 }, (_, index) => index + 1) },
	]) {
		assert.deepEqual(proxyHostIdsOf(meta), [], JSON.stringify(meta)?.slice(0, 60));
	}
});

it("the list counts only for a user with created items and visible proxy hosts", () => {
	const stored = { visibility: "user", meta: { proxy_host_ids: [7] } };
	const of = (over) =>
		allowedProxyHostsOf({ isAdminUser: false, stored, effective: { proxy_hosts: "view" }, ...over });
	assert.deepEqual(of({}), [7]);
	assert.deepEqual(of({ effective: { proxy_hosts: "manage" } }), [7]);
	assert.deepEqual(of({ effective: { proxy_hosts: "hidden" } }), []);
	assert.deepEqual(of({ effective: undefined }), []);
	assert.deepEqual(of({ isAdminUser: true }), []);
	assert.deepEqual(of({ stored: { ...stored, visibility: "all" } }), []);
	assert.deepEqual(of({ stored: undefined }), []);
});

it("the list opens proxy hosts only, and an unknown table name throws", () => {
	const row = { id: 7, owner_user_id: 1 };
	assert.equal(isReachable(accessOf(), "proxy_host", row), true);
	assert.equal(isReachable(accessOf(), "proxy_host", { ...row, id: 8 }), false);
	for (const table of ["redirection_host", "dead_host", "stream", "certificate"]) {
		assert.equal(isReachable(accessOf(), table, row), false, table);
		assert.equal(isReachable(accessOf(), table, { ...row, owner_user_id: 2 }), true, table);
	}
	assert.equal(isReachable(accessOf({ visibility: "all" }), "stream", row), true);
	assert.equal(isReachable(accessOf({ allowedProxyHosts: undefined }), "proxy_host", row), false);
	assert.throws(() => isReachable(accessOf(), "proxy", row), NO_TABLE);
	assert.throws(() => whereReachable({}, accessOf(), "proxy"), NO_TABLE);
});

it("a host reached through the list is told from an own one", () => {
	assert.equal(isOthersHost(accessOf(), { id: 7, owner_user_id: 1 }), true);
	assert.equal(isOthersHost(accessOf(), { id: 7, owner_user_id: 2 }), false);
	assert.equal(isOthersHost(accessOf({ visibility: "all" }), { id: 7, owner_user_id: 1 }), false);
});
