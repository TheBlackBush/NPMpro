// A page chunk that cannot be loaded (an update replaced the hashed files, or the server is down): the app reloads once,
// then shows the Reload button; never the browser's "Failed to fetch dynamically imported module", never a blank page.
// The flow aborts every request for the Access Lists chunk in a page of its own, so the abort still holds after the
// automatic reload.
import process from "node:process";
import { openFromMenu } from "./lib.js";

const CHUNK = "**/assets/Access-*.js";
const VIEWPORT = { width: 1440, height: 900 };
const FAILED_IMPORT = /Failed to fetch dynamically imported module/u;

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
		await page.route(CHUNK, (route) => route.abort());
		await page.goto("/");
		await openFromMenu(page, "/access");
		const reload = page.getByRole("button", { name: "Reload", exact: true });
		await reload.waitFor({ timeout: 20_000 });
		const text = await page.locator("body").innerText();
		if (FAILED_IMPORT.test(text)) throw new Error("the page shows the browser's failed-import text");
		if (!(await page.locator("[data-chunk-error]").first().isVisible()))
			throw new Error("no chunk error note is shown");
		// the boundary starts over on a navigation: a page whose chunk loads opens again
		await openFromMenu(page, "/");
		await page.locator("[data-chunk-error]").waitFor({ state: "detached", timeout: 10_000 });
		console.log("failed chunk: one automatic reload, then the Reload button");
	} finally {
		await context.close();
	}
}

export const chunkFlows = [{ name: "failed chunk", run: failedChunk }];
