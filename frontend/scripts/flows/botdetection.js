// The bot detection switch of a proxy host and of a custom location: each keeps its own value, it is off limits while
// CrowdSec AppSec is disabled there (its value stays). While CrowdSec does not have the rule it needs, an administrator
// cannot turn it on, and is warned where it is on already. The answer about the rule is faked in the browser, so the
// flow needs no CrowdSec.
// It creates its data as flow-bot... and removes it, also when a step fails.
import {
	addDomain,
	assertFields,
	cleanUp,
	openTab,
	rowAction,
	saveWindow,
	signIn,
	VIEWER_EMAIL,
	windowClosed,
	windowTitled,
} from "./lib.js";

const HOST = "flow-bot.example.com";
const STATE_URL = "**/api/settings/crowdsec/bot-detection";
const BOT_SWITCH = "#npmproCrowdsecBotDetectionOff";
const APPSEC_SWITCH = "#npmproCrowdsecAppsec";
// only the inputs: the label and hint of the host switch have ids with the same start
const LOCATION_SWITCH = "input[id^=npmproCrowdsecBotDetectionOff-]";
const WARNING = "[data-bot-detection-warning]";
const RULE_FIRST = "[data-bot-detection-rule-first]";
const WIKI = "/wiki/CrowdSec-Bot-detection#turn-it-off-for-one-host";

const hostOf = async (api) => (await api("GET", "/nginx/proxy-hosts")).find((row) => row.domain_names.includes(HOST));

// answers the question about the rule in this browser and counts how often it was asked
async function fakeRule(page, exemption) {
	const fake = { exemption, asked: 0 };
	await page.route(STATE_URL, (route) => {
		fake.asked += 1;
		return route.fulfill({ json: { state: "active", exemption: fake.exemption } });
	});
	return fake;
}

async function expectSwitch(field, { checked, disabled }, what) {
	if ((await field.isChecked()) !== checked) throw new Error(`${what}: the switch is ${checked ? "off" : "on"}`);
	if ((await field.isDisabled()) !== disabled)
		throw new Error(`${what}: the switch is ${disabled ? "not " : ""}disabled`);
}

async function openLocation(dialog) {
	await openTab(dialog, "locations");
	const body = dialog.locator("[id^=location-body-]").first();
	if (!(await body.isVisible())) await dialog.locator("button[aria-controls^=location-body-]").first().click();
	await body.waitFor();
}

// a user without the administrator role gets the switch but no question and no warning
async function viewerIsNotWarned({ browser, base, viewerPassword }) {
	const viewer = await signIn(browser, base, VIEWER_EMAIL, viewerPassword);
	try {
		const { page } = viewer;
		const fake = await fakeRule(page, "missing");
		await page.goto("/nginx/proxy");
		await rowAction(page, HOST, "View");
		await windowTitled(page, "View Proxy Host");
		await expectSwitch(page.locator(BOT_SWITCH), { checked: true, disabled: true }, "the viewer's window");
		// a question of the window would have left before this request of its page
		await page.evaluate(() => fetch("/api/").then((answer) => answer.text()));
		if ((await page.locator(WARNING).count()) !== 0 || fake.asked !== 0)
			throw new Error("a user without the administrator role was warned about the CrowdSec rule");
	} finally {
		await viewer.context.close();
	}
}

