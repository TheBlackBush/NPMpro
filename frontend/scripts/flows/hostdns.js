// The host record option on the DNS tab of a host window (item 46): a new host (Details says to save first, the tab
// lists the names, the plan loads when the tab is first opened), a Save refused until the reach is confirmed (the tab
// opens, carries the error count and the box has the focus) and the request body of a tick, the summary line on
// Details and Check again, the buttons of a name that already holds a record, an orphan of a removed name, the same
// tab in a redirection and a 404 host, the View window of a limited user and the managed and orphan rows of the Dynamic
// DNS list. CI has no public address and calls no provider: the plan, the reach probe, the host's checks and record
// states and the list are routed answers where the flow needs a state the instance cannot make. The flow creates its
// data as flow-... and removes it, also when a step fails.
import {
	addDomain,
	cleanUp,
	rowAction,
	rowOf,
	signIn,
	VIEWER_EMAIL,
	windowClosed,
	windowTitled,
	withToast,
} from "./lib.js";

const CREDENTIAL = "flow-hr";
const ZONE = "flow-hr.example";
const NAME_A = "a.flow-hr.example";
// no credential covers this one; the flow- label keeps it inside the flows' cleanup
const NAME_B = "b.flow-other.example";
const NAME_C = "c.flow-hr.example";
const ORPHAN = "orphan.flow-hr.example";
// the names of the redirection and the 404 host start with flow- so that the cleanup finds them
const REDIRECT_NAME = "flow-r.flow-hr.example";
const DEAD_NAME = "flow-d.flow-hr.example";
const PUBLIC_ADDRESS = "203.0.113.7";
const FOUND_ADDRESS = "198.51.100.9";
const PLAN_ROUTE = "**/api/nginx/dns-check/plan";
const REACH_ROUTE = "**/api/nginx/dns-check/reach";
const CHECKS_ROUTE = /\/api\/nginx\/dns-check\/hosts(?:\?.*)?$/u;
const DDNS_LIST = /\/api\/nginx\/ddns-records(?:\?.*)?$/u;
const HOST_RECORD_ACTION = /\/ddns-records\/\d+\/(?:adopt|leave|remove-at-provider)$/u;
const OPEN_HOST = /^Open host/u;
const PROXY_HOSTS_ROUTE = /\/api\/nginx\/proxy-hosts(?:\?.*)?$/u;
const CHECKED_TEXT = /^Checked /u;
const ROW_MENU = /^Actions for /u;
const NO_CREDENTIAL = "No saved credential covers this name";
const CONFIRM_BOX = "I checked from outside that ports 80 and 443 reach this server";
const CONFIRM_NEEDED = "Confirm that you checked from outside that ports 80 and 443 reach this server";
const NO_RIGHT = "Creating a DNS record needs the right to manage certificates";
const SAVE_ADVICE = "Save the host, then check again";
const CHANGED = "The names changed since this check";
const SAVE_FIRST = "Save the host first to check";
const OPEN_TAB = "Open the DNS tab";
const NO_NAMES = "Add a domain name on the Details tab to see its DNS here.";
const FAKE_MANAGED = 900_001;
const FAKE_ORPHAN = 900_002;
const FIRST_CHECK = "2026-11-29T10:00:00.000Z";
const SECOND_CHECK = "2026-11-30T12:34:56.000Z";

const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });

// what the plan route answers for a name
const planOf = (name) =>
	name.endsWith(`.${ZONE}`)
		? {
				name,
				available: true,
				reason: null,
				message: null,
				covered_by: null,
				credential: { id: 1, name: CREDENTIAL },
				zone: ZONE,
				provider_label: "Cloudflare",
				address: PUBLIC_ADDRESS,
				ipv6_address: null,
				ttl: 300,
				proxied_allowed: false,
				existing: null,
			}
		: {
				name,
				available: false,
				reason: "error.host-dns-no-credential",
				message: NO_CREDENTIAL,
				covered_by: null,
				credential: null,
				zone: null,
				provider_label: null,
				address: null,
				ipv6_address: null,
				ttl: null,
				proxied_allowed: false,
				existing: null,
			};

const planAnswer = (names) => ({
	address: PUBLIC_ADDRESS,
	ipv6_address: null,
	host_disabled: false,
	names: names.map(planOf),
});

// the plan route, answered here, with the number of requests it got
async function routePlan(page) {
	const seen = { count: 0 };
	const handler = (route) => {
		seen.count += 1;
		return route.fulfill(json(planAnswer(route.request().postDataJSON().names)));
	};
	await page.route(PLAN_ROUTE, handler);
	return { seen, stop: () => page.unroute(PLAN_ROUTE, handler) };
}

// the state of a name that already holds another record at the provider
const existsState = (name) => ({
	name,
	state: "exists",
	origin: null,
	record_id: FAKE_MANAGED,
	ipv6: false,
	message: `A ${FOUND_ADDRESS} already exists here`,
	reason: "host-dns.exists",
	covered_by: null,
	found: [{ type: "A", values: [FOUND_ADDRESS] }],
	adopt_allowed: true,
});

// a host's check as the check route answers it: one state per name
const checkEntry = (type, id, checkedOn, states) => ({
	type,
	id,
	checked_on: checkedOn,
	names: Object.entries(states).map(([name, state]) => ({
		name,
		state,
		via: null,
		proxied: false,
		ipv4: { found: state === "here" ? [PUBLIC_ADDRESS] : [], public: PUBLIC_ADDRESS },
		ipv6: { found: [], public: null },
		reason: null,
		message: null,
	})),
});

