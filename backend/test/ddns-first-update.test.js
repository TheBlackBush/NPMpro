import assert from "node:assert/strict";
import { it } from "node:test";
import { createFirstUpdates, firstUpdateRunning } from "../lib/ddns/first-update.js";
import errs from "../lib/error.js";

const gate = () => {
	let open = null;
	const closed = new Promise((resolve) => {
		open = resolve;
	});
	return { closed, open };
};
const FAILED_BOOM = /record 3 failed: boom/u;
const failure = (message_i18n) => Object.assign(new Error("refused"), { message_i18n });

it("runs a record once while it runs, and shows it as running until it ends", async () => {
	const door = gate();
	const calls = [];
	const updates = createFirstUpdates({
		run: async (id, options) => {
			calls.push([id, options]);
			await door.closed;
		},
	});
	const first = updates.start(7, { ignoreCooldown: true });
	assert.equal(updates.start(7), first);
	assert.equal(firstUpdateRunning(7), true);
	assert.equal(firstUpdateRunning(8), false);
	door.open();
	await updates.settled();
	assert.equal(firstUpdateRunning(7), false);
	assert.deepEqual(calls, [
		[7, { ignoreCooldown: true }],
		[7, {}],
	]);
	await updates.start(7);
	assert.equal(calls.length, 3);
});

it("logs no warning for a pause, an unknown address, a cooldown or a disabled record", async () => {
	const warnings = [];
	for (const key of [
		"error.ddns-paused",
		"error.ddns-ip-failed",
		"error.ddns-ip-disagree",
		"error.ddns-ip-unconfirmed",
		"error.ddns-cooldown",
		"error.ddns-record-disabled",
	]) {
		const updates = createFirstUpdates({
			run: () => Promise.reject(failure(key)),
			log: { warn: (line) => warnings.push(line) },
		});
		await updates.start(1);
	}
	assert.deepEqual(warnings, []);
});

it("logs another failure once and still ends the run", async () => {
	const warnings = [];
	const updates = createFirstUpdates({
		run: () => Promise.reject(new Error("boom")),
		log: { warn: (line) => warnings.push(line) },
	});
	await updates.start(3);
	assert.equal(warnings.length, 1);
	assert.match(warnings[0], FAILED_BOOM);
	assert.equal(firstUpdateRunning(3), false);
});

it("settled waits for every running update", async () => {
	const door = gate();
	let ended = 0;
	const updates = createFirstUpdates({
		run: async () => {
			await door.closed;
			ended += 1;
		},
	});
	updates.start(1);
	updates.start(2);
	const waiting = updates.settled();
	assert.equal(ended, 0);
	door.open();
	await waiting;
	assert.equal(ended, 2);
});

it("a run that throws at once never stays registered, and a later start runs", async () => {
	let calls = 0;
	const updates = createFirstUpdates({
		run: () => {
			calls += 1;
			if (calls === 1) throw new Error("sync");
			return Promise.resolve();
		},
		log: { warn: () => {} },
	});
	await updates.start(11);
	assert.equal(firstUpdateRunning(11), false);
	await updates.start(11);
	assert.equal(calls, 2);
});

it("a record deleted while its run waited ends without a warning", async () => {
	const warnings = [];
	const updates = createFirstUpdates({
		run: () => Promise.reject(new errs.ItemNotFoundError(5)),
		log: { warn: (line) => warnings.push(line) },
	});
	await updates.start(5);
	assert.deepEqual(warnings, []);
});

it("a save made during a run runs once after it, with the stronger options of the saves", async () => {
	const door = gate();
	const calls = [];
	const updates = createFirstUpdates({
		run: async (_id, options) => {
			calls.push(options);
			if (calls.length === 1) await door.closed;
		},
	});
	updates.start(9, { strictCooldown: false });
	updates.start(9, { strictCooldown: false });
	updates.start(9, { ignoreCooldown: true });
	door.open();
	await updates.settled();
	assert.deepEqual(calls, [{ strictCooldown: false }, { ignoreCooldown: true, strictCooldown: false }]);
	assert.equal(firstUpdateRunning(9), false);
});
