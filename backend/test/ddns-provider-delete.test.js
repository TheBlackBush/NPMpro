import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canDelete, deleteAtProvider } from "../lib/ddns/provider-delete.js";

const ROW = {
	zone: "example.org",
	name: "home.example.org",
	last_ipv4: "192.0.2.1",
	last_ipv6: "2001:db8::1",
	meta: { record_id: "r1", x: 1 },
};

const run = (row, remove) => {
	const calls = [];
	const cleared = [];
	const provider = {
		remove: (args) => {
			calls.push(args);
			return Promise.resolve().then(() => remove(args));
		},
	};
	const fetch = () => null;
	return deleteAtProvider({
		row,
		provider,
		fields: { token: "s3cret" },
		secrets: ["s3cret"],
		fetch,
		clear: (key) => {
			cleared.push(key);
			return Promise.resolve();
		},
	}).then((result) => ({ result, calls, cleared, fetch }));
};

describe("deleteAtProvider", () => {
	it("deletes both families and clears each", async () => {
		const { result, calls, cleared, fetch } = await run(ROW, () => ({ changed: false }));
		assert.deepEqual(result, {
			results: [
				{ type: "A", value: "192.0.2.1", outcome: "gone" },
				{ type: "AAAA", value: "2001:db8::1", outcome: "gone" },
			],
			error: null,
		});
		assert.deepEqual(cleared, ["last_ipv4", "last_ipv6"]);
		assert.equal(calls[0].meta.record_id, undefined);
		assert.deepEqual(calls[0].meta, { x: 1 });
		assert.equal(calls[0].fetch, fetch);
		assert.equal(calls[1].value, "2001:db8::1");
	});

	it("keeps a family another value is held for and still tries the next", async () => {
		const { result, cleared } = await run(ROW, ({ type }) => ({ changed: type === "A" }));
		assert.deepEqual(
			result.results.map((r) => r.outcome),
			["changed", "gone"],
		);
		assert.deepEqual(cleared, ["last_ipv6"]);
	});

	it("stops at a failure and scrubs the secret", async () => {
		const { result, calls, cleared } = await run(ROW, ({ type }) => {
			if (type === "AAAA") throw new Error("bad token s3cret");
			return {};
		});
		assert.deepEqual(
			result.results.map((r) => r.outcome),
			["gone", "failed"],
		);
		assert.equal(result.error.includes("s3cret"), false);
		assert.equal(calls.length, 2);
		assert.deepEqual(cleared, ["last_ipv4"]);
	});

	it("a missing zone failure is a failure and the second family is not tried", async () => {
		const { result, calls } = await run(ROW, () => {
			throw new Error("zone not found");
		});
		assert.deepEqual(result, {
			results: [{ type: "A", value: "192.0.2.1", outcome: "failed" }],
			error: "zone not found",
		});
		assert.equal(calls.length, 1);
	});

	it("calls nothing when no address is set", async () => {
		const { result, calls, cleared } = await run({ ...ROW, last_ipv4: null, last_ipv6: "" }, () => ({}));
		assert.deepEqual(result, { results: [], error: null });
		assert.equal(calls.length + cleared.length, 0);
	});
});

describe("canDelete", () => {
	const full = { read() {}, write() {}, remove() {} };
	it("needs read, write, remove and zones", () => {
		assert.equal(canDelete(full), true);
		assert.equal(canDelete({ ...full, zoneless: true }), false);
		assert.equal(canDelete({ read() {}, write() {} }), false);
		assert.equal(canDelete(null), false);
	});
});
