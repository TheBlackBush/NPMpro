// The rate limit of the host windows (item 41): the card on the Advanced tab of a proxy, redirection and 404 host (the
// presets and Custom, a refused save that opens the tab and shows the error on its field, the canonical exclusions,
// dry run), the rate limit part of the custom locations (own limit, no limit, the note while the host limit is off),
// the badge of the lists and the View window of a limited user. The flow creates its data as flow-rl... and removes it,
// also when a step fails.
import {
	addDomain,
	assertFields,
	assertViewOnly,
	cleanUp,
	openTab,
	readLogSwitches,
	rowAction,
	rowShows,
	saveWindow,
	saveWindowSent,
	setLogSwitches,
	signIn,
	VIEWER_EMAIL,
	windowClosed,
	windowTitled,
} from "./lib.js";

const PROXY = "flow-rl.example.com";
const REDIRECT = "flow-rl-redirect.example.com";
const DEAD = "flow-rl-dead.example.com";
const DELAY_MESSAGE = "With Delay after, the delay must be from 1 to the burst minus 1 (10).";
const EXCLUDE_MESSAGE = '"300.0.0.1" is not an IPv4/IPv6 address or CIDR range.';
// the CrowdSec and log file notes, which only an administrator sees
const NOTES = /CrowdSec can ban clients|Limit lines go only to the container log/u;
const SAVE_ONLY = { name: "Save", exact: true };
const NEW_CERTIFICATE = /Request a new Certificate/u;

// the Save of a form that holds an error is blocked (not clickable by actionability): the click is forced
async function refusedSave(dialog) {
	await dialog.locator('button[aria-disabled="true"]', { hasText: "Save" }).waitFor();
	await dialog.getByRole("button", SAVE_ONLY).click({ force: true });
}
const hostOf = async (api, path, name) =>
	(await api("GET", `/nginx/${path}`)).find((row) => row.domain_names.includes(name));
const choose = async (page, trigger, option) => {
	await trigger.click();
	await page.getByRole("option", { name: option, exact: true }).click();
};
const shows = (locator, text) => locator.filter({ hasText: text }).waitFor();

const CARD = "#rate-limit-card-trigger";
const MORE = "#rate-limit-more-trigger";
const STREAM_CARD = "#rate-limit-stream-card-trigger";
const SUMMARY = "#rate-limit-card-summary";
const STREAM_SUMMARY = "#rate-limit-stream-card-summary";

// the part a trigger opens and closes (its aria-controls)
const panelOf = async (trigger) => trigger.page().locator(`[id="${await trigger.getAttribute("aria-controls")}"]`);

// waits until a trigger is open (true) or closed (false), and until its part shows only while it is open; attached is
// enough for the trigger: a trigger in a closed card is hidden, and so is its part then
async function expandedTo(trigger, open) {
	await trigger.and(trigger.page().locator(`[aria-expanded="${open}"]`)).waitFor({ state: "attached" });
	const shown = open && (await trigger.isVisible());
	await (await panelOf(trigger)).waitFor({ state: shown ? "visible" : "hidden" });
}

// opens or closes a part by its trigger when it is not so already
async function setExpanded(dialog, selector, open) {
	const trigger = dialog.locator(selector);
	if ((await trigger.getAttribute("aria-expanded")) !== String(open)) await trigger.click();
	await expandedTo(trigger, open);
}

// the More options trigger of a location's rate limit part (partTrigger is defined below)
const partMore = (dialog, index) => partTrigger(dialog, index).locator("xpath=..").locator("[data-more-options]");

async function newProxy(page, dialog) {
	await page.goto("/nginx/proxy");
	await page.getByRole("button", { name: "Add Proxy Host", exact: true }).first().click();
	await windowTitled(page, "Add Proxy Host");
	await addDomain(dialog, PROXY);
	await dialog.locator("input[name=forwardHost]").fill("10.0.0.5");
	await dialog.locator("input[name=forwardPort]").fill("80");
}

// 0: a message the form's own check does not make (refused typed text in Domain names) stays through a click on the
// blocked Save, and that click focuses its field
async function typedTextKept({ admin }) {
	const { page } = admin;
	const dialog = page.getByRole("dialog");
	await newProxy(page, dialog);
	const input = dialog.locator("#domainNames");
	await input.fill("bad{name}.example");
	await dialog.getByRole("button", SAVE_ONLY).click();
	const message = dialog.locator("#domainNames-error").filter({ hasText: "Invalid domain: bad{name}.example" });
	await message.waitFor();
	// the focus stays in the field (leaving it would take the text): the click must keep the message there
	await refusedSave(dialog);
	await dialog.locator("#domainNames:focus").waitFor();
	// the click's check settles within a frame or two
	await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
	if (!(await message.isVisible())) throw new Error("a click on the blocked Save removed the typed text's message");
	// Cancel, not Escape: in the field Escape may close its suggestion list first
	await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes", exact: true }).click();
	await windowClosed(page);
	console.log("rate limit: a click on the blocked Save keeps the typed text's message and focuses its field");
}