// a host's GET answered with the states of its names
async function routeHostStates(page, hostId, states, path = "proxy-hosts") {
	const route = new RegExp(`/api/nginx/${path}/${hostId}(\\?.*)?$`, "u");
	const handler = async (one) => {
		if (one.request().method() !== "GET") return one.fallback();
		const answer = await one.fetch();
		return one.fulfill({ response: answer, json: { ...(await answer.json()), npmpro_dns_records: states } });
	};
	await page.route(route, handler);
	return () => page.unroute(route, handler);
}

// the checks route: GET lists the stored checks, POST (Check again) answers with the next ones
async function routeChecks(page, { stored, next }) {
	const sent = [];
	const handler = (route) => {
		if (route.request().method() === "POST") {
			sent.push(route.request().postDataJSON());
			return route.fulfill(json(next()));
		}
		return route.fulfill(json(stored()));
	};
	await page.route(CHECKS_ROUTE, handler);
	return { sent, stop: () => page.unroute(CHECKS_ROUTE, handler) };
}

const recordLine = (page, name) =>
	page.getByRole("dialog").locator(`[data-dns-records] [data-dns-record="${name}"]`).filter({ visible: true });
const boxOf = (line, name) => line.getByRole("checkbox", { name: `Create record: ${name}`, exact: true });
const tabOf = (dialog) => dialog.locator("[role=tab][data-tab=dns]");
const paneOf = (dialog) => dialog.locator('[role=tabpanel][id$="-content-dns"]');
const summaryOf = (dialog) => dialog.locator("[data-dns-summary]");
const checkButton = (dialog) => dialog.locator("[data-dns-check-button]");

// two animation frames: what a render would have sent by now has been sent
const settle = (page) =>
	page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
// more frames than the DNS tab waits for its error box: a focus move it would make has been made by now
const settleLong = (page) =>
	page.evaluate(
		() =>
			new Promise((done) => {
				let left = 20;
				const next = () => {
					left -= 1;
					if (left <= 0) done();
					else requestAnimationFrame(next);
				};
				requestAnimationFrame(next);
			}),
	);
const activeTab = (page) =>
	page.evaluate(() => {
		const active = document.activeElement;
		return active?.getAttribute("role") === "tab" ? active.dataset.tab : `${active?.tagName}#${active?.id}`;
	});

async function closeWindow(page, dialog) {
	await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
	const ask = page.getByRole("alertdialog");
	const question = await ask
		.getByRole("heading", { name: "Unsaved changes" })
		.waitFor({ timeout: 3000 })
		.then(
			() => true,
			() => false,
		);
	if (question) await ask.getByRole("button", { name: "Discard changes", exact: true }).click();
	await windowClosed(page);
}

// a host's window opened from its list on a fresh page load (so no cached plan or check is left over); the Details
// tab with its summary line is showing
async function openHost(page, name, title = "Edit Proxy Host", route = "/nginx/proxy") {
	await page.goto(route);
	await rowAction(page, name, title.startsWith("View") ? "View" : "Edit");
	await windowTitled(page, title);
	const dialog = page.getByRole("dialog");
	await summaryOf(dialog).waitFor();
	return dialog;
}

// the DNS tab opened with the summary's link; the focus lands inside the tab's pane
async function openDnsTab(page, dialog) {
	await dialog.getByRole("button", { name: OPEN_TAB, exact: true }).click();
	await page.waitForFunction(
		() =>
			document.querySelector("[role=dialog] [role=tab][data-tab=dns]")?.getAttribute("aria-selected") ===
				"true" &&
			document
				.querySelector('[role=dialog] [role=tabpanel][id$="-content-dns"]')
				?.contains(document.activeElement),
	);
	await dialog.locator("[data-dns-records]").waitFor();
}

// a question that sends nothing: it opens, says what it asks, and Cancel leaves everything as it was
async function askAndCancel(page, { trigger, title, sent }) {
	await trigger.click();
	const ask = page.getByRole("alertdialog");
	await ask.getByRole("heading", { name: title, exact: true }).waitFor();
	if (sent.length > 0) throw new Error(`${title}: a request was sent before the answer: ${sent[0]}`);
	await ask.getByRole("button", { name: "Cancel", exact: true }).click();
	await ask.waitFor({ state: "detached" });
	if (sent.length > 0) throw new Error(`${title}: Cancel sent ${sent[0]}`);
}

const expectCount = (what, seen, wanted) => {
	if (seen.count !== wanted) throw new Error(`${what}: ${seen.count} plan requests, expected ${wanted}`);
};

