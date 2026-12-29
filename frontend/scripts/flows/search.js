// The header search (Ctrl+K): it finds a proxy host by name and by forward address, opens its window with the keyboard
// and gives the focus back (also after a quick reopen) without scrolling the page, shows no row above one still
// loading, stays closed over the phone navigation, leads to the filtered lists, asks before it leaves unsaved changes,
// shows a limited user only what their pages show, and keeps the pages when its results chunk cannot load.
import {
	ADMIN_EMAIL,
	cleanUp,
	rowOf,
	signIn,
	uploadCertificate,
	VIEWER_EMAIL,
	windowClosed,
	windowTitled,
} from "./lib.js";

const COUNT = 6;
const nameOf = (number) => `flow-search${number}.example.com`;
const DEAD = "flow-search-dead.example.com";
const CERTIFICATE = "flow-search cert";
const LIST_REQUEST = /\/api\/nginx\/(?:proxy-hosts|redirection-hosts|dead-hosts|streams|certificates|access-lists)\?/u;
const RESULTS_CHUNK = "**/assets/PaletteResults-*.js";
const PROXY_LIST = /\/api\/nginx\/proxy-hosts\?/u;
const PHONE_SHEET = '[data-slot=sidebar][data-mobile="true"][data-state="open"]';
const VIEWPORT = { width: 1440, height: 900 };

const palette = (page) => page.locator("[data-slot=command]");
const item = (page, text) => page.locator("[data-slot=command-item]").filter({ hasText: text });
const searchButton = (page) => page.locator("header button[aria-keyshortcuts]").filter({ visible: true });

async function search(page, text) {
	await searchButton(page).waitFor();
	await page.keyboard.press("Control+k");
	await palette(page).waitFor();
	await page.locator("[data-slot=command-input]").fill(text);
}

// the row Enter would pick
const selected = (page, text) =>
	page.locator('[data-slot=command-item][data-selected="true"]').filter({ hasText: text }).waitFor();

async function pickFirst(page, text) {
	await selected(page, text);
	await page.keyboard.press("Enter");
	await palette(page).waitFor({ state: "detached" });
}

// long enough for a palette or a list request that should not be there to show up
const twoFrames = (page) =>
	page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

// the open window holds the object that was picked, not only one of its type
const windowHolds = (page, name) =>
	page.getByRole("dialog").locator("[data-slot=combobox-chips]").getByText(name, { exact: true }).waitFor();

async function openedWindow(page, title, name) {
	await windowTitled(page, title);
	await windowHolds(page, name);
}

// a promise made before the step that triggers it: should that step throw, its own rejection must not end the runner
function awaitedLater(promise) {
	promise.catch(() => undefined);
	return promise;
}

const focusIsOnSearch = (page) =>
	page.waitForFunction(() => document.activeElement?.hasAttribute("aria-keyshortcuts") === true);

async function createObjects(api) {
	for (let number = 1; number <= COUNT; number++) {
		// biome-ignore lint/performance/noAwaitInLoops: one save after another, each reloads nginx
		await api("POST", "/nginx/proxy-hosts", {
			domain_names: [nameOf(number)],
			forward_scheme: "http",
			forward_host: `10.66.0.${number}`,
			forward_port: 8080,
		});
	}
	await api("POST", "/nginx/dead-hosts", { domain_names: [DEAD] });
	await uploadCertificate(api, CERTIFICATE);
}