// the hidden text of a tab's error badge ("1 error"), attached while the tab shows an error
const tabErrors = (dialog, tab) =>
	dialog.locator(`[role=tab][data-tab=${tab}] span[hidden]`).filter({ hasText: "error" });

// 0b: a click on the blocked Save checks the whole form: an error not shown yet on an earlier tab (the DNS Provider
// of a new certificate, never touched) opens that tab and takes the focus, and the message shown on a later tab stays
async function blockedSaveChecksAll({ admin }) {
	const { page, api } = admin;
	const dialog = page.getByRole("dialog");
	await newProxy(page, dialog);
	await openTab(dialog, "tls");
	await dialog.locator("#certificateId").click();
	await page.getByRole("option", { name: NEW_CERTIFICATE }).click();
	await dialog.locator("#npmproDnsChallenge").click();
	await openTab(dialog, "advanced");
	await dialog.locator("#npmproRateLimitEnabled").click();
	await dialog.locator("#npmproRateLimitBurst").fill("11");
	await setExpanded(dialog, MORE, true);
	await choose(page, dialog.locator("#npmproRateLimitExcess"), "Delay after");
	await dialog.locator("#npmproRateLimitDelay").fill("11");
	// leaving the tab shows the Delay message, which blocks the Save; the DNS Provider shows none yet
	await openTab(dialog, "details");
	await refusedSave(dialog);
	await dialog.locator("[role=tab][data-tab=tls][aria-selected=true]").waitFor();
	await dialog.locator("#dnsProvider:focus").waitFor();
	await dialog.locator("#dnsProvider-error").waitFor();
	await dialog
		.locator("#npmproRateLimitDelay-error")
		.filter({ hasText: DELAY_MESSAGE })
		.waitFor({ state: "attached" });
	await tabErrors(dialog, "tls").waitFor({ state: "attached" });
	await tabErrors(dialog, "advanced").waitFor({ state: "attached" });
	if (await hostOf(api, "proxy-hosts", PROXY)) throw new Error("the blocked Save created the host");
	await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes", exact: true }).click();
	await windowClosed(page);
	console.log("rate limit: a click on the blocked Save opens the earliest tab with an error and keeps the others");
}

