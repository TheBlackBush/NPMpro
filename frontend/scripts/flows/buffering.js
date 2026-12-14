// The response buffering select (item 50): a mode on a proxy host and on a custom location, the location's select
// disabled with its notice when the scheme cannot use it, both saved and shown again when the window reopens. The
// flow creates its data as flow-buffering... and removes it, also when a step fails.
import { addDomain, assertFields, cleanUp, openTab, rowAction, saveWindow, windowClosed, windowTitled } from "./lib.js";

const HOST = "flow-buffering.example.com";
const HOST_SELECT = "#npmproProxyResponseBuffering";
const LOCATION_SELECT = "[role=combobox][id^=npmproProxyResponseBuffering-]";
const LOCATION_SCHEME = "[role=combobox][id^=forwardScheme-]";
const RAM_HINT = "Buffered in memory only, never on disk, and X-Accel-Buffering is ignored.";
const HTTP_ONLY = "Only available for http and https upstreams.";
const RESET_NOTICE = "Options that do not work with this scheme were turned off.";

const hostOf = async (api) => (await api("GET", "/nginx/proxy-hosts")).find((row) => row.domain_names.includes(HOST));
const choose = async (page, trigger, option) => {
	await trigger.click();
	await page.getByRole("option", { name: option, exact: true }).click();
};
const shows = (locator, text) => locator.filter({ hasText: text }).first().waitFor();

async function responseBuffering({ admin }) {
	const { page, api } = admin;
	const dialog = page.getByRole("dialog");
	try {
		await page.goto("/nginx/proxy");
		await page.getByRole("button", { name: "Add Proxy Host", exact: true }).first().click();
		await windowTitled(page, "Add Proxy Host");
		await addDomain(dialog, HOST);
		await dialog.locator("input[name=forwardHost]").fill("10.0.0.5");
		await dialog.locator("input[name=forwardPort]").fill("80");
		await shows(dialog.locator(HOST_SELECT), "On (auto)");
		await choose(page, dialog.locator(HOST_SELECT), "RAM only (forced)");
		await shows(dialog, RAM_HINT);

		await openTab(dialog, "locations");
		await dialog.getByRole("button", { name: "Add Location", exact: true }).click();
		await dialog.locator('input[name="locations.0.path"]').fill("/events");
		await dialog.locator('input[name="locations.0.forwardHost"]').fill("10.0.0.6");
		await dialog.locator('input[name="locations.0.forwardPort"]').fill("8080");
		const locationSelect = dialog.locator(LOCATION_SELECT).first();
		await choose(page, locationSelect, "Off (auto)");
		// grpc cannot use it: back to On (auto), disabled, with the notice under the scheme
		await choose(page, dialog.locator(LOCATION_SCHEME).first(), "grpc://");
		await shows(dialog, RESET_NOTICE);
		await shows(dialog, HTTP_ONLY);
		await shows(locationSelect, "On (auto)");
		if (!(await locationSelect.isDisabled()))
			throw new Error("the location's buffering select is enabled for grpc");
		await choose(page, dialog.locator(LOCATION_SCHEME).first(), "http://");
		await choose(page, locationSelect, "Off (auto)");
		await saveWindow(page, "Proxy Host");

		const stored = await hostOf(api);
		assertFields(stored, { npmpro_proxy_response_buffering: "ram_only_forced" }, "the stored proxy host");
		assertFields(
			stored.locations[0],
			{ npmpro_proxy_response_buffering: "off_auto" },
			"the stored /events location",
		);

		await rowAction(page, HOST, "Edit");
		await windowTitled(page, "Edit Proxy Host");
		await shows(dialog.locator(HOST_SELECT), "RAM only (forced)");
		await openTab(dialog, "locations");
		const body = dialog.locator("[id^=location-body-]").first();
		if (!(await body.isVisible())) await dialog.locator("button[aria-controls^=location-body-]").first().click();
		await shows(dialog.locator(LOCATION_SELECT).first(), "Off (auto)");
		await page.keyboard.press("Escape");
		await windowClosed(page);
		console.log("response buffering: host and location modes saved and reopened, the grpc reset and its notice");
	} finally {
		await cleanUp(api);
	}
}

export const bufferingFlows = [{ name: "response buffering", run: responseBuffering }];
