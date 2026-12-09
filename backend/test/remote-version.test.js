import assert from "node:assert/strict";
import { afterEach, beforeEach, it, mock } from "node:test";
import internalRemoteVersion from "../internal/remote-version.js";
import { remoteVersion as logger } from "../logger.js";

const realFetch = globalThis.fetch;
let errors;
let fetched;

const answer = (status, body = {}) => {
	fetched = 0;
	globalThis.fetch = () => {
		fetched += 1;
		return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
	};
};

beforeEach(() => {
	internalRemoteVersion.last_result = null;
	internalRemoteVersion.next_fetch_time = 0;
	errors = [];
	mock.method(logger, "error", (...args) => errors.push(args.join(" ")));
});
afterEach(() => {
	globalThis.fetch = realFetch;
	mock.restoreAll();
});

it("treats a 404 (no release published yet) as no news: no error logged, cached like a success", async () => {
	answer(404);
	const first = await internalRemoteVersion.get();
	assert.equal(first.latest, "unknown");
	assert.equal(first.update_available, false);
	assert.deepEqual(errors, []);
	await internalRemoteVersion.get();
	assert.equal(fetched, 1);
	const wait = internalRemoteVersion.next_fetch_time - Date.now();
	assert.ok(wait > internalRemoteVersion.retry_timeout, `${wait}`);
});

it("keeps logging other failures and retries after the short timeout", async () => {
	answer(500);
	const result = await internalRemoteVersion.get();
	assert.equal(result.latest, "unknown");
	assert.equal(errors.length, 1);
	assert.ok(errors[0].includes("Status code: 500"), errors[0]);
	assert.ok(internalRemoteVersion.next_fetch_time - Date.now() <= internalRemoteVersion.retry_timeout);
});

it("answers the latest tag after a release exists", async () => {
	answer(200, { tag_name: "v9.9.9" });
	const result = await internalRemoteVersion.get();
	assert.equal(result.latest, "v9.9.9");
});