async function findAndOpen(page) {
	const requests = [];
	const note = (request) => LIST_REQUEST.test(request.url()) && requests.push(request.url());
	await page.goto("/");
	await searchButton(page).focus();
	page.on("request", note);
	await page.keyboard.press("Enter");
	await palette(page).waitFor();
	await item(page, "Proxy Hosts").waitFor();
	// the results part is mounted: a list it read without a text has been asked for two frames later
	await palette(page).locator("[data-results]").waitFor({ state: "attached" });
	await twoFrames(page);
	if (requests.length > 0) throw new Error(`lists were read before typing: ${requests.join(" ")}`);
	page.off("request", note);

	await page.locator("[data-slot=command-input]").fill(nameOf(2));
	await pickFirst(page, nameOf(2));
	await openedWindow(page, "Edit Proxy Host", nameOf(2));
	// the search stays closed over an open window
	await page.keyboard.press("Control+k");
	await twoFrames(page);
	if ((await palette(page).count()) > 0) throw new Error("the search opened over a window");
	await page.keyboard.press("Escape");
	await windowClosed(page);
	await focusIsOnSearch(page);

	await search(page, "10.66.0.3");
	await pickFirst(page, nameOf(3));
	await openedWindow(page, "Edit Proxy Host", nameOf(3));
	await page.keyboard.press("Escape");
	await windowClosed(page);
	await focusIsOnSearch(page);

	// another type opens its own window
	await search(page, DEAD);
	await pickFirst(page, DEAD);
	await openedWindow(page, "Edit 404 Host", DEAD);
	await page.keyboard.press("Escape");
	await windowClosed(page);
	await focusIsOnSearch(page);

	await search(page, "flow-no-such-host");
	await palette(page).getByText("Nothing found", { exact: true }).waitFor();
	await page.keyboard.press("Escape");
	await palette(page).waitFor({ state: "detached" });
}

// closed and opened again while it is still on its way out: the focus still goes back to where it was before the first
async function reopenQuickly(page) {
	await page.goto("/");
	await searchButton(page).waitFor();
	const link = page.locator('header nav a[href="/"]').filter({ visible: true }).first();
	await link.focus();
	await page.keyboard.press("Control+k");
	await palette(page).waitFor();
	await page.locator("[data-slot=command-input]").fill("flow-reopen");
	// both presses from inside the page: a round trip to the browser between them can outlast the closing animation
	await page.evaluate(async () => {
		const press = () =>
			document.activeElement.dispatchEvent(
				new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }),
			);
		press();
		await new Promise((resolve) => setTimeout(resolve, 0));
		press();
	});
	// the text is still there: it was the same palette, reopened before it was gone
	await page.waitForFunction(() => document.querySelector("[data-slot=command-input]")?.value === "flow-reopen");
	await page.keyboard.press("Escape");
	await palette(page).waitFor({ state: "detached" });
	await page.waitForFunction(() => document.activeElement?.matches('header nav a[href="/"]') === true);
}

// while the first list is still on its way no list below it shows, so the row Enter opens does not move down
async function waitForTheListsAbove(page) {
	let release;
	const held = new Promise((resolve) => {
		release = resolve;
	});
	await page.route(PROXY_LIST, async (route) => {
		await held;
		// a try that failed has moved on: its request is gone, and an error here would stop the whole run
		await route.continue().catch(() => undefined);
	});
	try {
		// a fresh load: no list is in the cache
		await page.goto("/");
		const others = ["dead-hosts", "certificates", "access-lists"].map((list) =>
			awaitedLater(page.waitForResponse((response) => response.url().includes(`/api/nginx/${list}?`))),
		);
		const asked = awaitedLater(page.waitForRequest(PROXY_LIST));
		await search(page, "flow-search");
		await asked;
		await Promise.all(others.map(async (answer) => (await answer).finished()));
		// an absence: there is no state to wait for, so the other answers get 1.5 s to show up wrongly
		await new Promise((resolve) => setTimeout(resolve, 1500));
		await palette(page).getByText("Loading…", { exact: true }).waitFor();
		const early = (await item(page, DEAD).count()) + (await item(page, CERTIFICATE).count());
		if (early > 0) throw new Error("a later list shows while the proxy hosts are still loading");
		release();
		await item(page, DEAD).waitFor();
		await selected(page, nameOf(1));
		await page.keyboard.press("Escape");
		await palette(page).waitFor({ state: "detached" });
	} finally {
		release();
		await page.unroute(PROXY_LIST);
	}
}

