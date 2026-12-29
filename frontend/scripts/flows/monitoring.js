// Monitoring with clients from the local network: requests made from the runner (a private address) to a 404 host over
// plain HTTP. Both flows turn traffic statistics on and put the settings back.
// "local network traffic": they are counted under the country "~L", which Traffic shows as "Local network" with a house
// icon and the dashboard's Top countries today card leaves out. It needs a country database on the instance (the smoke
// test copies a test one); without it the flow prints why and skips.
// "hide local traffic": the switch in Settings takes them out of the numbers, with a note on Traffic, the dashboard and
// the Live log, and brings them back. It needs no country database.
//
// The requests go to FLOWS_HTTP_URL (default: http on port CHECK_HTTP_PORT or 80 of the host of the base URL); the Host
// header picks the host.

import { request as httpRequest } from "node:http";
import process from "node:process";
import { cleanUp, readLogSwitches, setLogSwitches } from "./lib.js";

const HOST = "flow-local.example.com";
const LOCAL = "~L";
const REQUESTS = 5;
const WAIT_MS = 120_000;
const POLL_MS = 3000;
const SEND_TRIES = 5;
const LABEL = "Local network";
const EMPTY_CARD = "No data yet";
const SUMMARY_WAIT_MS = 30_000;

// biome-ignore lint/style/noProcessEnv: where the proxy port of the instance is reachable, as in the live log flow
const HTTP_URL = process.env.FLOWS_HTTP_URL;
// biome-ignore lint/style/noProcessEnv: the proxy port of the instance, as in the live log flow
const HTTP_PORT = process.env.CHECK_HTTP_PORT ?? 80;
const httpUrl = (base) => HTTP_URL || `http://${new URL(base).hostname}:${HTTP_PORT}`;

// one request with the name of a host (no kept-alive connection, so a reload of nginx cannot reset it)
function send(base, host) {
	const url = new URL(httpUrl(base));
	const options = {
		host: url.hostname,
		port: url.port || 80,
		path: `/flow-local-${Date.now().toString(36)}`,
		headers: { host, connection: "close" },
		agent: false,
		timeout: 10_000,
	};
	return new Promise((resolve, reject) => {
		const req = httpRequest(options, (answer) => {
			answer.resume();
			answer.on("end", () => resolve(answer.statusCode));
		});
		req.on("timeout", () => req.destroy(new Error(`${host}: no answer`)));
		req.on("error", reject);
		req.end();
	});
}

// the first requests after a save can meet the reload of nginx: sent again a few times
async function sendRetry(base, host = HOST) {
	let last;
	for (let attempt = 0; attempt < SEND_TRIES; attempt += 1) {
		try {
			// biome-ignore lint/performance/noAwaitInLoops: one try after the other
			return await send(base, host);
		} catch (error) {
			last = error;
			await new Promise((resolve) => setTimeout(resolve, 1000));
		}
	}
	throw last;
}

const countedLocal = async (api) => {
	const traffic = await api("GET", `/monitoring/traffic?range=24h&host=${HOST}`);
	return traffic.countries.find((row) => row.country === LOCAL)?.requests ?? 0;
};

// requests are sent until the counted row shows (the log is read and flushed on a timer)
async function waitForCountedRow(api, base) {
	const deadline = Date.now() + WAIT_MS;
	while (Date.now() < deadline) {
		// biome-ignore lint/performance/noAwaitInLoops: one round after the other
		await sendRetry(base);
		if ((await countedLocal(api)) > 0) return;
		await new Promise((resolve) => setTimeout(resolve, POLL_MS));
	}
	throw new Error(`no ${LOCAL} row for ${HOST} after ${WAIT_MS / 1000} s`);
}

// Traffic: the Top countries list has the row "Local network" with a house icon (no flag)
async function trafficPage(page) {
	await page.goto("/monitoring/traffic");
	const card = page
		.locator("[data-slot=card]")
		.filter({ has: page.getByRole("heading", { name: "Top countries", exact: true }) });
	const row = card.locator("span.inline-flex").filter({ hasText: LABEL, visible: true }).first();
	await row.waitFor();
	if ((await row.locator("svg.lucide-house").count()) === 0) throw new Error(`the ${LABEL} row has no house icon`);
	if ((await page.locator("body").textContent()).includes(LOCAL))
		throw new Error(`the page shows the raw code ${LOCAL}`);
}