// 1: switch on, the presets and Custom, the refused save, the canonical exclusions and the badge
async function cardAndRefusedSave({ admin }) {
	const { page, api } = admin;
	const dialog = page.getByRole("dialog");
	await newProxy(page, dialog);
	await openTab(dialog, "advanced");
	// a new host: the card is one line that says Off; the switch in its title turns the limit on and opens it
	await expandedTo(dialog.locator(CARD), false);
	await shows(dialog.locator(SUMMARY), "Off");
	await dialog.locator("#npmproRateLimitEnabled").click();
	await expandedTo(dialog.locator(CARD), true);
	const preset = dialog.locator("#npmproRateLimitPreset");
	await shows(preset, "Normal");
	await expandedTo(dialog.locator(MORE), false);
	// the API preset sets Delay after, a value other than the default: More options opens by itself
	await choose(page, preset, "API");
	await expandedTo(dialog.locator(MORE), true);
	// the user may close it again, and another preset does not reopen it
	await setExpanded(dialog, MORE, false);
	await choose(page, preset, "Strict");
	await shows(preset, "Strict");
	await expandedTo(dialog.locator(MORE), false);
	assertFields(
		{
			rate: await dialog.locator("#npmproRateLimitRate").inputValue(),
			burst: await dialog.locator("#npmproRateLimitBurst").inputValue(),
		},
		{ rate: "2", burst: "10" },
		"the Strict preset",
	);
	await dialog.locator("#npmproRateLimitBurst").fill("11");
	await shows(preset, "Custom");
	// typing does not open More options
	await expandedTo(dialog.locator(MORE), false);
	await shows(dialog.locator(SUMMARY), "2/s · burst 11");
	await setExpanded(dialog, MORE, true);
	await dialog.locator("#npmproRateLimitExclude").fill("203.0.113.7\n 2001:DB8::1 \n2001:db8::1");
	await choose(page, dialog.locator("#npmproRateLimitExcess"), "Delay after");
	await dialog.locator("#npmproRateLimitDelay").fill("11");
	await shows(dialog.locator(MORE), "delay after 11");
	await shows(dialog.locator(MORE), "2 exclusions");
	// a refused save opens the tab, the card and More options, and focuses the field: close both and leave the tab
	await setExpanded(dialog, MORE, false);
	await setExpanded(dialog, CARD, false);
	await openTab(dialog, "details");
	await refusedSave(dialog);
	await dialog.locator("[role=tab][data-tab=advanced][aria-selected=true]").waitFor();
	await expandedTo(dialog.locator(CARD), true);
	await expandedTo(dialog.locator(MORE), true);
	await dialog.locator("#npmproRateLimitDelay:focus").waitFor();
	await dialog.locator("#npmproRateLimitDelay-error").filter({ hasText: DELAY_MESSAGE }).waitFor();
	if (await hostOf(api, "proxy-hosts", PROXY)) throw new Error("the refused save created the host");
	await dialog.locator("#npmproRateLimitDelay").fill("5");
	const sent = await saveWindowSent(page, "Proxy Host", "/nginx/proxy-hosts");
	assertFields(
		sent,
		{
			npmpro_rate_limit_burst: 11,
			npmpro_rate_limit_delay: 5,
			npmpro_rate_limit_exclude: ["203.0.113.7", "2001:db8::1"],
		},
		"the proxy host request",
	);
	const stored = await hostOf(api, "proxy-hosts", PROXY);
	assertFields(
		stored,
		{
			npmpro_rate_limit_enabled: true,
			npmpro_rate_limit_rate: 2,
			npmpro_rate_limit_burst: 11,
			npmpro_rate_limit_excess: "delay",
			npmpro_rate_limit_delay: 5,
			npmpro_rate_limit_exclude: ["203.0.113.7", "2001:db8::1"],
		},
		"the stored proxy host",
	);
	await rowShows(page, PROXY, "2/s");
	console.log("rate limit: presets, Custom, the refused delay, canonical exclusions and the badge");
}

// 2: the values come back, Serve at once keeps the delay without an error, dry run and its badge
async function reopenAndDryRun({ admin }) {
	const { page, api } = admin;
	const dialog = page.getByRole("dialog");
	await rowAction(page, PROXY, "Edit");
	await windowTitled(page, "Edit Proxy Host");
	await openTab(dialog, "advanced");
	// a saved host opens with the card closed and its summary; More options is open inside (Delay after, exclusions)
	await expandedTo(dialog.locator(CARD), false);
	for (const text of ["On", "2/s · burst 11", "429"]) {
		// biome-ignore lint/performance/noAwaitInLoops: one badge after the other
		await shows(dialog.locator(SUMMARY), text);
	}
	await expandedTo(dialog.locator(MORE), true);
	// opening and closing is no change: Escape closes the window without the unsaved changes question
	await setExpanded(dialog, CARD, true);
	await setExpanded(dialog, MORE, false);
	await setExpanded(dialog, MORE, true);
	await setExpanded(dialog, CARD, false);
	await page.keyboard.press("Escape");
	await windowClosed(page);
	await rowAction(page, PROXY, "Edit");
	await windowTitled(page, "Edit Proxy Host");
	await openTab(dialog, "advanced");
	await setExpanded(dialog, CARD, true);
	await shows(dialog.locator("#npmproRateLimitPreset"), "Custom");
	assertFields(
		{
			rate: await dialog.locator("#npmproRateLimitRate").inputValue(),
			burst: await dialog.locator("#npmproRateLimitBurst").inputValue(),
			delay: await dialog.locator("#npmproRateLimitDelay").inputValue(),
			exclude: await dialog.locator("#npmproRateLimitExclude").inputValue(),
		},
		{ rate: "2", burst: "11", delay: "5", exclude: "203.0.113.7\n2001:db8::1" },
		"the reopened card",
	);
	await choose(page, dialog.locator("#npmproRateLimitExcess"), "Serve at once");
	await dialog.locator("#npmproRateLimitDelay").waitFor({ state: "detached" });
	await dialog.locator("#npmproRateLimitDryRun").click();
	await saveWindow(page, "Proxy Host");
	assertFields(
		await hostOf(api, "proxy-hosts", PROXY),
		{ npmpro_rate_limit_excess: "nodelay", npmpro_rate_limit_delay: 5, npmpro_rate_limit_dry_run: true },
		"the proxy host after Serve at once",
	);
	await rowShows(page, PROXY, "dry run");
	console.log("rate limit: the reopened values, Serve at once with a kept delay and the dry run badge");
}