// 0: a new host window with no names yet: the DNS tab says to add a name instead of an empty table; the link puts the
// focus on the pane and the pane stays a Tab stop (its tabindex is left as it was)
async function noNames({ admin }) {
	const { page } = admin;
	await page.goto("/nginx/proxy");
	await page.getByRole("button", { name: "Add Proxy Host", exact: true }).first().click();
	await windowTitled(page, "Add Proxy Host");
	const dialog = page.getByRole("dialog");
	await summaryOf(dialog).waitFor();
	// leave the empty Domain Names first: its required message shows on blur and moves the link down
	await dialog.locator("input[name=forwardHost]").click();
	await dialog.getByRole("button", { name: OPEN_TAB, exact: true }).click();
	await page.waitForFunction(
		() =>
			document.querySelector("[role=dialog] [role=tab][data-tab=dns]")?.getAttribute("aria-selected") === "true",
	);
	await settleLong(page);
	const landed = await page.evaluate(
		() => document.querySelector('[role=dialog] [role=tabpanel][id$="-content-dns"]') === document.activeElement,
	);
	if (!landed) throw new Error(`the link put the focus on ${await activeTab(page)}, not on the DNS pane`);
	const tabIndex = await paneOf(dialog).getAttribute("tabindex");
	if (tabIndex !== "0") throw new Error(`the DNS pane's tabindex is ${tabIndex} after the link, expected 0`);
	// the pane is still reached with Tab from its tab
	await tabOf(dialog).focus();
	await page.keyboard.press("Tab");
	const reached = await page.evaluate(
		() => document.activeElement === document.querySelector('[role=dialog] [role=tabpanel][id$="-content-dns"]'),
	);
	if (!reached) throw new Error(`Tab from the DNS tab went to ${await activeTab(page)}, not to its pane`);
	await paneOf(dialog).locator("[data-dns-empty]").filter({ hasText: NO_NAMES }).waitFor();
	if ((await dialog.locator("[data-dns-records]").filter({ visible: true }).count()) !== 0)
		throw new Error("a window with no names shows the names table");
	await closeWindow(page, dialog);
	console.log("host dns record: a window with no names says to add one, its pane stays a Tab stop");
}

// 1: a new host with two names: Details says to save first, the tab lists both names with Check again off, the plan
// loads when the tab is first opened (not before), a tick shows the probe, the confirmation box and what Save creates,
// and the save sends the tick (the answer is routed: the instance has no public address and no real provider)
async function newHost({ admin }, saved) {
	const { page } = admin;
	const plan = await routePlan(page);
	let reach = { result: "could-not-confirm", port: 80, detail: null, address: PUBLIC_ADDRESS };
	const reachHandler = (route) => route.fulfill(json(reach));
	await page.route(REACH_ROUTE, reachHandler);
	let body = null;
	const postHandler = (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		body = route.request().postDataJSON();
		return route.fulfill(json(saved));
	};
	await page.route(PROXY_HOSTS_ROUTE, postHandler);
	try {
		await page.goto("/nginx/proxy");
		await page.getByRole("button", { name: "Add Proxy Host", exact: true }).first().click();
		await windowTitled(page, "Add Proxy Host");
		const dialog = page.getByRole("dialog");
		await addDomain(dialog, NAME_A);
		await addDomain(dialog, NAME_B);
		await dialog.locator("input[name=forwardHost]").fill("127.0.0.1");
		await dialog.locator("input[name=forwardPort]").fill("8080");
		// Details: the summary says to save first, there is no host switch any more
		await summaryOf(dialog).locator("[data-dns-save-first]").filter({ hasText: SAVE_FIRST }).waitFor();
		if ((await dialog.getByRole("switch", { name: "Create DNS records for this host" }).count()) !== 0)
			throw new Error("the host record switch is still on Details");
		if ((await dialog.locator("[data-dns-records]").filter({ visible: true }).count()) !== 0)
			throw new Error("the names are listed on Details");
		await settle(page);
		expectCount("a new host before the DNS tab is opened", plan.seen, 0);
		await openDnsTab(page, dialog);
		// the tab: both names, Check again off with the reason, nothing checked
		const lineA = recordLine(page, NAME_A);
		const lineB = recordLine(page, NAME_B);
		await lineA.waitFor();
		await lineB.waitFor();
		if (!(await checkButton(dialog).isDisabled())) throw new Error("Check again is on for a new host");
		await paneOf(dialog).locator("[data-dns-tab-save-first]").filter({ hasText: SAVE_FIRST }).waitFor();
		await lineA.getByText("Not checked yet", { exact: true }).waitFor();
		// the plan: one request when the tab opened, the boxes follow it
		const boxA = boxOf(lineA, NAME_A);
		const boxB = boxOf(lineB, NAME_B);
		await page.waitForFunction(
			(label) => document.querySelector(`[role=dialog] [aria-label="${label}"]`)?.disabled === false,
			`Create record: ${NAME_A}`,
		);
		await lineB.getByText(NO_CREDENTIAL, { exact: true }).waitFor();
		if ((await boxB.count()) !== 0) throw new Error("the name without a credential has a box");
		if (await boxA.isChecked()) throw new Error("the covered name is ticked before a click");
		expectCount("the first open of the DNS tab", plan.seen, 1);
		// back to Details and again: the plan is not asked for again
		await dialog.locator("[role=tab][data-tab=details]").click();
		await summaryOf(dialog).waitFor();
		await openDnsTab(page, dialog);
		await settle(page);
		expectCount("the second visit of the DNS tab", plan.seen, 1);

		// no public address at the probe: the name is unticked and says so
		reach = { result: "no-public-address", port: null, detail: null, address: null };
		await boxA.click();
		await lineA.locator("[data-dns-reach=no-public-address]").waitFor();
		if (await boxA.isChecked()) throw new Error("a name with no public address stays ticked");
		// the probe could not confirm: the probe text, the confirmation box, the line of what Save will create
		reach = { result: "could-not-confirm", port: 80, detail: null, address: PUBLIC_ADDRESS };
		await boxA.click();
		await lineA.locator("[data-dns-reach=could-not-confirm]").waitFor();
		const confirm = dialog.getByRole("checkbox", { name: CONFIRM_BOX, exact: true });
		await confirm.waitFor();
		const created = await dialog.locator("[data-dns-will-create]").textContent();
		for (const part of [PUBLIC_ADDRESS, "TTL 300", "Cloudflare", ZONE, "after Save"]) {
			if (!created.includes(part)) throw new Error(`the will-create line lacks ${part}: ${created}`);
		}
		await confirm.click();
		if (!(await confirm.isChecked())) throw new Error("the confirmation box did not tick");
		// the save sends the tick (and only it); the window closes
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		await windowClosed(page);
		if (JSON.stringify(body?.npmpro_dns_records) !== JSON.stringify([{ name: NAME_A, reach_confirmed: true }]))
			throw new Error(`the new host's save asked for ${JSON.stringify(body?.npmpro_dns_records)}`);
		console.log("host dns record: a new host's tab, its plan request and its save are as expected");
	} finally {
		await page.unroute(PROXY_HOSTS_ROUTE, postHandler);
		await page.unroute(REACH_ROUTE, reachHandler);
		await plan.stop();
	}
}

