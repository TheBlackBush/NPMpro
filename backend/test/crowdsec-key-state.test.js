import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createFlagFile, createKeyState } from "../lib/crowdsec/key-state.js";
import { createCrowdsecService } from "../lib/crowdsec/service.js";

const KEY = "k-secret-123";
const DISABLED = ["ENABLED=false", ""].join("\n");
const ON_LINE =
	"CrowdSec refused the API key (HTTP 401): requests pass without bans and without the AppSec check until the key is fixed in Settings, CrowdSec (API key) or CROWDSEC_API_KEY";
const OFF_LINE = "CrowdSec accepts the API key again";
const APPSEC_ON_LINE =
	"CrowdSec AppSec answered HTTP 401: it refuses the API key or could not check it with its LAPI. Requests skip the AppSec check only while the LAPI refuses the key too, otherwise the AppSec failure action applies";
const APPSEC_OFF_LINE = "CrowdSec AppSec accepts the API key again";
const FLAG_FAILED = /^CrowdSec: the refused-key flag could not be written: /u;
const TLS_CONF = [
	"ENABLED=true",
	"API_URL=http://lapi.test:8080",
	"USE_TLS_AUTH=true",
	"TLS_CLIENT_CERT=/c.pem",
	"TLS_CLIENT_KEY=/k.pem",
	"",
].join("\n");
const OFF_VIEW = { lapi: false, appsec: false, confirmed: false, since: null, status: null };

const lines = () => {
	const out = [];
	const log = {
		info: (m) => out.push(m),
		warn: (m) => out.push(m),
		error: (m) => out.push(m),
	};
	return { out, log };
};

const stateWith = () => {
	const { out, log } = lines();
	let time = Date.parse("2026-12-10T10:00:00Z");
	const flags = [];
	const state = createKeyState({ log, now: () => time, flag: (confirmed) => flags.push(confirmed) });
	const tick = (ms) => {
		time += ms;
	};
	return { out, state, tick, flags };
};

describe("key refused state", () => {
	it("starts off", () => {
		const { state, flags } = stateWith();
		assert.deepEqual(state.view(), OFF_VIEW);
		assert.deepEqual(flags, []);
	});

	it("a LAPI refusal of the key turns it on and confirmed with one line, a second adds none and since stays", () => {
		const { out, state, tick, flags } = stateWith();
		state.lapi(true, 401);
		const first = state.view();
		assert.deepEqual(out, [ON_LINE]);
		assert.equal(first.lapi, true);
		assert.equal(first.confirmed, true);
		assert.equal(first.status, 401);
		assert.equal(first.since, "2026-12-10T10:00:00.000Z");
		assert.deepEqual(flags, [true]);
		tick(60_000);
		state.lapi(true, 401);
		assert.deepEqual(out, [ON_LINE]);
		assert.equal(state.view().since, first.since);
		assert.deepEqual(flags, [true]);
	});

	it("a LAPI refusal of a TLS client certificate is not a confirmed key refusal", () => {
		const { state, flags } = stateWith();
		state.lapi(true, 403, { byKey: false });
		assert.equal(state.view().lapi, true);
		assert.equal(state.view().confirmed, false);
		assert.deepEqual(flags, []);
	});

	it("an AppSec 401 alone is not confirmed: its own line, no since, no status, no flag", () => {
		const { out, state, flags } = stateWith();
		state.appsec(true);
		assert.deepEqual(state.view(), { ...OFF_VIEW, appsec: true });
		assert.deepEqual(out, [APPSEC_ON_LINE]);
		state.appsec(true);
		assert.deepEqual(out, [APPSEC_ON_LINE]);
		state.appsec(false);
		assert.deepEqual(out, [APPSEC_ON_LINE, APPSEC_OFF_LINE]);
		assert.deepEqual(flags, []);
	});

	it("each part turns off once, the flag follows the LAPI part", () => {
		const { out, state, flags } = stateWith();
		state.lapi(true, 403);
		state.appsec(true);
		state.lapi(false);
		assert.deepEqual(out, [ON_LINE.replace("401", "403"), APPSEC_ON_LINE, OFF_LINE]);
		assert.deepEqual(state.view(), { ...OFF_VIEW, appsec: true });
		assert.deepEqual(flags, [true, false]);
		state.lapi(false);
		assert.equal(out.length, 3);
	});

	it("clear turns both parts off, with no line when already off", () => {
		const { out, state, flags } = stateWith();
		state.clear();
		assert.deepEqual(out, []);
		state.lapi(true, 401);
		state.appsec(true);
		state.clear();
		assert.deepEqual(out.slice(2), [OFF_LINE, APPSEC_OFF_LINE]);
		assert.deepEqual(state.view(), OFF_VIEW);
		assert.deepEqual(flags, [true, false]);
	});

	it("sync writes the current state again", () => {
		const { state, flags } = stateWith();
		state.sync();
		state.lapi(true, 401);
		state.sync();
		assert.deepEqual(flags, [false, true, true]);
	});

	it("recheck runs the registered check, and does nothing without one", async () => {
		const { state } = stateWith();
		await state.recheck();
		let runs = 0;
		state.onRecheck(() => {
			runs += 1;
		});
		await state.recheck();
		assert.equal(runs, 1);
	});
});