// opens the row's card when it is collapsed and returns the row's body
async function openRow(dialog, index) {
	const body = dialog.locator("[id^=location-body-]").nth(index);
	if (!(await body.isVisible())) await dialog.locator("button[aria-controls^=location-body-]").nth(index).click();
	return body;
}

const LOCATION_DELAY = "input[id^=npmproRateLimitDelay-]:not([id$=-label]):not([id$=-hint]):not([id$=-error])";
const partTrigger = (dialog, index) => dialog.locator("button[aria-controls^=rate-limit-panel-]").nth(index);

// opens a location's rate limit part; while it is closed its part and its Limit select are hidden (still mounted)
async function openPart(dialog, index) {
	const trigger = partTrigger(dialog, index);
	if ((await trigger.getAttribute("aria-expanded")) !== "true") {
		await expandedTo(trigger, false);
		const mode = (await panelOf(trigger)).locator("[role=combobox][id^=npmproRateLimitMode-]");
		await mode.waitFor({ state: "attached" });
		if (await mode.isVisible()) throw new Error("the closed location rate limit part shows its Limit select");
		await trigger.click();
	}
	await expandedTo(trigger, true);
}

async function addLocation(dialog, index, path) {
	await dialog.getByRole("button", { name: "Add Location", exact: true }).click();
	await dialog.locator(`input[name="locations.${index}.path"]`).fill(path);
	await dialog.locator(`input[name="locations.${index}.forwardHost"]`).fill("10.0.0.6");
	await dialog.locator(`input[name="locations.${index}.forwardPort"]`).fill("8080");
}

// 3: an own limit with the API preset and a location without a limit
async function locations({ admin }) {
	const { page, api } = admin;
	const dialog = page.getByRole("dialog");
	await rowAction(page, PROXY, "Edit");
	await windowTitled(page, "Edit Proxy Host");
	await openTab(dialog, "locations");
	await addLocation(dialog, 0, "/api");
	await openPart(dialog, 0);
	const modeSelect = dialog.locator("[role=combobox][id^=npmproRateLimitMode-]").first();
	await choose(page, modeSelect, "Own limit");
	// the Limit line stays on screen with the own limit lines under it (Chromium once left it 0 px high, with no way
	// back), and the user can switch back and forth
	const box = await modeSelect.boundingBox();
	if (!box || box.height === 0) throw new Error("the location's Limit select is not shown after Own limit");
	await choose(page, modeSelect, "No limit");
	await shows(partTrigger(dialog, 0), "No limit");
	await choose(page, modeSelect, "Own limit");
	await choose(page, dialog.locator("[role=combobox][id^=npmproRateLimitPreset-]").first(), "API");
	await expandedTo(partMore(dialog, 0), true);
	await shows(partMore(dialog, 0), "delay after 5");
	await shows(partTrigger(dialog, 0), "Own: 5 r/s");
	await addLocation(dialog, 1, "/static");
	await openPart(dialog, 1);
	await choose(page, dialog.locator("[role=combobox][id^=npmproRateLimitMode-]").nth(1), "No limit");
	await shows(partTrigger(dialog, 1), "No limit");
	if ((await partMore(dialog, 1).count()) !== 0)
		throw new Error("a location without its own limit shows More options");
	await saveWindow(page, "Proxy Host");
	const stored = (await hostOf(api, "proxy-hosts", PROXY)).locations;
	assertFields(
		stored[0],
		{
			npmpro_rate_limit_mode: "own",
			npmpro_rate_limit_rate: 5,
			npmpro_rate_limit_unit: "s",
			npmpro_rate_limit_burst: 10,
			npmpro_rate_limit_excess: "delay",
			npmpro_rate_limit_delay: 5,
		},
		"the /api location",
	);
	assertFields(stored[1], { npmpro_rate_limit_mode: "off" }, "the /static location");

	await rowAction(page, PROXY, "Edit");
	await windowTitled(page, "Edit Proxy Host");
	await openTab(dialog, "locations");
	await openRow(dialog, 0);
	await openRow(dialog, 1);
	await shows(partTrigger(dialog, 0), "Own: 5 r/s");
	await openPart(dialog, 0);
	await expandedTo(partMore(dialog, 0), true);
	await shows(partTrigger(dialog, 1), "No limit");
	// a refused Delay in the own limit with the part and More options closed opens both and focuses the field
	await dialog
		.locator("[id^=npmproRateLimitBurst-]:not([id$=-label]):not([id$=-hint]):not([id$=-error])")
		.first()
		.fill("4");
	// Delay is left, so its message shows and Save is blocked; a click on it opens the part and More options again
	await dialog.locator(LOCATION_DELAY).first().focus();
	await page.keyboard.press("Tab");
	await dialog.locator("[id^=npmproRateLimitDelay-][id$=-error]").first().waitFor();
	await partMore(dialog, 0).click();
	await expandedTo(partMore(dialog, 0), false);
	await partTrigger(dialog, 0).click();
	await expandedTo(partTrigger(dialog, 0), false);
	await openTab(dialog, "details");
	await refusedSave(dialog);
	await dialog.locator("[role=tab][data-tab=locations][aria-selected=true]").waitFor();
	await expandedTo(partTrigger(dialog, 0), true);
	await expandedTo(partMore(dialog, 0), true);
	await dialog.locator("[id^=npmproRateLimitDelay-]:focus").waitFor();
	await page.keyboard.press("Escape");
	await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes", exact: true }).click();
	await windowClosed(page);
	console.log("rate limit: the own and the no limit location, saved and reopened with their summaries");
}