// the sidebar layout's navigation on a phone is a sheet: the search stays closed over it
async function closedOverPhoneNavigation({ browser, base, password }) {
	const phone = await signIn(browser, base, ADMIN_EMAIL, password, { width: 390, height: 844 });
	try {
		const { page } = phone;
		await page.evaluate(() => window.localStorage.setItem("npmpro-nav", "sidebar"));
		await page.reload();
		await searchButton(page).waitFor();
		await page.getByRole("button", { name: "Toggle navigation", exact: true }).click();
		await page.locator(PHONE_SHEET).waitFor();
		await page.keyboard.press("Control+k");
		await twoFrames(page);
		if ((await palette(page).count()) > 0) throw new Error("the search opened over the phone navigation");
		// the same key opens it once the sheet is gone
		await page.keyboard.press("Escape");
		await page.locator(PHONE_SHEET).waitFor({ state: "detached" });
		await page.keyboard.press("Control+k");
		await palette(page).waitFor();
		if (phone.errors.length > 0) throw new Error(`page error on the phone: ${phone.errors[0]}`);
	} finally {
		await phone.context.close();
	}
}

// the list took the text of the link: its Search box holds it
async function listIsFiltered(page, text) {
	const box = page.getByRole("textbox", { name: "Search", exact: true }).filter({ visible: true }).first();
	await box.waitFor();
	const value = await box.inputValue();
	if (value !== text) throw new Error(`the list is filtered by "${value}", expected "${text}"`);
}

// with no control focused the focus falls back to the list heading, and the page stays where the user scrolled it;
// the second round starts with the heading still focused from the first
async function keepScrollPosition({ browser, base, password }) {
	// a low window, so the list scrolls
	const low = await signIn(browser, base, ADMIN_EMAIL, password, { width: 1440, height: 420 });
	try {
		const { page } = low;
		await page.goto("/nginx/proxy?q=flow-search");
		await rowOf(page, nameOf(COUNT)).first().waitFor();
		for (const scroll of [250, 200]) {
			// biome-ignore lint/performance/noAwaitInLoops: one round after the other
			await page.evaluate((top) => window.scrollTo(0, top), scroll);
			const before = await page.evaluate(() => window.scrollY);
			if (before === 0) throw new Error("the list page does not scroll");
			await search(page, nameOf(1));
			await pickFirst(page, nameOf(1));
			await openedWindow(page, "Edit Proxy Host", nameOf(1));
			await page.keyboard.press("Escape");
			await windowClosed(page);
			await page.waitForFunction(() => document.activeElement?.hasAttribute("data-list-heading") === true);
			const after = await page.evaluate(() => window.scrollY);
			if (after !== before) throw new Error(`the page scrolled from ${before} to ${after}`);
		}
		// opened and closed without a pick: the search itself gives the heading the focus back
		await page.evaluate(() => window.scrollTo(0, 150));
		const before = await page.evaluate(() => window.scrollY);
		await search(page, "");
		await page.keyboard.press("Escape");
		await palette(page).waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement?.hasAttribute("data-list-heading") === true);
		const after = await page.evaluate(() => window.scrollY);
		if (after !== before) throw new Error(`closing the search scrolled the page from ${before} to ${after}`);
		if (low.errors.length > 0) throw new Error(`page error in the low window: ${low.errors[0]}`);
	} finally {
		await low.context.close();
	}
}

async function leadToLists(page) {
	await search(page, "flow-search");
	await item(page, `Show all ${COUNT}`).waitFor();
	const hosts = await item(page, "10.66.0.").count();
	if (hosts !== 5) throw new Error(`the search shows ${hosts} proxy hosts, expected 5`);
	await item(page, `Show all ${COUNT}`).click();
	await page.waitForURL("**/nginx/proxy?q=flow-search");
	await listIsFiltered(page, "flow-search");
	for (let number = 1; number <= COUNT; number++) {
		// biome-ignore lint/performance/noAwaitInLoops: one row after another
		await rowOf(page, nameOf(number)).first().waitFor();
	}
	await search(page, CERTIFICATE);
	await pickFirst(page, CERTIFICATE);
	await page.waitForURL((url) => url.pathname === "/certificates" && url.searchParams.get("q") === CERTIFICATE);
	await rowOf(page, CERTIFICATE).first().waitFor();
	await listIsFiltered(page, CERTIFICATE);
}