async function botDetection(env) {
	const { page, api } = env.admin;
	const dialog = page.getByRole("dialog");
	const hostSwitch = dialog.locator(BOT_SWITCH);
	const warning = dialog.locator(WARNING).filter({ visible: true });
	const ruleFirst = dialog.locator(RULE_FIRST).filter({ visible: true });
	await cleanUp(api);
	const fake = await fakeRule(page, "missing");
	try {
		await page.goto("/nginx/proxy");
		await page.getByRole("button", { name: "Add Proxy Host", exact: true }).first().click();
		await windowTitled(page, "Add Proxy Host");
		await addDomain(dialog, HOST);
		await dialog.locator("input[name=forwardHost]").fill("10.0.0.5");
		await dialog.locator("input[name=forwardPort]").fill("80");
		// without the rule the switch cannot be turned on
		await ruleFirst.waitFor();
		await expectSwitch(hostSwitch, { checked: false, disabled: true }, "a new host without the rule");
		const href = await ruleFirst.getByRole("link").getAttribute("href");
		if (!href.endsWith(WIKI)) throw new Error(`the note links to ${href}`);

		// not known whether the rule is there: the switch works (AppSec off and on again asks again)
		fake.exemption = "unknown";
		await dialog.locator(APPSEC_SWITCH).check();
		await ruleFirst.waitFor({ state: "hidden" });
		await dialog.locator(APPSEC_SWITCH).uncheck();
		// waits until the switch can be used
		await hostSwitch.check();

		// on already when the rule goes missing: a warning
		fake.exemption = "missing";

		// AppSec off for the host: nothing left to turn off, the value stays
		await dialog.locator(APPSEC_SWITCH).check();
		await warning.waitFor({ state: "hidden" });
		await expectSwitch(hostSwitch, { checked: true, disabled: true }, "with AppSec disabled");
		await dialog.locator(APPSEC_SWITCH).uncheck();
		await warning.waitFor();
		await expectSwitch(hostSwitch, { checked: true, disabled: false }, "with AppSec on again");

		await openTab(dialog, "locations");
		await dialog.getByRole("button", { name: "Add Location", exact: true }).click();
		await dialog.locator('input[name="locations.0.path"]').fill("/web");
		await dialog.locator('input[name="locations.0.forwardHost"]').fill("10.0.0.6");
		await dialog.locator('input[name="locations.0.forwardPort"]').fill("8080");
		const locationSwitch = dialog.locator(LOCATION_SWITCH).first();
		await ruleFirst.waitFor();
		await expectSwitch(locationSwitch, { checked: false, disabled: true }, "a new location of that host");
		await saveWindow(page, "Proxy Host");
		const field = "npmpro_crowdsec_bot_detection_off";
		let stored = await hostOf(api);
		assertFields(stored, { [field]: true, npmpro_crowdsec_appsec: false }, "the stored proxy host");
		assertFields(stored.locations[0], { [field]: false }, "the stored /web location");

		await viewerIsNotWarned(env);

		// the other way round, with the rule in place: no warning
		fake.exemption = "ready";
		const answered = page.waitForResponse(STATE_URL);
		await rowAction(page, HOST, "Edit");
		await windowTitled(page, "Edit Proxy Host");
		await expectSwitch(hostSwitch, { checked: true, disabled: false }, "the reopened window");
		await answered;
		await warning.waitFor({ state: "hidden" });
		await hostSwitch.uncheck();
		await openLocation(dialog);
		await expectSwitch(locationSwitch, { checked: false, disabled: false }, "the reopened /web location");
		await locationSwitch.check();
		await saveWindow(page, "Proxy Host");
		stored = await hostOf(api);
		assertFields(stored, { [field]: false }, "the proxy host after the second save");
		assertFields(stored.locations[0], { [field]: true }, "the /web location after the second save");

		// without the rule again: the host's switch is greyed out, the location that has it on is warned
		fake.exemption = "missing";
		await page.reload();
		await rowAction(page, HOST, "Edit");
		await windowTitled(page, "Edit Proxy Host");
		await ruleFirst.waitFor();
		await expectSwitch(hostSwitch, { checked: false, disabled: true }, "the host beside its /web location");
		await openLocation(dialog);
		await expectSwitch(locationSwitch, { checked: true, disabled: false }, "the /web location");
		await warning.waitFor();

		// it can be turned off, and a wrong click undone
		await locationSwitch.uncheck();
		await warning.waitFor({ state: "hidden" });
		await ruleFirst.waitFor();
		await expectSwitch(locationSwitch, { checked: false, disabled: false }, "the /web location turned off");
		await locationSwitch.check();
		await warning.waitFor();
		await page.keyboard.press("Escape");
		await windowClosed(page);
		console.log(
			"bot detection: host and location values, AppSec link, greyed out without the rule, for administrators only",
		);
	} finally {
		await page.unroute(STATE_URL);
		await cleanUp(api);
	}
}

export const botDetectionFlows = [{ name: "bot detection", run: botDetection }];