// 4: the host limit off: the locations keep their modes, the select is disabled and a note says why
async function hostLimitOff({ admin }) {
	const { page, api } = admin;
	const dialog = page.getByRole("dialog");
	await rowAction(page, PROXY, "Edit");
	await windowTitled(page, "Edit Proxy Host");
	await openTab(dialog, "advanced");
	// turning the limit off leaves the open card open, and turning it on again too
	await setExpanded(dialog, CARD, true);
	await dialog.locator("#npmproRateLimitEnabled").click();
	await expandedTo(dialog.locator(CARD), true);
	await dialog.locator("#npmproRateLimitEnabled").click();
	await expandedTo(dialog.locator(CARD), true);
	await dialog.locator("#npmproRateLimitEnabled").click();
	await expandedTo(dialog.locator(CARD), true);
	await openTab(dialog, "locations");
	await openRow(dialog, 0);
	await openPart(dialog, 0);
	await dialog.getByText("Turn on the rate limit on the Advanced tab to limit this location").first().waitFor();
	if (!(await dialog.locator("[role=combobox][id^=npmproRateLimitMode-]").first().isDisabled()))
		throw new Error("the location's limit select is enabled while the host limit is off");
	await saveWindow(page, "Proxy Host");
	const host = await hostOf(api, "proxy-hosts", PROXY);
	assertFields(host, { npmpro_rate_limit_enabled: false }, "the proxy host with the limit off");
	assertFields(host.locations[0], { npmpro_rate_limit_mode: "own" }, "the /api location with the host limit off");
	assertFields(host.locations[1], { npmpro_rate_limit_mode: "off" }, "the /static location with the host limit off");
	console.log("rate limit: the host limit off keeps the location modes");
}

