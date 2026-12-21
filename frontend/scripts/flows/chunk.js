// A page chunk that cannot be loaded (an update replaced the hashed files, or the server is down): the app reloads once,
// then shows the Reload button; never the browser's "Failed to fetch dynamically imported module", never a blank page
// and never the app's crash page. The flow aborts every request for the Access Lists chunk in a page of its own, so the
// abort still holds after the automatic reload.
import process from "node:process";
import { openFromMenu } from "./lib.js";

const CHUNK = "**/assets/Access-*.js";
const VIEWPORT = { width: 1440, height: 900 };
const FAILED_IMPORT = /Failed to fetch dynamically imported module/u;
const RELOAD_KEY = "npmpro-chunk-reload";
const HOLD_MS = 1500;
const CRASH_SEEN = "flow-error-page-seen";

// every document of the page notes in sessionStorage when the crash page ([data-error-page]) shows, also the
// moments between the failure and the automatic reload that a check after the fact would miss
const watchCrashPage = (key) => {
	const note = () => {
		if (document.querySelector("[data-error-page]")) sessionStorage.setItem(key, "1");
	};
	new MutationObserver(note).observe(document, { childList: true, subtree: true });
};

async function failedChunk({ admin, base, browser }) {
	const context = await browser.newContext({
		ignoreHTTPSErrors: true,
		locale: "en-US",
		viewport: VIEWPORT,
		baseURL: base,
		storageState: await admin.context.storageState(),
	});
	try {
		const page = await context.newPage();
		// a remote Chromium (FLOWS_CDP, local runs only) ignores the viewport and stays small, which hides the menu
		// biome-ignore lint/style/noProcessEnv: the same switch as in lib.js
		if (process.env.FLOWS_CDP) {
			const session = await context.newCDPSession(page);
			await session.send("Emulation.setDeviceMetricsOverride", {
				...VIEWPORT,
				deviceScaleFactor: 1,
				mobile: false,
			});
		}
		await page.addInitScript(watchCrashPage, CRASH_SEEN);
		await page.route(CHUNK, (route) => route.abort());
		// the reloaded document is held back, so the old one keeps rendering what the failed import leaves behind
		await page.route(
			(url) => url.pathname === "/access",
			async (route) => {
				if (route.request().resourceType() === "document")
					await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
				await route.continue();
			},
		);
		await page.goto("/");
		let loads = 0;
		page.on("load", () => loads++);
		const reloaded = page.waitForEvent("load", { timeout: 20_000 });
		await openFromMenu(page, "/access");
		// the first failure reloads the page (the Reload block may show until it does), the second one keeps the block
		await reloaded;
		const reload = page.getByRole("button", { name: "Reload", exact: true });
		await reload.waitFor({ timeout: 20_000 });
		// no second reload follows (a loop would show here)
		await page.waitForEvent("load", { timeout: 2000 }).catch(() => null);
		if (loads !== 1) throw new Error(`expected one automatic reload, saw ${loads}`);
		if (!(await page.evaluate((key) => sessionStorage.getItem(key), RELOAD_KEY)))
			throw new Error("the time of the automatic reload is not stored");
		if (await page.evaluate((key) => sessionStorage.getItem(key), CRASH_SEEN))
			throw new Error("the crash page showed during the failed load");
		const text = await page.locator("body").innerText();
		if (FAILED_IMPORT.test(text)) throw new Error("the page shows the browser's failed-import text");
		if (!(await page.locator("[data-chunk-error]").first().isVisible()))
			throw new Error("no chunk error note is shown");
		// the boundary starts over on a navigation: a page whose chunk loads opens again
		await openFromMenu(page, "/");
		await page.locator("[data-chunk-error]").waitFor({ state: "detached", timeout: 10_000 });
		if (loads !== 1 || (await page.locator("[data-error-page]").count()) > 0)
			throw new Error("the way back reloaded the page or showed the crash page");
		console.log("failed chunk: one automatic reload, then the Reload button");
	} finally {
		await context.close();
	}
}

export const chunkFlows = [{ name: "failed chunk", run: failedChunk }];