// 2: a saved host: a Save without the confirmation is refused, the DNS tab opens with its error count and the box has
// the focus, nothing is sent; the confirmed save sends the same body the card era's window sent for these ticks
async function tickAndSave({ admin }, hostId) {
	const { page, api } = admin;
	const plan = await routePlan(page);
	const reachHandler = (route) =>
		route.fulfill(json({ result: "could-not-confirm", port: 80, detail: null, address: PUBLIC_ADDRESS }));
	await page.route(REACH_ROUTE, reachHandler);
	try {
		const dialog = await openHost(page, NAME_A);
		// Details shows no check yet and asks nothing of the provider
		await summaryOf(dialog).getByText("2 not checked", { exact: true }).waitFor();
		await settle(page);
		expectCount("a saved host's Details tab", plan.seen, 0);
		await openDnsTab(page, dialog);
		const lineA = recordLine(page, NAME_A);
		const boxA = boxOf(lineA, NAME_A);
		await page.waitForFunction(
			(label) => document.querySelector(`[role=dialog] [aria-label="${label}"]`)?.disabled === false,
			`Create record: ${NAME_A}`,
		);
		expectCount("the first open of a saved host's DNS tab", plan.seen, 1);
		if ((await dialog.locator("[data-dns-tab-save-first]").count()) !== 0)
			throw new Error("a saved host says to save first");
		if (await checkButton(dialog).isDisabled()) throw new Error("Check again is off for a saved host");
		await boxA.click();
		await lineA.locator("[data-dns-reach=could-not-confirm]").waitFor();
		const confirm = dialog.getByRole("checkbox", { name: CONFIRM_BOX, exact: true });
		await confirm.waitFor();

		// Save from Details without the confirmation: refused, nothing is sent, the tab opens with its error count
		// and the box says why and has the focus
		await dialog.locator("[role=tab][data-tab=details]").click();
		await summaryOf(dialog).waitFor();
		const sent = [];
		const watch = (request) => {
			if (request.method() === "PUT" && request.url().includes(`/api/nginx/proxy-hosts/${hostId}`))
				sent.push(request.url());
		};
		page.on("request", watch);
		try {
			await dialog.getByRole("button", { name: "Save", exact: true }).click();
			await page.waitForFunction(
				() =>
					document.querySelector("[role=dialog] [role=tab][data-tab=dns]")?.getAttribute("aria-selected") ===
					"true",
			);
			await tabOf(dialog).getByText("1", { exact: true }).waitFor();
			await recordLine(page, NAME_A)
				.locator("[data-dns-reach-error]")
				.filter({ hasText: CONFIRM_NEEDED })
				.waitFor();
			await page.waitForFunction(() => document.activeElement?.id?.startsWith("dns-reach-"));
			if (sent.length > 0) throw new Error("a save without the confirmation was sent");
		} finally {
			page.off("request", watch);
		}
		// the focus moved once for that save: arrowing from Details onto the DNS tab, or clicking it again, leaves the
		// focus on the tab (the reach box still waits for its tick)
		await dialog.locator("[role=tab][data-tab=details]").click();
		await summaryOf(dialog).waitFor();
		await dialog.locator("[role=tab][data-tab=details]").focus();
		await page.keyboard.press("ArrowRight");
		await page.waitForFunction(
			() =>
				document.querySelector("[role=dialog] [role=tab][data-tab=dns]")?.getAttribute("aria-selected") ===
				"true",
		);
		await settleLong(page);
		if ((await activeTab(page)) !== "dns")
			throw new Error(`ArrowRight onto the DNS tab moved the focus to ${await activeTab(page)}`);
		await dialog.locator("[role=tab][data-tab=details]").click();
		await summaryOf(dialog).waitFor();
		await tabOf(dialog).click();
		await settleLong(page);
		if ((await activeTab(page)) !== "dns")
			throw new Error(`a click on the DNS tab moved the focus to ${await activeTab(page)}`);
		await confirm.click();
		await lineA.locator("[data-dns-reach-error]").waitFor({ state: "detached" });
		await tabOf(dialog).getByText("1", { exact: true }).waitFor({ state: "detached" });

		// the confirmed tick is sent; a name the answer refuses is named in a warning as the window closes. The save is
		// answered here (the instance has no public address and the flow's credential no real provider)
		const saved = await api("GET", `/nginx/proxy-hosts/${hostId}`);
		let body = null;
		const refusedState = {
			name: NAME_A,
			state: "unavailable",
			origin: null,
			record_id: null,
			ipv6: null,
			message: NO_RIGHT,
			reason: "error.host-dns-no-right",
			covered_by: null,
			found: null,
			adopt_allowed: null,
		};
		const putHandler = (route) => {
			if (route.request().method() !== "PUT") return route.fallback();
			body = route.request().postDataJSON();
			return route.fulfill(json({ ...saved, npmpro_dns_records: [refusedState] }));
		};
		const putRoute = new RegExp(`/api/nginx/proxy-hosts/${hostId}(\\?.*)?$`, "u");
		await page.route(putRoute, putHandler);
		try {
			await withToast(page, `No DNS record for ${NAME_A}: ${NO_RIGHT}`, () =>
				dialog.getByRole("button", { name: "Save", exact: true }).click(),
			);
			await windowClosed(page);
		} finally {
			await page.unroute(putRoute, putHandler);
		}
		// the card era's body for the same ticks (name A ticked, the reach confirmed, no options)
		if (JSON.stringify(body?.npmpro_dns_records) !== JSON.stringify([{ name: NAME_A, reach_confirmed: true }]))
			throw new Error(`the save asked for ${JSON.stringify(body?.npmpro_dns_records)}`);
		console.log("host dns record: a save without the confirmation was refused in the window");
		if ((await api("GET", "/nginx/ddns-records")).some((row) => row.name === NAME_A))
			throw new Error("a record was made for a refused name");
	} finally {
		await page.unroute(REACH_ROUTE, reachHandler);
		await plan.stop();
	}
}