// 5: the card of a redirection and a 404 host, and a refused exclusion that stays visible while the limit is off
async function otherTypes({ admin }) {
	const { page, api } = admin;
	const dialog = page.getByRole("dialog");
	await page.goto("/nginx/redirection");
	await page.getByRole("button", { name: "Add Redirection Host", exact: true }).first().click();
	await windowTitled(page, "Add Redirection Host");
	await addDomain(dialog, REDIRECT);
	await dialog.locator("input[name=forwardDomainName]").fill("target.example.org");
	await openTab(dialog, "advanced");
	await dialog.locator("#npmproRateLimitEnabled").click();
	await saveWindow(page, "Redirection Host");
	await rowShows(page, REDIRECT, "10/s");
	assertFields(
		await hostOf(api, "redirection-hosts", REDIRECT),
		{ npmpro_rate_limit_enabled: true },
		"the redirection host",
	);
	// a refused exclusion with the card and More options closed opens both
	await rowAction(page, REDIRECT, "Edit");
	await windowTitled(page, "Edit Redirection Host");
	await openTab(dialog, "advanced");
	await setExpanded(dialog, CARD, true);
	await setExpanded(dialog, MORE, true);
	await dialog.locator("#npmproRateLimitExclude").fill("300.0.0.1");
	await setExpanded(dialog, MORE, false);
	await setExpanded(dialog, CARD, false);
	await openTab(dialog, "details");
	await refusedSave(dialog);
	await dialog.locator("[role=tab][data-tab=advanced][aria-selected=true]").waitFor();
	await expandedTo(dialog.locator(CARD), true);
	await expandedTo(dialog.locator(MORE), true);
	await dialog.locator("#npmproRateLimitExclude:focus").waitFor();
	await dialog.getByText(EXCLUDE_MESSAGE).waitFor();
	await page.keyboard.press("Escape");
	await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes", exact: true }).click();
	await windowClosed(page);

	await page.goto("/nginx/404");
	await page.getByRole("button", { name: "Add 404 Host", exact: true }).first().click();
	await windowTitled(page, "Add 404 Host");
	await addDomain(dialog, DEAD);
	await openTab(dialog, "advanced");
	await dialog.locator("#npmproRateLimitEnabled").click();
	await saveWindow(page, "404 Host");
	await rowShows(page, DEAD, "10/s");
	assertFields(await hostOf(api, "dead-hosts", DEAD), { npmpro_rate_limit_enabled: true }, "the 404 host");

	await rowAction(page, DEAD, "Edit");
	await windowTitled(page, "Edit 404 Host");
	await openTab(dialog, "advanced");
	await setExpanded(dialog, CARD, true);
	await setExpanded(dialog, MORE, true);
	await dialog.locator("#npmproRateLimitExclude").fill("300.0.0.1");
	await dialog.locator("#npmproRateLimitEnabled").click();
	await dialog.getByText(EXCLUDE_MESSAGE).waitFor();
	await setExpanded(dialog, MORE, false);
	await setExpanded(dialog, CARD, false);
	await openTab(dialog, "details");
	await refusedSave(dialog);
	await dialog.locator("[role=tab][data-tab=advanced][aria-selected=true]").waitFor();
	await expandedTo(dialog.locator(CARD), true);
	await expandedTo(dialog.locator(MORE), true);
	await dialog.locator("#npmproRateLimitExclude").waitFor();
	await dialog.getByText(EXCLUDE_MESSAGE).waitFor();
	assertFields(
		await hostOf(api, "dead-hosts", DEAD),
		{ npmpro_rate_limit_enabled: true, npmpro_rate_limit_exclude: [] },
		"the 404 host after the refused save",
	);
	await dialog.locator("#npmproRateLimitExclude").fill("");
	await saveWindow(page, "404 Host");
	assertFields(
		await hostOf(api, "dead-hosts", DEAD),
		{ npmpro_rate_limit_enabled: false, npmpro_rate_limit_exclude: [] },
		"the 404 host after the refused exclusion",
	);
	console.log("rate limit: the redirection and 404 host cards and the exclusion refused while the limit is off");
}

// 6: the View window of a limited user: card and location part read only, no CrowdSec or log file note
const LOG_NOTE = "Limit lines go only to the container log";

// the card and the location part of the proxy host (host limit on, an own and a no limit location) as a limited user:
// every field read only, and no CrowdSec or log file note
async function viewOnly({ browser, base, viewerPassword }) {
	const viewer = await signIn(browser, base, VIEWER_EMAIL, viewerPassword);
	try {
		const { page } = viewer;
		await page.goto("/nginx/proxy");
		await page
			.getByRole("button", { name: `View ${PROXY}`, exact: true })
			.filter({ visible: true })
			.click();
		await windowTitled(page, "View Proxy Host");
		const dialog = page.getByRole("dialog");
		await assertViewOnly(dialog, "the proxy host View window");
		await openTab(dialog, "advanced");
		await expandedTo(dialog.locator(CARD), true);
		await expandedTo(dialog.locator(MORE), true);
		if (await dialog.locator(CARD).isDisabled()) throw new Error("the View window's card trigger is disabled");
		// the card and More options close and open there too, their parts hidden while closed
		await setExpanded(dialog, MORE, false);
		await setExpanded(dialog, CARD, false);
		await setExpanded(dialog, CARD, true);
		await setExpanded(dialog, MORE, true);
		for (const id of ["Enabled", "Preset", "Rate", "Burst", "Excess", "Exclude", "DryRun"]) {
			const control = dialog.locator(`#npmproRateLimit${id}`);
			// biome-ignore lint/performance/noAwaitInLoops: one control after the other
			await control.waitFor();
			if (!(await control.isDisabled())) throw new Error(`the View window's #npmproRateLimit${id} is enabled`);
		}
		if ((await dialog.getByText(NOTES).count()) !== 0)
			throw new Error("the limited user sees a CrowdSec or log file note");
		await openTab(dialog, "locations");
		await openRow(dialog, 0);
		await openPart(dialog, 0);
		await expandedTo(partMore(dialog, 0), true);
		await partMore(dialog, 0).click();
		await expandedTo(partMore(dialog, 0), false);
		await partTrigger(dialog, 0).click();
		await expandedTo(partTrigger(dialog, 0), false);
		await openPart(dialog, 0);
		await partMore(dialog, 0).click();
		await expandedTo(partMore(dialog, 0), true);
		for (const field of ["Mode", "Preset", "Rate", "Burst", "Excess"]) {
			const control = dialog
				.locator(`[id^=npmproRateLimit${field}-]:not([id$=-label]):not([id$=-hint]):not([id$=-error])`)
				.first();
			// biome-ignore lint/performance/noAwaitInLoops: one control after the other
			await control.waitFor();
			if (!(await control.isDisabled())) throw new Error(`the View window's location ${field} is enabled`);
		}
		await page.keyboard.press("Escape");
		await windowClosed(page);
		if (viewer.errors.length > 0) throw new Error(`page error for the viewer: ${viewer.errors[0]}`);
	} finally {
		await viewer.context.close();
	}
	console.log("rate limit: the View window is read only with the limit on");
}

