import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { firstScriptFrame, NoRetryError, rerunWarning, shotName, shouldRetry, trackContexts } from "./runner.js";

describe("shouldRetry", () => {
	it("gives a failure one more try", () => {
		assert.equal(shouldRetry(new Error("timeout"), 0), true);
		assert.equal(shouldRetry(new Error("timeout"), 1), false);
	});
	it("never repeats a page error or a CSP violation", () => {
		assert.equal(shouldRetry(new NoRetryError("page error: boom"), 0), false);
	});
});

describe("firstScriptFrame", () => {
	it("names the first frame inside scripts/", () => {
		const error = new Error("x");
		error.stack = [
			"Error: x",
			"    at Locator.fill (/home/runner/work/node_modules/playwright-core/lib/client/locator.js:1:2)",
			"    at pagesWithoutSession (file:///home/runner/work/NPMpro/frontend/scripts/flows/notifications.js:433:10)",
			"    at async run (file:///home/runner/work/NPMpro/frontend/scripts/flows/run.js:90:7)",
		].join("\n");
		assert.equal(firstScriptFrame(error), "scripts/flows/notifications.js:433:10");
	});
	it("is null without a script frame", () => {
		const error = new Error("x");
		error.stack = "Error: x\n    at node:internal/process:1:1";
		assert.equal(firstScriptFrame(error), null);
		assert.equal(firstScriptFrame(undefined), null);
	});
});

describe("rerunWarning", () => {
	it("is one GitHub warning line with the line breaks and percent signs escaped", () => {
		const line = rerunWarning("flow", "password reset", "timeout 100%\nnext");
		assert.ok(line.startsWith("::warning title="));
		assert.equal(line.includes("\n"), false);
		assert.ok(
			line.includes('flow "password reset" failed once and passed on its second try: timeout 100%25%0Anext'),
		);
	});
});

describe("shotName", () => {
	it("keeps letters and digits", () => {
		assert.equal(shotName("/nginx/proxy: Host DNS (tab)"), "nginx-proxy-host-dns-tab");
	});
});

describe("trackContexts", () => {
	const fakeBrowser = () => {
		const closed = [];
		return {
			closed,
			newContext: (name) =>
				Promise.resolve({ name, on: () => undefined, close: () => Promise.resolve(closed.push(name)) }),
		};
	};
	it("keeps a closed context open until the flow is over, and never closes the kept one", async () => {
		const browser = fakeBrowser();
		const tracker = trackContexts(browser);
		const admin = await browser.newContext("admin");
		const viewer = await browser.newContext("viewer");
		await viewer.close();
		assert.deepEqual(browser.closed, []);
		assert.equal(tracker.open().length, 2);
		await tracker.closeAll(admin);
		assert.deepEqual(browser.closed, ["viewer"]);
		assert.deepEqual(
			tracker.open().map((context) => context.name),
			["admin"],
		);
	});
});