// the summary counts the requests sent (so the dashboard check below is not vacuous); it is cached for a short time
async function summaryWithTraffic(api) {
	const deadline = Date.now() + SUMMARY_WAIT_MS;
	while (true) {
		// biome-ignore lint/performance/noAwaitInLoops: one read after the other
		const summary = await api("GET", "/monitoring/summary");
		if (summary.requests_today > 0) return summary;
		if (Date.now() > deadline) throw new Error("the summary does not count today's requests");
		await new Promise((resolve) => setTimeout(resolve, POLL_MS));
	}
}

// the dashboard's Top countries today card never lists the local network: it shows its empty text when the summary has
// no country, or a list without it
async function dashboard(page, api) {
	const summary = await summaryWithTraffic(api);
	const countries = summary.top_countries_today ?? [];
	const list = JSON.stringify(countries);
	if (list.includes(LOCAL) || summary.top_country_today === LOCAL)
		throw new Error(`the summary has ${LOCAL} in the top countries today: ${list}`);
	// the card's numbers load after the page: the summary has been read once its answer is in
	const read = page.waitForResponse((answer) => answer.url().includes("/api/monitoring/summary"));
	await page.goto("/");
	await read;
	const card = page.locator("[data-slot=card]").filter({ hasText: "Top countries today" }).first();
	await card.waitFor();
	const text = (await card.textContent()) ?? "";
	if (countries.length === 0) {
		if (!text.includes(EMPTY_CARD))
			throw new Error(`the Top countries today card has no country but shows: ${text}`);
	} else if (text.includes(EMPTY_CARD)) {
		throw new Error("the Top countries today card shows its empty text although the summary has countries");
	}
	if (text.includes(LABEL) || text.includes(LOCAL)) throw new Error(`the Top countries today card shows ${LABEL}`);
	if ((await page.locator("body").textContent()).includes(LOCAL))
		throw new Error(`the dashboard shows the raw code ${LOCAL}`);
}

async function localNetworkTraffic({ admin, base }) {
	const { page, api } = admin;
	const before = await readLogSwitches(api);
	if (before.locked.trafficEnabled && !before.trafficEnabled) {
		console.log("  (traffic statistics are locked off here: the local network flow is skipped)");
		return;
	}
	try {
		await setLogSwitches(api, { trafficEnabled: true });
		const status = (await api("GET", "/monitoring/traffic?range=24h")).status;
		if (!status.geoip) {
			console.log("  (no country database on this instance: the local network flow is skipped)");
			return;
		}
		await api("POST", "/nginx/dead-hosts", { domain_names: [HOST] });
		for (let i = 0; i < REQUESTS; i += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: one request after the other
			await sendRetry(base);
		}
		await waitForCountedRow(api, base);
		await trafficPage(page);
		await dashboard(page, api);
		console.log(`local network: ${LABEL} with a house icon in Traffic, not in the dashboard's Top countries card`);
	} finally {
		await cleanUp(api);
		try {
			await setLogSwitches(api, {
				trafficEnabled: before.locked.trafficEnabled ? undefined : before.trafficEnabled,
			});
		} catch (error) {
			console.error(`restoring the traffic switch failed: ${String(error.message).split("\n")[0]}`);
		}
	}
}

const HIDE_HOST = "flow-hide.example.com";
const SWITCH_LOCAL = "#monitoring-hide-local";
const SWITCH_TAILSCALE = "#monitoring-hide-tailscale";

const trafficOf = (api, host = "") => api("GET", `/monitoring/traffic?range=24h${host ? `&host=${host}` : ""}`);

// requests are sent until the statistics have them (the log is read and flushed on a timer)
async function waitForCount(api, base, host) {
	const deadline = Date.now() + WAIT_MS;
	while (Date.now() < deadline) {
		// biome-ignore lint/performance/noAwaitInLoops: one round after the other
		await sendRetry(base, host);
		const { totals } = await trafficOf(api, host);
		if (totals.requests > 0) return totals.requests;
		await new Promise((resolve) => setTimeout(resolve, POLL_MS));
	}
	throw new Error(`no request of ${host} is counted after ${WAIT_MS / 1000} s`);
}

// Settings, Local traffic: the second switch waits for the first one; the save is read back through the API
async function switchHideLocal(page, api, on) {
	await page.goto("/settings/monitoring");
	const local = page.locator(SWITCH_LOCAL);
	await local.waitFor();
	const second = page.locator(SWITCH_TAILSCALE);
	if ((await second.isDisabled()) !== on)
		throw new Error(`the Tailscale switch is ${on ? "usable" : "greyed out"} before the first one changes`);
	await local.setChecked(on);
	if ((await second.isDisabled()) === on) throw new Error("the Tailscale switch does not follow the first one");
	await Promise.all([
		page.waitForResponse(
			(answer) => answer.url().includes("/settings/monitoring") && answer.request().method() === "PUT",
		),
		page.locator("form").getByRole("button", { name: "Save", exact: true }).click(),
	]);
	const stored = await api("GET", "/settings/monitoring");
	if (stored.hide_local !== on) throw new Error(`hide_local is ${stored.hide_local}, expected ${on}`);
}