// Write log files off: the administrator's card says so and the limited user's does not (a positive control for the
// notes); the switch is set back
async function logFilesNote({ admin, browser, base, viewerPassword }) {
	const { page, api } = admin;
	const before = (await readLogSwitches(api)).writeLogFiles;
	try {
		await setLogSwitches(api, { writeLogFiles: false });
		const dialog = page.getByRole("dialog");
		await page.goto("/nginx/proxy");
		await rowAction(page, PROXY, "Edit");
		await windowTitled(page, "Edit Proxy Host");
		await openTab(dialog, "advanced");
		await setExpanded(dialog, CARD, true);
		await dialog.getByText(LOG_NOTE).waitFor();
		await page.keyboard.press("Escape");
		await windowClosed(page);
		const viewer = await signIn(browser, base, VIEWER_EMAIL, viewerPassword);
		try {
			await viewer.page.goto("/nginx/proxy");
			await viewer.page
				.getByRole("button", { name: `View ${PROXY}`, exact: true })
				.filter({ visible: true })
				.click();
			await windowTitled(viewer.page, "View Proxy Host");
			const viewDialog = viewer.page.getByRole("dialog");
			await openTab(viewDialog, "advanced");
			await setExpanded(viewDialog, CARD, true);
			await viewDialog.locator("#npmproRateLimitEnabled").waitFor();
			await viewDialog.getByText("Behind another proxy").waitFor();
			if ((await viewDialog.getByText(LOG_NOTE).count()) !== 0)
				throw new Error("the limited user sees the log file note");
		} finally {
			await viewer.context.close();
		}
	} finally {
		await setLogSwitches(api, { writeLogFiles: before });
	}
	console.log("rate limit: the log file note shows for the administrator only");
}

async function rateLimit(env) {
	try {
		await typedTextKept(env);
		await blockedSaveChecksAll(env);
		await cardAndRefusedSave(env);
		await reopenAndDryRun(env);
		await locations(env);
		await viewOnly(env);
		await logFilesNote(env);
		await hostLimitOff(env);
		await otherTypes(env);
	} finally {
		await cleanUp(env.admin.api);
	}
}

const STREAM_PORT = "5341";
const STREAM_NOTE = "flow-rl";
const CONNECTIONS_FIELD = "#npmproRateLimitConnections";
const streamOf = async (api) =>
	(await api("GET", "/nginx/streams")).find((row) => row.npmpro_description === STREAM_NOTE);

