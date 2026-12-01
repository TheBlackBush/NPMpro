import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkWanted, createCheckAfterSave, waitsForRecords } from "./HostDnsAfterSave.js";

describe("checkWanted", () => {
	it("checks a new host with names", () => {
		assert.equal(checkWanted({ isNew: true, before: null, after: ["a.example.com"] }), true);
	});
	it("does not check a new host without names", () => {
		assert.equal(checkWanted({ isNew: true, after: [] }), false);
	});
	it("ignores case and order", () => {
		const before = ["A.example.com", "b.example.com"];
		assert.equal(checkWanted({ isNew: false, before, after: ["b.example.com", "a.example.com"] }), false);
	});
	it("checks an added or removed name", () => {
		assert.equal(
			checkWanted({ isNew: false, before: ["a.example.com"], after: ["a.example.com", "b.example.com"] }),
			true,
		);
		assert.equal(
			checkWanted({ isNew: false, before: ["a.example.com", "b.example.com"], after: ["a.example.com"] }),
			true,
		);
	});
	it("does not check without an answer", () => {
		assert.equal(checkWanted({ isNew: false, before: ["a.example.com"], after: undefined }), false);
	});
});

describe("waitsForRecords", () => {
	it("is true only while a name is pending", () => {
		assert.equal(waitsForRecords([{ state: "ok" }, { state: "pending" }]), true);
		assert.equal(waitsForRecords([{ state: "ok" }]), false);
		assert.equal(waitsForRecords(undefined), false);
	});
});

const setup = (over = {}) => {
	const log = { sleeps: 0, reads: 0, checks: [], checked: [], done: [] };
	const deps = {
		getHost: () => {
			log.reads += 1;
			return Promise.resolve({ npmproDnsRecords: [{ state: "ok" }] });
		},
		checkHosts: (hosts) => {
			log.checks.push(hosts);
			return Promise.resolve(["answer"]);
		},
		onChecked: (answer) => log.checked.push(answer),
		onDone: (type, id) => log.done.push([type, id]),
		sleep: () => {
			log.sleeps += 1;
			return Promise.resolve();
		},
		...over,
	};
	return { log, run: createCheckAfterSave(deps) };
};

describe("createCheckAfterSave", () => {
	it("checks once at once when nothing is pending", async () => {
		const { log, run } = setup();
		await run("proxy", 7, [{ state: "ok" }]);
		assert.deepEqual(log.checks, [[{ type: "proxy", id: 7 }]]);
		assert.deepEqual(log.checked, [["answer"]]);
		assert.equal(log.sleeps, 0);
		assert.deepEqual(log.done, [["proxy", 7]]);
	});
	it("waits for a pending name, then checks once", async () => {
		const answers = [[{ state: "pending" }], [{ state: "ok" }]];
		const { log, run } = setup({
			getHost: () => {
				log.reads += 1;
				return Promise.resolve({ npmproDnsRecords: answers.shift() });
			},
		});
		await run("proxy", 7, [{ state: "pending" }]);
		assert.equal(log.sleeps, 2);
		assert.equal(log.reads, 2);
		assert.equal(log.checks.length, 1);
	});
	it("stops reading at the limit and still checks", async () => {
		const { log, run } = setup({
			getHost: () => {
				log.reads += 1;
				return Promise.resolve({ npmproDnsRecords: [{ state: "pending" }] });
			},
		});
		await run("dead", 3, [{ state: "pending" }]);
		assert.equal(log.sleeps, 10);
		assert.equal(log.reads, 10);
		assert.equal(log.checks.length, 1);
	});
	it("stops the wait when a read fails and still checks", async () => {
		const { log, run } = setup({
			getHost: () => Promise.reject(new Error("down")),
		});
		await run("proxy", 1, [{ state: "pending" }]);
		assert.equal(log.sleeps, 1);
		assert.equal(log.checks.length, 1);
	});
	it("stays silent when the check fails", async () => {
		const { log, run } = setup({
			checkHosts: () => Promise.reject(new Error("down")),
		});
		await run("proxy", 1, []);
		assert.deepEqual(log.checked, []);
		assert.deepEqual(log.done, [["proxy", 1]]);
	});
});