// the note on Traffic and the dashboard's requests card and the checkbox of the Live log, there or not
async function hiddenNotes(page, shown) {
	await page.goto(`/monitoring/traffic?host=${HIDE_HOST}`);
	await page.getByText("Requests over time").first().waitFor();
	const note = page.locator("[data-hidden-traffic]");
	if (shown) {
		await note.getByText("Local network traffic is hidden").waitFor();
		// only this machine asks for the host, so nothing is left and the note says what to check
		await note.getByRole("link", { name: "What to check" }).waitFor();
	} else if ((await note.count()) > 0) throw new Error("Traffic says something is hidden while the option is off");
	await page.goto("/");
	const card = page.locator("[data-slot=card]").filter({ hasText: "Requests today" }).first();
	await card.waitFor();
	const inCard = ((await card.textContent()) ?? "").includes("Local hidden");
	if (inCard !== shown) throw new Error(`the requests card ${inCard ? "says" : "does not say"} that local is hidden`);
	await page.goto("/monitoring/live");
	await page.locator("#live-source").waitFor();
	const filter = page.locator("#live-hide-local");
	// the checkbox comes with the answer of the log sources, and the stream opens only after it: "Live" says it is rendered
	await page.getByText("Live", { exact: true }).filter({ visible: true }).first().waitFor();
	if (shown) await liveLogFilter(page, filter);
	else if ((await filter.count()) > 0) throw new Error("the Live log offers to hide lines while the option is off");
}

// the requests of this machine are in the access log: hidden at first, there without the tick, hidden again with it
async function liveLogFilter(page, filter) {
	await filter.waitFor();
	if (!(await filter.isChecked())) throw new Error("the Live log's checkbox is not ticked while the option is on");
	await page.locator("#live-search").fill(HIDE_HOST);
	const rows = page.locator("[data-row-key]").filter({ hasText: HIDE_HOST });
	const none = page.getByText("No lines match the filters");
	await none.first().waitFor();
	await filter.click();
	await rows.first().waitFor();
	await filter.click();
	await none.first().waitFor();
	if ((await rows.count()) > 0) throw new Error("local lines are still there after the checkbox is ticked again");
}

async function hideLocalTraffic({ admin, base }) {
	const { page, api } = admin;
	const before = await readLogSwitches(api);
	const settings = await api("GET", "/settings/monitoring");
	const hideLocked = settings.locked.includes("hide_local") || settings.locked.includes("hide_tailscale");
	if ((before.locked.trafficEnabled && !before.trafficEnabled) || hideLocked) {
		console.log("  (traffic statistics or a hide option are locked here: the hide local traffic flow is skipped)");
		return;
	}
	try {
		await setLogSwitches(api, { trafficEnabled: true });
		await api("PUT", "/settings/monitoring", { hide_local: false, hide_tailscale: false });
		await api("POST", "/nginx/dead-hosts", { domain_names: [HIDE_HOST] });
		const counted = await waitForCount(api, base, HIDE_HOST);
		await hiddenNotes(page, false);

		await switchHideLocal(page, api, true);
		const hidden = await trafficOf(api, HIDE_HOST);
		if (hidden.totals.requests !== 0 || hidden.hidden.requests < counted)
			throw new Error(`${hidden.totals.requests} requests left, ${hidden.hidden.requests} hidden of ${counted}`);
		await hiddenNotes(page, true);

		await switchHideLocal(page, api, false);
		const again = await trafficOf(api, HIDE_HOST);
		if (again.totals.requests < counted) throw new Error("the hidden requests are not back");
		await hiddenNotes(page, false);
		console.log("hide local traffic: numbers and notes follow the switch, and the requests are back after it");
	} finally {
		await cleanUp(api);
		const failed = (error) =>
			console.error(`restoring the monitoring settings failed: ${String(error.message).split("\n")[0]}`);
		const { hide_local, hide_tailscale } = settings;
		await api("PUT", "/settings/monitoring", { hide_local, hide_tailscale }).catch(failed);
		await setLogSwitches(api, {
			trafficEnabled: before.locked.trafficEnabled ? undefined : before.trafficEnabled,
		}).catch(failed);
	}
}

export const monitoringFlows = [
	{ name: "local network traffic", run: localNetworkTraffic },
	{ name: "hide local traffic", run: hideLocalTraffic },
];
