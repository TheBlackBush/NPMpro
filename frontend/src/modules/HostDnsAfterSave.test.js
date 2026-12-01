import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkWanted, createCheckAfterSave, statesAfterStoredError, waitsForRecords } from "./HostDnsAfterSave.js";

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
	const names = ["a.example.com", "b.example.com"];
	it("checks a save with the same names that ticks or unticks a name", () => {
		assert.equal(
			checkWanted({ isNew: false, before: names, after: names, ticked: [], wanted: [{ name: "a.example.com" }] }),
			true,
		);
		assert.equal(
			checkWanted({ isNew: false, before: names, after: names, ticked: ["a.example.com"], wanted: [] }),
			true,
		);
	});
	it("checks a save with the same names and ticks that converts a name", () => {
		const wanted = [{ name: "a.example.com", mode: "wildcard" }];
		assert.equal(
			checkWanted({ isNew: false, before: names, after: names, ticked: ["a.example.com"], wanted }),
			true,
		);
		const own = [{ name: "b.example.com", mode: "own_record" }];
		assert.equal(checkWanted({ isNew: false, before: names, after: names, ticked: [], wanted: own }), true);
	});
	it("does not check a save that leaves the DNS records as they are", () => {
		assert.equal(checkWanted({ isNew: false, before: names, after: names, ticked: ["a.example.com"] }), false);
		const same = [{ name: "A.example.com", proxied: true }];
		assert.equal(
			checkWanted({ isNew: false, before: names, after: names, ticked: ["a.example.com"], wanted: same }),
			false,
		);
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

describe("statesAfterStoredError", () => {
	it("makes the runner wait when names were ticked", async () => {
		assert.equal(waitsForRecords(statesAfterStoredError([{ name: "a.example.com" }])), true);
		assert.equal(waitsForRecords(statesAfterStoredError([])), false);
		assert.equal(waitsForRecords(statesAfterStoredError(undefined)), false);
		const order = [];
		const { run } = setup({
			getHost: () => {
				order.push("read");
				return Promise.resolve({ npmproDnsRecords: [{ state: "ok" }] });
			},
			checkHosts: () => {
				order.push("check");
				return Promise.resolve([]);
			},
		});
		await run("proxy", 2, statesAfterStoredError([{ name: "a.example.com" }]));
		assert.deepEqual(order, ["read", "check"]);
	});
});

describe("a newer save of the same host", () => {
	it("replaces the waiting run: one check", async () => {
		let release;
		const gate = new Promise((resolve) => {
			release = resolve;
		});
		const { log, run } = setup({
			sleep: () => gate,
			getHost: () => Promise.resolve({ npmproDnsRecords: [{ state: "ok" }] }),
		});
		const first = run("proxy", 5, [{ state: "pending" }]);
		const second = run("proxy", 5, []);
		await second;
		release();
		await first;
		assert.equal(log.checks.length, 1);
		assert.deepEqual(log.done, [["proxy", 5]]);
	});
	it("clears the old run's timer with the default pause", async () => {
		const { log, run } = setup({ sleep: undefined, pollMs: 60000 });
		const first = run("proxy", 6, [{ state: "pending" }]);
		await run("proxy", 6, []);
		await first;
		assert.equal(log.checks.length, 1);
	});
	it("keeps runs of other hosts apart", async () => {
		const { log, run } = setup();
		await Promise.all([run("proxy", 1, []), run("dead", 1, [])]);
		assert.equal(log.checks.length, 2);
	});
});