// 3: the summary line and Check again: stored checks show as counts on Details and as states on the tab; Check again
// (answered here) replaces both and the checked time; a name added on Details says the names changed
async function summaryAndCheck({ admin }, hostId) {
	const { page } = admin;
	let current = checkEntry("proxy", hostId, FIRST_CHECK, { [NAME_A]: "here", [NAME_B]: "none" });
	const checks = await routeChecks(page, {
		stored: () => [current],
		next: () => {
			current = checkEntry("proxy", hostId, SECOND_CHECK, { [NAME_A]: "elsewhere", [NAME_B]: "none" });
			return [current];
		},
	});
	const plan = await routePlan(page);
	try {
		const dialog = await openHost(page, NAME_A);
		const summary = summaryOf(dialog);
		await summary.locator("[data-dns-state=here]").getByText("Reaches this instance: 1", { exact: true }).waitFor();
		await summary.locator("[data-dns-state=none]").getByText("No address: 1", { exact: true }).waitFor();
		if ((await summary.locator("[data-dns-state=elsewhere]").count()) !== 0)
			throw new Error("the summary shows a state no name has");
		await openDnsTab(page, dialog);
		const lineA = recordLine(page, NAME_A);
		await lineA.locator("[data-dns-state=here]").waitFor();
		await recordLine(page, NAME_B).locator("[data-dns-state=none]").waitFor();
		const before = await paneOf(dialog).getByText(CHECKED_TEXT).textContent();
		await checkButton(dialog).click();
		await lineA.locator("[data-dns-state=elsewhere]").waitFor();
		await page.waitForFunction(
			(old) =>
				!document.querySelector('[role=dialog] [role=tabpanel][id$="-content-dns"]')?.textContent.includes(old),
			before,
		);
		const after = await paneOf(dialog).getByText(CHECKED_TEXT).textContent();
		if (after === before) throw new Error(`the checked time did not change: ${after}`);
		if (checks.sent.length !== 1 || checks.sent[0].hosts?.[0]?.id !== hostId)
			throw new Error(`Check again sent ${JSON.stringify(checks.sent)}`);
		// Details again: the line follows the new check
		await dialog.locator("[role=tab][data-tab=details]").click();
		await summary.locator("[data-dns-state=elsewhere]").getByText("Points elsewhere: 1", { exact: true }).waitFor();
		if ((await summary.locator("[data-dns-state=here]").count()) !== 0)
			throw new Error("the summary kept the old state");
		if ((await summary.getByText(CHANGED).count()) !== 0) throw new Error("the names changed without a change");
		// a name added on Details: the summary says so (the user can save, so it says to save)
		await addDomain(dialog, NAME_C);
		await summary.getByText(`${CHANGED}. ${SAVE_ADVICE}.`, { exact: true }).waitFor();
		expectCount("the DNS tab's one visit", plan.seen, 1);
		await closeWindow(page, dialog);
	} finally {
		await plan.stop();
		await checks.stop();
	}
}