describe("the flag file", () => {
	const tempDir = () => mkdtempSync(path.join(tmpdir(), "key-flag-"));

	it("is written in a folder it creates and removed again, a missing file is fine", () => {
		const dir = tempDir();
		try {
			const file = path.join(dir, "run", "npmpro", "crowdsec-key-refused");
			const flag = createFlagFile(file, lines().log);
			flag(false);
			assert.equal(existsSync(file), false);
			flag(true);
			assert.equal(existsSync(file), true);
			flag(true);
			assert.equal(existsSync(file), true);
			flag(false);
			assert.equal(existsSync(file), false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("logs a failed write and never throws", () => {
		const dir = tempDir();
		try {
			// a file where the folder should be
			writeFileSync(path.join(dir, "run"), "");
			const { out, log } = lines();
			const flag = createFlagFile(path.join(dir, "run", "npmpro", "crowdsec-key-refused"), log);
			flag(true);
			assert.equal(out.length, 1);
			assert.match(out[0], FLAG_FAILED);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

const pollHarness = (answer, { tls = false } = {}) => {
	const { out, log } = lines();
	const flags = [];
	const keyState = createKeyState({ log, now: () => 0, flag: (confirmed) => flags.push(confirmed) });
	const control = { answer };
	const conf = tls ? TLS_CONF : `ENABLED=true\nAPI_URL=http://lapi.test:8080\nAPI_KEY=${KEY}\n`;
	const service = createCrowdsecService({
		readConf: () => Promise.resolve(conf),
		fetch: () => control.answer(),
		timers: { setInterval: () => 0, clearInterval: () => {} },
		log,
		keyState,
	});
	return { out, keyState, service, control, flags };
};

describe("the decisions poll feeds the LAPI part", () => {
	it("a 401 or 403 sets it, a 2xx clears it, another failure leaves it", async () => {
		const h = pollHarness(() =>
			Promise.reject(Object.assign(new Error("CrowdSec answered with status 401"), { status: 401 })),
		);
		await h.service.poll();
		assert.equal(h.keyState.view().lapi, true);
		assert.equal(h.keyState.view().confirmed, true);
		assert.equal(h.keyState.view().status, 401);
		h.control.answer = () => Promise.reject(new Error("CrowdSec request failed: ECONNREFUSED"));
		await h.service.poll();
		assert.equal(h.keyState.view().lapi, true);
		h.control.answer = () => Promise.resolve([]);
		await h.service.poll();
		assert.equal(h.keyState.view().lapi, false);
		assert.equal(h.out.filter((m) => m === ON_LINE).length, 1);
		assert.equal(h.out.filter((m) => m === OFF_LINE).length, 1);
		assert.equal(
			h.out.some((m) => m.includes(KEY)),
			false,
		);
	});

	it("a 403 is a refusal too", async () => {
		const h = pollHarness(() => Promise.reject(Object.assign(new Error("x"), { status: 403 })));
		await h.service.poll();
		assert.equal(h.keyState.view().status, 403);
	});

	it("with a TLS client certificate a refusal is not about the key, so it is not confirmed", async () => {
		const h = pollHarness(() => Promise.reject(Object.assign(new Error("x"), { status: 403 })), { tls: true });
		await h.service.poll();
		assert.equal(h.keyState.view().lapi, true);
		assert.equal(h.keyState.view().confirmed, false);
		assert.equal(h.flags.includes(true), false);
	});

	it("every poll writes the flag again, so a restart or a removed file is put right", async () => {
		const h = pollHarness(() => Promise.resolve([]));
		await h.service.poll();
		await h.service.poll();
		assert.deepEqual(h.flags, [false, false]);
		h.control.answer = () => Promise.reject(Object.assign(new Error("x"), { status: 401 }));
		await h.service.poll();
		assert.deepEqual(h.flags.slice(2), [true, true]);
	});

	it("a key fixed at runtime clears the AppSec part at the next poll through the recheck", async () => {
		const h = pollHarness(() => Promise.reject(Object.assign(new Error("x"), { status: 403 })));
		let rechecks = 0;
		h.keyState.onRecheck(() => {
			rechecks += 1;
			// AppSec takes the key again
			h.keyState.appsec(false);
		});
		await h.service.poll();
		h.keyState.appsec(true);
		assert.equal(rechecks, 0, "no recheck while the LAPI refuses the key");
		h.control.answer = () => Promise.resolve([]);
		await h.service.poll();
		assert.equal(rechecks, 1);
		assert.deepEqual(h.keyState.view(), OFF_VIEW);
		assert.equal(h.out.filter((m) => m === OFF_LINE).length, 1);
		assert.equal(h.out.filter((m) => m === APPSEC_OFF_LINE).length, 1);
		await h.service.poll();
		assert.equal(rechecks, 1, "no recheck while the AppSec part is off");
	});

	it("a failed recheck never breaks the poll", async () => {
		const h = pollHarness(() => Promise.resolve([]));
		h.keyState.appsec(true);
		h.keyState.onRecheck(() => Promise.reject(new Error("boom")));
		await h.service.poll();
		assert.equal(h.service.result().reachable, true);
		assert.ok(h.out.some((m) => m.includes("the AppSec key check failed: boom")));
	});

	it("a bouncer that is not configured clears the state", async () => {
		const h = pollHarness(() => Promise.reject(Object.assign(new Error("x"), { status: 401 })));
		await h.service.poll();
		h.keyState.appsec(true);
		const { out, log } = lines();
		const off = createCrowdsecService({
			readConf: () => Promise.resolve(DISABLED),
			timers: { setInterval: () => 0, clearInterval: () => {} },
			log,
			keyState: h.keyState,
		});
		await off.poll();
		assert.deepEqual(h.keyState.view(), OFF_VIEW);
		assert.equal(h.flags.at(-1), false);
		assert.deepEqual(out, []);
	});
});