async function keepUnsavedChanges(page) {
	await page.goto("/settings/authentication");
	const field = page.locator("#oidc-redirectDomain");
	await field.fill("flow-unsaved.example.com");
	// a window opens over the page: no question
	await search(page, nameOf(1));
	await pickFirst(page, nameOf(1));
	await openedWindow(page, "Edit Proxy Host", nameOf(1));
	await page.keyboard.press("Escape");
	await windowClosed(page);
	// a list is another page: the question comes, and keeping stays
	await search(page, CERTIFICATE);
	await pickFirst(page, CERTIFICATE);
	const question = page.getByRole("alertdialog");
	await question.waitFor();
	await page.keyboard.press("Escape");
	await question.waitFor({ state: "detached" });
	if (!page.url().endsWith("/settings/authentication")) throw new Error("the page was left without an answer");
	if ((await field.inputValue()) !== "flow-unsaved.example.com") throw new Error("the unsaved change is lost");
	await field.fill("");
}

async function limitedUser({ browser, base, admin: { api }, viewerPassword }) {
	const viewer = (await api("GET", "/users")).find((row) => row.email === VIEWER_EMAIL);
	const { visibility, proxy_hosts, redirection_hosts, dead_hosts, streams, access_lists, certificates } = (
		await api("GET", `/users/${viewer.id}?expand=permissions`)
	).permissions;
	const before = {
		visibility,
		proxy_hosts,
		redirection_hosts,
		dead_hosts,
		streams,
		access_lists,
		certificates,
	};
	let user;
	try {
		await api("PUT", `/users/${viewer.id}/permissions`, { ...before, dead_hosts: "hidden" });
		user = await signIn(browser, base, VIEWER_EMAIL, viewerPassword);
		const { page } = user;
		const requests = [];
		page.on("request", (request) => requests.push(request.url()));
		await search(page, "flow-search");
		await item(page, `Show all ${COUNT}`).waitFor();
		await item(page, CERTIFICATE).waitFor();
		if ((await item(page, DEAD).count()) > 0) throw new Error("the viewer finds a host of a hidden section");
		if (requests.some((url) => url.includes("/nginx/dead-hosts")))
			throw new Error("the search asks for a list the viewer may not see");
		await page.locator("[data-slot=command-input]").fill(nameOf(4));
		await pickFirst(page, nameOf(4));
		await openedWindow(page, "View Proxy Host", nameOf(4));
		if (user.errors.length > 0) throw new Error(`page error for the viewer: ${user.errors[0]}`);
	} finally {
		await user?.context.close();
		await api("PUT", `/users/${viewer.id}/permissions`, before);
	}
}

async function headerSearch(env) {
	const { page, api } = env.admin;
	try {
		await createObjects(api);
		await findAndOpen(page);
		await reopenQuickly(page);
		await waitForTheListsAbove(page);
		await closedOverPhoneNavigation(env);
		await keepScrollPosition(env);
		await leadToLists(page);
		await keepUnsavedChanges(page);
		await limitedUser(env);
	} finally {
		await cleanUp(api);
	}
}

async function withoutResults({ admin, base, browser }) {
	const context = await browser.newContext({
		ignoreHTTPSErrors: true,
		locale: "en-US",
		viewport: VIEWPORT,
		baseURL: base,
		storageState: await admin.context.storageState(),
	});
	try {
		const page = await context.newPage();
		await page.route(RESULTS_CHUNK, (route) => route.abort());
		await page.goto("/");
		let loads = 0;
		page.on("load", () => loads++);
		await search(page, "access");
		// shown in the list, and in the line a screen reader reads
		for (const part of ["[data-slot=command-list]", "[role=status]"]) {
			// biome-ignore lint/performance/noAwaitInLoops: one after the other
			await palette(page).locator(part).getByText("Could not be loaded", { exact: true }).waitFor();
		}
		// no reload follows, which could lose unsaved changes
		await page.waitForEvent("load", { timeout: 2000 }).catch(() => null);
		if (loads > 0) throw new Error("the page reloaded when the results could not be loaded");
		await pickFirst(page, "Access Lists");
		await page.waitForURL("**/access");
	} finally {
		await context.close();
	}
}

export const searchFlows = [
	{ name: "header search", run: headerSearch },
	{ name: "header search without its results", run: withoutResults },
];