// 4: a name that holds another record: Adopt and update and Leave alone are in the row menu and each asks first
async function existingRecord({ admin }, hostId) {
	const { page } = admin;
	const sent = [];
	const watch = (request) => {
		if (request.method() === "POST" && HOST_RECORD_ACTION.test(request.url())) sent.push(request.url());
	};
	page.on("request", watch);
	const plan = await routePlan(page);
	const restore = await routeHostStates(page, hostId, [existsState(NAME_A)]);
	try {
		const dialog = await openHost(page, NAME_A);
		await openDnsTab(page, dialog);
		const lineA = recordLine(page, NAME_A);
		await lineA.getByText(`A ${FOUND_ADDRESS} already exists here`, { exact: true }).waitFor();
		const menu = dialog.getByRole("button", { name: `Actions for ${NAME_A}`, exact: true });
		const item = (name) => page.getByRole("menuitem", { name, exact: true });
		await menu.click();
		await item("Adopt and update").waitFor();
		await item("Leave alone").waitFor();
		await askAndCancel(page, { trigger: item("Leave alone"), title: "Leave alone", sent });
		await menu.click();
		await askAndCancel(page, { trigger: item("Adopt and update"), title: "Adopt and update", sent });
		await menu.click();
		await item("Adopt and update").waitFor();
		await page.keyboard.press("Escape");
		await item("Adopt and update").waitFor({ state: "detached" });
		await closeWindow(page, dialog);
	} finally {
		await restore();
		await plan.stop();
		page.off("request", watch);
	}
}

// 4a: a kept record: unticking its box says a save deletes it, ticking it again takes that back
async function untickAndTick({ admin }, hostId) {
	const { page } = admin;
	const kept = { ...existsState(NAME_A), state: "ok", origin: "created", message: null, reason: null, found: null };
	const plan = await routePlan(page);
	// ticking a name again probes it: the server answers
	const reachHandler = (route) =>
		route.fulfill(json({ result: "reachable", port: 80, detail: null, address: PUBLIC_ADDRESS }));
	await page.route(REACH_ROUTE, reachHandler);
	const restore = await routeHostStates(page, hostId, [kept]);
	try {
		const dialog = await openHost(page, NAME_A);
		await openDnsTab(page, dialog);
		const boxA = boxOf(recordLine(page, NAME_A), NAME_A);
		await boxA.waitFor();
		if (!(await boxA.isChecked())) throw new Error("a kept record is not ticked");
		if ((await dialog.locator("[data-dns-off-note]").count()) !== 0)
			throw new Error("the off note shows before a change");
		await boxA.click();
		await dialog.locator("[data-dns-off-note]").waitFor();
		await boxA.click();
		await dialog.locator("[data-dns-off-note]").waitFor({ state: "detached" });
		if (!(await boxA.isChecked())) throw new Error("ticking again did not restore the kept record");
		await closeWindow(page, dialog);
	} finally {
		await restore();
		await page.unroute(REACH_ROUTE, reachHandler);
		await plan.stop();
	}
}

// 4b: a host whose only row is an orphan of a name it no longer has: the tab lists it under "Names this host no
// longer has", and a delete at the provider that is refused again is a warning, never "deleted"
async function orphanLeftOver({ admin }, hostId) {
	const { page } = admin;
	const orphan = {
		name: ORPHAN,
		state: "orphan",
		origin: "created",
		record_id: FAKE_ORPHAN,
		ipv6: false,
		message: "HTTP 401 at the provider",
		reason: null,
		covered_by: null,
		found: null,
		adopt_allowed: null,
	};
	const plan = await routePlan(page);
	const removeRoute = new RegExp(`/api/nginx/ddns-records/${FAKE_ORPHAN}/remove-at-provider$`, "u");
	const removeHandler = (route) => route.fulfill(json(orphan));
	await page.route(removeRoute, removeHandler);
	const restore = await routeHostStates(page, hostId, [orphan]);
	try {
		const dialog = await openHost(page, NAME_A);
		await openDnsTab(page, dialog);
		if ((await dialog.locator("[data-dns-off-note]").count()) !== 0)
			throw new Error("the off note shows for a host whose save deletes nothing");
		const left = dialog.locator("[data-dns-left-over]");
		await dialog.getByRole("heading", { name: "Names this host no longer has", exact: true }).waitFor();
		const line = left.locator(`[data-dns-record="${ORPHAN}"]`);
		await line.getByText("HTTP 401 at the provider", { exact: true }).waitFor();
		if ((await dialog.locator(`[data-dns-records] [data-dns-record="${ORPHAN}"]`).count()) !== 0)
			throw new Error("an orphan is a row of the names table");
		await line.locator("[data-dns-record-action=remove]").click();
		const ask = page.getByRole("alertdialog");
		await ask.getByRole("heading", { name: "Delete at the provider again", exact: true }).waitFor();
		await withToast(page, "HTTP 401 at the provider", () =>
			ask.getByRole("button", { name: "Delete at the provider again", exact: true }).click(),
		);
		if (
			(await page
				.locator("[data-sonner-toast]")
				.filter({ hasText: `Record of ${ORPHAN} deleted` })
				.count()) > 0
		)
			throw new Error("a refused delete at the provider said deleted");
		await closeWindow(page, dialog);
	} finally {
		await restore();
		await plan.stop();
		await page.unroute(removeRoute, removeHandler);
	}
}

