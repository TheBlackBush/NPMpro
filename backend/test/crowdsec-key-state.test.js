import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createKeyState } from "../lib/crowdsec/key-state.js";
import { createCrowdsecService } from "../lib/crowdsec/service.js";

const KEY = "k-secret-123";
const DISABLED = ["ENABLED=false", ""].join("\n");
const ON_LINE =
	"CrowdSec refused the API key (HTTP 401): requests pass without bans and without the AppSec check until the key is fixed in Settings, CrowdSec (API key) or CROWDSEC_API_KEY";
const OFF_LINE = "CrowdSec accepts the API key again";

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
	const state = createKeyState({ log, now: () => time });
	const tick = (ms) => {
		time += ms;
	};
	return { out, state, tick };
};

describe("key refused state", () => {
	it("starts off", () => {
		const { state } = stateWith();
		assert.deepEqual(state.view(), { lapi: false, appsec: false, since: null, status: null });
	});

	it("turns on with one line, a second refusal adds none and since stays", () => {
		const { out, state, tick } = stateWith();
		state.lapi(true, 401);
		const first = state.view();
		assert.deepEqual(out, [ON_LINE]);
		assert.equal(first.lapi, true);
		assert.equal(first.status, 401);
		assert.equal(first.since, "2026-12-10T10:00:00.000Z");
		tick(60_000);
		state.lapi(true, 401);
		state.appsec(true, 401);
		assert.deepEqual(out, [ON_LINE]);
		assert.equal(state.view().since, first.since);
		assert.equal(state.view().appsec, true);
	});

	it("turns off once, only when both parts are off", () => {
		const { out, state } = stateWith();
		state.lapi(true, 403);
		state.appsec(true, 401);
		state.lapi(false);
		assert.equal(out.length, 1);
		assert.equal(state.view().appsec, true);
		assert.equal(state.view().status, 401);
		state.appsec(false);
		assert.deepEqual(out.slice(1), [OFF_LINE]);
		assert.deepEqual(state.view(), { lapi: false, appsec: false, since: null, status: null });
		state.appsec(false);
		state.lapi(false);
		assert.equal(out.length, 2);
	});

	it("clear turns both parts off with one line, and none when already off", () => {
		const { out, state } = stateWith();
		state.clear();
		assert.deepEqual(out, []);
		state.lapi(true, 401);
		state.appsec(true, 401);
		state.clear();
		assert.deepEqual(out.slice(1), [OFF_LINE]);
		assert.equal(state.view().lapi, false);
	});
});

const pollHarness = (answer) => {
	const { out, log } = lines();
	const keyState = createKeyState({ log, now: () => 0 });
	const control = { answer };
	const service = createCrowdsecService({
		readConf: () => Promise.resolve(`ENABLED=true\nAPI_URL=http://lapi.test:8080\nAPI_KEY=${KEY}\n`),
		fetch: () => control.answer(),
		timers: { setInterval: () => 0, clearInterval: () => {} },
		log,
		keyState,
	});
	return { out, keyState, service, control };
};

describe("the decisions poll feeds the LAPI part", () => {
	it("a 401 or 403 sets it, a 2xx clears it, another failure leaves it", async () => {
		const h = pollHarness(() =>
			Promise.reject(Object.assign(new Error("CrowdSec answered with status 401"), { status: 401 })),
		);
		await h.service.poll();
		assert.equal(h.keyState.view().lapi, true);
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

	it("a bouncer that is not configured clears the state", async () => {
		const h = pollHarness(() => Promise.reject(Object.assign(new Error("x"), { status: 401 })));
		await h.service.poll();
		h.keyState.appsec(true, 401);
		const { out, log } = lines();
		const off = createCrowdsecService({
			readConf: () => Promise.resolve(DISABLED),
			timers: { setInterval: () => 0, clearInterval: () => {} },
			log,
			keyState: h.keyState,
		});
		await off.poll();
		assert.equal(h.keyState.view().lapi, false);
		assert.equal(h.keyState.view().appsec, false);
		assert.deepEqual(out, []);
	});
});