// the stream window: the connection limit card, its values stored, the badges, a refused 0 and the View window
async function streamRateLimit({ admin, browser, base, viewerPassword }) {
	const { page, api } = admin;
	const dialog = page.getByRole("dialog");
	try {
		await page.goto("/nginx/stream");
		await page.getByRole("button", { name: "Add Stream", exact: true }).first().click();
		await windowTitled(page, "Add Stream");
		await dialog.locator("input[name=incomingPort]").fill(STREAM_PORT);
		await dialog.locator("input[name=npmproDescription]").fill(STREAM_NOTE);
		await dialog.locator("input[name=forwardingHost]").fill("10.0.0.5");
		await dialog.locator("input[name=forwardingPort]").fill("53");
		await dialog.locator("#udpForwarding").click();
		await openTab(dialog, "advanced");
		await expandedTo(dialog.locator(STREAM_CARD), false);
		await shows(dialog.locator(STREAM_SUMMARY), "Off");
		await dialog.locator("#npmproRateLimitEnabled").click();
		await expandedTo(dialog.locator(STREAM_CARD), true);
		await dialog.locator(CONNECTIONS_FIELD).fill("20");
		await dialog.locator("#npmproRateLimitDryRun").click();
		await saveWindow(page, "Stream");
		assertFields(
			await streamOf(api),
			{
				tcp_forwarding: true,
				udp_forwarding: true,
				npmpro_rate_limit_enabled: true,
				npmpro_rate_limit_connections: 20,
				npmpro_rate_limit_dry_run: true,
			},
			"the stored stream",
		);
		await rowShows(page, STREAM_PORT, "20 conn");
		await rowShows(page, STREAM_PORT, "dry run");

		await rowAction(page, STREAM_PORT, "Edit");
		await windowTitled(page, "Edit Stream");
		await openTab(dialog, "advanced");
		await expandedTo(dialog.locator(STREAM_CARD), false);
		for (const text of ["On", "20 conn", "dry run"]) {
			// biome-ignore lint/performance/noAwaitInLoops: one badge after the other
			await shows(dialog.locator(STREAM_SUMMARY), text);
		}
		await setExpanded(dialog, STREAM_CARD, true);
		assertFields(
			{ connections: await dialog.locator(CONNECTIONS_FIELD).inputValue() },
			{ connections: "20" },
			"the reopened stream card",
		);
		for (const id of ["Enabled", "DryRun"]) {
			// biome-ignore lint/performance/noAwaitInLoops: one switch after the other
			if (!(await dialog.locator(`#npmproRateLimit${id}`).isChecked()))
				throw new Error(`the reopened #npmproRateLimit${id} is not on`);
		}
		await dialog.locator(CONNECTIONS_FIELD).fill("0");
		await setExpanded(dialog, STREAM_CARD, false);
		await openTab(dialog, "details");
		await refusedSave(dialog);
		await dialog.locator("[role=tab][data-tab=advanced][aria-selected=true]").waitFor();
		await expandedTo(dialog.locator(STREAM_CARD), true);
		await dialog.locator(`${CONNECTIONS_FIELD}:focus`).waitFor();
		await dialog.locator(`${CONNECTIONS_FIELD}[aria-invalid=true]`).waitFor();
		assertFields(await streamOf(api), { npmpro_rate_limit_connections: 20 }, "the stream after the refused 0");
		await page.keyboard.press("Escape");
		await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes", exact: true }).click();
		await windowClosed(page);

		const viewer = await signIn(browser, base, VIEWER_EMAIL, viewerPassword);
		try {
			await viewer.page.goto("/nginx/stream");
			await viewer.page
				.getByRole("button", { name: `View ${STREAM_PORT}`, exact: true })
				.filter({ visible: true })
				.click();
			await windowTitled(viewer.page, "View Stream");
			const viewDialog = viewer.page.getByRole("dialog");
			await assertViewOnly(viewDialog, "the stream View window");
			await openTab(viewDialog, "advanced");
			await expandedTo(viewDialog.locator(STREAM_CARD), true);
			// the card closes and opens there too, its part hidden while closed
			await setExpanded(viewDialog, STREAM_CARD, false);
			await setExpanded(viewDialog, STREAM_CARD, true);
			for (const id of ["#npmproRateLimitEnabled", CONNECTIONS_FIELD, "#npmproRateLimitDryRun"]) {
				const control = viewDialog.locator(id);
				// biome-ignore lint/performance/noAwaitInLoops: one control after the other
				await control.waitFor();
				if (!(await control.isDisabled())) throw new Error(`the stream View window's ${id} is enabled`);
			}
			await viewer.page.keyboard.press("Escape");
			await windowClosed(viewer.page);
			if (viewer.errors.length > 0) throw new Error(`page error for the viewer: ${viewer.errors[0]}`);
		} finally {
			await viewer.context.close();
		}

		await rowAction(page, STREAM_PORT, "Delete");
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
		await page.locator("tbody tr").filter({ hasText: STREAM_PORT }).first().waitFor({ state: "detached" });
		if (await streamOf(api)) throw new Error("the stream is still stored after the delete");
	} finally {
		await cleanUp(admin.api);
	}
	console.log("stream rate limit: the connection limit, badges, refused 0, View window and delete");
}

export const rateLimitFlows = [
	{ name: "rate limit", run: rateLimit },
	{ name: "stream rate limit", run: streamRateLimit },
];