// 5: the same tab in a redirection and in a 404 host: one name, a tick, the confirmation, the save and its body
async function otherTypes({ admin }) {
	const { page, api } = admin;
	const plan = await routePlan(page);
	const reachHandler = (route) =>
		route.fulfill(json({ result: "could-not-confirm", port: 80, detail: null, address: PUBLIC_ADDRESS }));
	await page.route(REACH_ROUTE, reachHandler);
	const kinds = [
		{
			path: "redirection-hosts",
			route: "/nginx/redirection",
			title: "Edit Redirection Host",
			name: REDIRECT_NAME,
			create: {
				domain_names: [REDIRECT_NAME],
				forward_domain_name: "target.example.org",
				forward_http_code: 301,
			},
		},
		{
			path: "dead-hosts",
			route: "/nginx/404",
			title: "Edit 404 Host",
			name: DEAD_NAME,
			create: { domain_names: [DEAD_NAME] },
		},
	];
	try {
		for (const kind of kinds) {
			// biome-ignore lint/performance/noAwaitInLoops: one host type after another
			const host = await api("POST", `/nginx/${kind.path}`, kind.create);
			const before = plan.seen.count;
			const dialog = await openHost(page, kind.name, kind.title, kind.route);
			await summaryOf(dialog).getByText("1 not checked", { exact: true }).waitFor();
			await settle(page);
			expectCount(`${kind.title} Details`, { count: plan.seen.count - before }, 0);
			await openDnsTab(page, dialog);
			const line = recordLine(page, kind.name);
			const box = boxOf(line, kind.name);
			await page.waitForFunction(
				(label) => document.querySelector(`[role=dialog] [aria-label="${label}"]`)?.disabled === false,
				`Create record: ${kind.name}`,
			);
			expectCount(`${kind.title} first DNS tab open`, { count: plan.seen.count - before }, 1);
			await box.click();
			const confirm = dialog.getByRole("checkbox", { name: CONFIRM_BOX, exact: true });
			await confirm.waitFor();
			await confirm.click();
			const saved = await api("GET", `/nginx/${kind.path}/${host.id}`);
			let body = null;
			const putRoute = new RegExp(`/api/nginx/${kind.path}/${host.id}(\\?.*)?$`, "u");
			const putHandler = (route) => {
				if (route.request().method() !== "PUT") return route.fallback();
				body = route.request().postDataJSON();
				return route.fulfill(json({ ...saved, npmpro_dns_records: [] }));
			};
			await page.route(putRoute, putHandler);
			try {
				await dialog.getByRole("button", { name: "Save", exact: true }).click();
				await windowClosed(page);
			} finally {
				await page.unroute(putRoute, putHandler);
			}
			if (
				JSON.stringify(body?.npmpro_dns_records) !==
				JSON.stringify([{ name: kind.name, reach_confirmed: true }])
			)
				throw new Error(`${kind.title}: the save asked for ${JSON.stringify(body?.npmpro_dns_records)}`);
		}
		console.log("host dns record: the redirection and the 404 host tabs save their tick");
	} finally {
		await page.unroute(REACH_ROUTE, reachHandler);
		await plan.stop();
	}
}

// 6: the View window of a limited user: states and Check again, no boxes and no changing items, no plan request, and
// names that changed since the check are not said to need a save (this user cannot save)
async function viewOnly({ browser, base, viewerPassword }, hostId) {
	const viewer = await signIn(browser, base, VIEWER_EMAIL, viewerPassword);
	try {
		const { page } = viewer;
		const plan = await routePlan(page);
		const orphan = { ...existsState(ORPHAN), state: "orphan", origin: "created", record_id: FAKE_ORPHAN };
		await routeHostStates(page, hostId, [existsState(NAME_A), orphan]);
		// the stored check looked at one name of the two: the names changed since it
		let current = checkEntry("proxy", hostId, FIRST_CHECK, { [NAME_A]: "here" });
		const checks = await routeChecks(page, {
			stored: () => [current],
			next: () => {
				current = checkEntry("proxy", hostId, SECOND_CHECK, { [NAME_A]: "elsewhere", [NAME_B]: "none" });
				return [current];
			},
		});
		const dialog = await openHost(page, NAME_A, "View Proxy Host");
		const summary = summaryOf(dialog);
		await summary.getByText(CHANGED).waitFor();
		if ((await summary.getByText(SAVE_ADVICE).count()) !== 0)
			throw new Error("the View window's summary tells the user to save");
		await openDnsTab(page, dialog);
		const lineA = recordLine(page, NAME_A);
		await lineA.waitFor();
		await lineA.getByText(`A ${FOUND_ADDRESS} already exists here`, { exact: true }).waitFor();
		await lineA.locator("[data-dns-state=here]").waitFor();
		const pane = paneOf(dialog);
		await pane.getByText(CHANGED).waitFor();
		if ((await pane.getByText(SAVE_ADVICE).count()) !== 0)
			throw new Error("the View window's tab tells the user to save");
		if ((await dialog.locator("[data-dns-records] [role=checkbox]").count()) !== 0)
			throw new Error("the View window shows record boxes");
		if ((await dialog.getByRole("columnheader", { name: "Create record" }).count()) !== 0)
			throw new Error("the View window shows the Create record column");
		if ((await dialog.getByRole("button", { name: ROW_MENU }).count()) !== 0)
			throw new Error("the View window has a row menu");
		await dialog.locator(`[data-dns-left-over] [data-dns-record="${ORPHAN}"]`).waitFor();
		if ((await dialog.locator("[data-dns-record-action]").count()) !== 0)
			throw new Error("the View window offers a record action");
		if ((await dialog.getByRole("button", { name: "Save" }).count()) !== 0)
			throw new Error("the View window can save");
		// Check again works and changes nothing but the shown states
		const sent = page.waitForRequest((request) => request.method() === "POST" && CHECKS_ROUTE.test(request.url()));
		await checkButton(dialog).click();
		await sent;
		await lineA.locator("[data-dns-state=elsewhere]").waitFor();
		await pane.getByText(CHANGED).waitFor({ state: "detached" });
		if (checks.sent.length !== 1) throw new Error("Check again sent more than one request");
		expectCount("the View window", plan.seen, 0);
		await page.keyboard.press("Escape");
		await windowClosed(page);
		if (viewer.errors.length > 0) throw new Error(`page error for the viewer: ${viewer.errors[0]}`);
	} finally {
		await viewer.context.close();
	}
}

const fakeRow = (id, name, hostId, orphan) => ({
	id,
	created_on: "2026-01-01 00:00:00",
	modified_on: "2026-01-01 00:00:00",
	owner_user_id: 1,
	dns_credential_id: null,
	provider: "cloudflare",
	name,
	zone: ZONE,
	kind: "address",
	target: null,
	ip_version: "ipv4",
	ipv6_suffix: null,
	ttl: 300,
	enabled: true,
	state: orphan ? "failed" : "ok",
	failures: 0,
	error: null,
	host_type: "proxy_host",
	host_id: hostId,
	origin: "created",
	host_label: NAME_A,
	orphan,
});

// 5: the Dynamic DNS list with a routed managed row and an orphan row
async function ddnsList({ admin }, hostId) {
	const { page } = admin;
	const sent = [];
	const watch = (request) => {
		if (
			["POST", "DELETE", "PUT"].includes(request.method()) &&
			request.url().includes(`/api/nginx/ddns-records/${FAKE_MANAGED}`.slice(0, -1))
		)
			sent.push(`${request.method()} ${request.url()}`);
	};
	page.on("request", watch);
	const handler = async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		const answer = await route.fetch();
		// the two fake rows only: the instance's own records could page them away
		return route.fulfill({
			response: answer,
			json: [fakeRow(FAKE_MANAGED, NAME_A, hostId, false), fakeRow(FAKE_ORPHAN, ORPHAN, hostId, true)],
		});
	};
	await page.route(DDNS_LIST, handler);
	try {
		await page.goto("/certificates/dynamic-dns");
		const menu = async (name) => {
			await rowOf(page, name).first().waitFor();
			await page
				.getByRole("button", { name: `Actions for ${name}`, exact: true })
				.filter({ visible: true })
				.click();
		};

		// the managed row: no Edit (View instead), the host named, Open host in the menu and no Disable or Delete
		await rowOf(page, NAME_A).first().waitFor();
		await rowOf(page, NAME_A).locator("[data-ddns-managed]").filter({ visible: true }).first().waitFor();
		if ((await page.getByRole("button", { name: `Edit ${NAME_A}`, exact: true }).count()) !== 0)
			throw new Error("the managed row has an Edit button");
		await page
			.getByRole("button", { name: `View ${NAME_A}`, exact: true })
			.filter({ visible: true })
			.waitFor();
		await menu(NAME_A);
		await page.getByRole("menuitem", { name: OPEN_HOST }).waitFor();
		const offered = await page.getByRole("menuitem").allTextContents();
		const wrong = offered.filter((item) => ["Disable", "Delete", "Edit"].includes(item.trim()));
		if (wrong.length > 0) throw new Error(`the managed row offers ${wrong.join(", ")}`);
		await page.getByRole("menuitem", { name: OPEN_HOST }).click();
		await windowTitled(page, "Edit Proxy Host");
		await closeWindow(page, page.getByRole("dialog"));

		// the orphan: both ways out ask first and Cancel leaves the row
		await menu(ORPHAN);
		await askAndCancel(page, {
			trigger: page.getByRole("menuitem", { name: "Delete at the provider again", exact: true }),
			title: "Delete at the provider again",
			sent,
		});
		await menu(ORPHAN);
		await askAndCancel(page, {
			trigger: page.getByRole("menuitem", { name: "Forget", exact: true }),
			title: "Forget",
			sent,
		});
		await rowOf(page, ORPHAN).first().waitFor();
		await rowOf(page, ORPHAN).locator("[data-ddns-orphan]").filter({ visible: true }).first().waitFor();
	} finally {
		await page.unroute(DDNS_LIST, handler);
		page.off("request", watch);
	}
}

async function hostDnsRecord(env) {
	const { admin } = env;
	try {
		await admin.api("POST", "/nginx/dns-credentials", {
			name: CREDENTIAL,
			provider: "cloudflare",
			ini: "dns_cloudflare_api_token=flow-token",
			domains: [ZONE],
		});
		const host = await admin.api("POST", "/nginx/proxy-hosts", {
			domain_names: [NAME_A, NAME_B],
			forward_scheme: "http",
			forward_host: "127.0.0.1",
			forward_port: 8080,
		});
		await noNames(env);
		await newHost(env, host);
		await tickAndSave(env, host.id);
		await summaryAndCheck(env, host.id);
		await existingRecord(env, host.id);
		await untickAndTick(env, host.id);
		await orphanLeftOver(env, host.id);
		await otherTypes(env);
		await viewOnly(env, host.id);
		await ddnsList(env, host.id);
	} finally {
		await cleanUp(admin.api);
	}
}

export const hostDnsFlows = [{ name: "host dns record", run: hostDnsRecord }];
