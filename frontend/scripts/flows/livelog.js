// Monitoring, Live log: the stream shows a request made through a proxy host, hides the query string until the box is
// unchecked, pauses and resumes with the count of the lines kept back, filters by status class, shows the jump button
// when the reader scrolled up, and shows the card of a source that is off with its link to the settings. The flow turns
// Write log files on (and the traffic statistics off or on where it needs them) through the API and puts both back.
//
// The requests go to the HTTP proxy port of the host of the base URL: CHECK_HTTP_PORT (default 80), like
// .github/scripts/log-sample-check.js; the Host header picks the host. HTTP, because a host without a certificate has
// no HTTPS server of its own (its name would reach the default site).

import { request as httpRequest } from "node:http";
import process from "node:process";
import { cleanUp, readLogSwitches, setLogSwitches } from "./lib.js";

const PROXY_HOST = "flow-live.example.com";
const GONE_HOST = "flow-live-gone.example.com";
const SECRET = "flow-secret";
// the log keeps the lines of an earlier run: every path of this run is its own
const RUN = Date.now().toString(36);
const BURST = 45;
const BURST_AT_ONCE = 5;
const SEND_TRIES = 5;
// biome-ignore lint/style/noProcessEnv: the proxy port of the instance, as in the log sample check
const HTTP_PORT = Number(process.env.CHECK_HTTP_PORT ?? 80);
const NEW_LINES = /new lines?$/u;
// <ISO time> [<scope>] <type> <message>
const BACKEND_LINE = /^\d{4}-\d{2}-\d{2}T\S+ \[/u;
const SETTINGS_LINK = "Open Monitoring settings";

const lines = (page) => page.getByRole("region", { name: "Log lines", exact: true });
const rowsWith = (page, text) => lines(page).locator("button[aria-expanded]").filter({ hasText: text, visible: true });
const live = (page) => page.getByText("Live", { exact: true }).filter({ visible: true }).first();

// one request to a proxy port with the name of a host (no kept-alive connection, so a reload of nginx cannot reset it)
function send(base, { host, path }) {
	const options = {
		host: new URL(base).hostname,
		port: HTTP_PORT,
		path,
		headers: { host, connection: "close" },
		agent: false,
		timeout: 10_000,
	};
	return new Promise((resolve, reject) => {
		const req = httpRequest(options, (answer) => {
			answer.resume();
			answer.on("end", () => resolve(answer.statusCode));
		});
		req.on("timeout", () => req.destroy(new Error(`${host}${path}: no answer`)));
		req.on("error", reject);
		req.end();
	});
}

// the first requests after a save can meet the reload of nginx: sent again a few times
async function sendRetry(base, target) {
	let last;
	for (let attempt = 0; attempt < SEND_TRIES; attempt += 1) {
		try {
			// biome-ignore lint/performance/noAwaitInLoops: one try after the other
			return await send(base, target);
		} catch (error) {
			last = error;
			await new Promise((resolve) => setTimeout(resolve, 1000));
		}
	}
	throw last;
}

const viaProxy = (base, path) => sendRetry(base, { host: PROXY_HOST, path });
const viaGone = (base, path) => sendRetry(base, { host: GONE_HOST, path });

const atBottom = (page) =>
	page.waitForFunction(() => {
		const box = document.querySelector("section[aria-label='Log lines']");
		return box !== null && box.scrollHeight - box.scrollTop - box.clientHeight < 8;
	});

async function pickSource(page, name) {
	await page.locator("#live-source").click();
	await page.getByRole("option", { name, exact: true }).click();
}

// 1. a request shows as a row; the query string is hidden until the box is unchecked
async function rowAndRedaction(page, base) {
	await page.goto("/monitoring/live");
	await live(page).waitFor();
	await viaProxy(base, `/flow-redact-${RUN}?token=${SECRET}`);
	await rowsWith(page, `/flow-redact-${RUN}?[hidden]`).first().waitFor();
	if ((await page.locator("body").innerHTML()).includes(SECRET))
		throw new Error("the query string is on the page with the box checked");
	await page.locator("#live-redact").click();
	// the stream opens again; its history holds the line, and one more request makes sure there is a line after it
	for (let tries = 0; tries < 10; tries += 1) {
		// biome-ignore lint/performance/noAwaitInLoops: one request after the other
		await viaProxy(base, `/flow-redact-${RUN}?token=${SECRET}`);
		const shown = await rowsWith(page, SECRET)
			.first()
			.waitFor({ timeout: 2000 })
			.then(
				() => true,
				() => false,
			);
		if (shown) break;
	}
	await rowsWith(page, SECRET).first().waitFor({ timeout: 2000 });
	await page.locator("#live-redact").click();
	await rowsWith(page, "?[hidden]").first().waitFor();
	// the stream opens again with the query strings hidden
	await rowsWith(page, SECRET).first().waitFor({ state: "detached" });
}

// 2. Pause keeps the lines back and counts them; Resume shows them at the bottom
async function pauseAndResume(page, base) {
	await page.getByRole("button", { name: "Pause", exact: true }).click();
	await page.getByRole("button", { name: "Pause", exact: true }).waitFor({ state: "detached" });
	await viaProxy(base, `/flow-paused-${RUN}`);
	const resume = page.getByRole("button", { name: "Resume (1 new line)", exact: true });
	await resume.waitFor();
	if (await rowsWith(page, `/flow-paused-${RUN}`).count())
		throw new Error("a line was shown while the view was paused");
	await resume.click();
	await rowsWith(page, `/flow-paused-${RUN}`).first().waitFor();
	await atBottom(page);
	const last = await lines(page).locator("[data-row-key]").last().textContent();
	if (!last.includes(`/flow-paused-${RUN}`))
		throw new Error(`the last line after Resume is not the new one: ${last}`);
	await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
}

// 3. the Status filter: a 404 shows, a 200 does not
async function statusFilter(page, base) {
	await page.getByRole("toolbar", { name: "Status", exact: true }).getByText("4xx", { exact: true }).click();
	// the stream has opened again with the filter once the 200 line of the step before is gone
	await rowsWith(page, `/flow-paused-${RUN}`).first().waitFor({ state: "detached" });
	const okStatus = await viaProxy(base, `/flow-ok-filter-${RUN}`);
	await viaGone(base, `/flow-gone-filter-${RUN}`);
	await rowsWith(page, `/flow-gone-filter-${RUN}`).first().waitFor();
	if (await rowsWith(page, `/flow-ok-filter-${RUN}`).count())
		throw new Error(`a line with status ${okStatus} shows with the 4xx filter`);
	await page.getByRole("toolbar", { name: "Status", exact: true }).getByText("4xx", { exact: true }).click();
	await rowsWith(page, `/flow-ok-filter-${RUN}`).first().waitFor();
}

// 4. scrolled up, new lines raise the jump button; the button goes to the end
async function jumpButton(page, base) {
	for (let sent = 0; sent < BURST; sent += BURST_AT_ONCE) {
		// biome-ignore lint/performance/noAwaitInLoops: a few requests at a time
		await Promise.all(
			Array.from({ length: BURST_AT_ONCE }, (_, i) => viaGone(base, `/flow-burst-${RUN}-${sent + i}`)),
		);
	}
	await rowsWith(page, `/flow-burst-${RUN}-${BURST - 1}`)
		.first()
		.waitFor();
	await page.waitForFunction(() => {
		const box = document.querySelector("section[aria-label='Log lines']");
		return box !== null && box.scrollHeight > box.clientHeight + 100;
	});
	await atBottom(page);
	await lines(page).evaluate((box) => {
		box.scrollTop = 0;
	});
	// two frames: the scroll event is handled before the next lines arrive
	await page.evaluate(
		() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
	);
	for (let i = 0; i < 3; i += 1) {
		// biome-ignore lint/performance/noAwaitInLoops: one request after the other
		await viaGone(base, `/flow-after-scroll-${RUN}-${i}`);
	}
	const jump = page.getByRole("button", { name: NEW_LINES }).filter({ visible: true }).first();
	await jump.waitFor();
	await jump.click();
	await atBottom(page);
	await jump.waitFor({ state: "detached" });
}

// 5. the backend log: plain lines (no columns, no Host, Status or redaction control), filtered by the search box
async function backendSource(page) {
	await page.goto("/monitoring/live");
	await live(page).waitFor();
	await pickSource(page, "Backend log");
	const region = lines(page);
	await region.locator("[data-row-key]").first().waitFor();
	if ((await page.locator("#live-host").count()) > 0) throw new Error("the Host filter shows on the backend log");
	if ((await page.getByRole("toolbar", { name: "Status", exact: true }).count()) > 0)
		throw new Error("the Status filter shows on the backend log");
	if ((await page.locator("#live-redact").count()) > 0) throw new Error("the redaction box shows on the backend log");
	if ((await region.locator("button[aria-expanded]").count()) > 0)
		throw new Error("a backend line is a button with columns");
	const first = (await region.locator("[data-row-key]").first().textContent()) ?? "";
	if (!BACKEND_LINE.test(first.trim())) throw new Error(`a backend line has no time and scope: ${first}`);
	await page.locator("#live-search").fill("flow-no-such-text-in-the-backend-log");
	await page.getByText("No lines match the filters", { exact: true }).waitFor();
	await page.locator("#live-search").fill("");
	await region.locator("[data-row-key]").first().waitFor();
}

// 6. the sources that are off: the card, its link, and the Source options
async function offSources(page, api, base) {
	const switches = await readLogSwitches(api);
	// the page needs one of the two on: with the statistics locked off, Write log files off leaves no Monitoring page
	if (switches.locked.writeLogFiles || (switches.locked.trafficEnabled && !switches.trafficEnabled)) {
		console.log("  (a log switch is locked here: the sources that are off are not checked)");
		return;
	}
	// Write log files off, traffic statistics on: the access log is still written, the other logs are off
	await setLogSwitches(api, {
		writeLogFiles: false,
		trafficEnabled: switches.locked.trafficEnabled ? undefined : true,
	});
	await page.goto("/monitoring/live");
	await live(page).waitFor();
	await viaProxy(base, `/flow-traffic-only-${RUN}`);
	await rowsWith(page, `/flow-traffic-only-${RUN}`).first().waitFor();
	await page.locator("#live-source").click();
	await page.getByRole("option", { name: "Error log (off)", exact: true }).waitFor();
	await page.keyboard.press("Escape");
	await pickSource(page, "Error log (off)");
	await page.getByText("Write log files is off", { exact: true }).waitFor();
	const link = page.getByRole("link", { name: SETTINGS_LINK, exact: true });
	await link.waitFor();
	if ((await link.getAttribute("href")) !== "/settings/monitoring")
		throw new Error("the link does not lead to the settings");
	await link.click();
	await page.waitForURL("**/settings/monitoring");
}

// the proxy host passed the nginx test and answers 200 itself (not the default site with a 200 page)
async function proxyAnswers200(api, base, id) {
	const saved = await api("GET", `/nginx/proxy-hosts/${id}`);
	if (saved.npmpro_nginx_online === false)
		throw new Error(`the flow proxy host is offline: ${saved.npmpro_nginx_err}`);
	// the reload after the save can still be under way: give it a few seconds before a non-200 counts
	let status = 0;
	for (let attempt = 0; attempt < 10 && status !== 200; attempt++) {
		// biome-ignore lint/performance/noAwaitInLoops: one try after another
		if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500));
		status = await viaProxy(base, `/flow-check-${RUN}`);
	}
	if (status !== 200) throw new Error(`the flow proxy host answered ${status}, not 200`);
}

async function liveLog({ admin, base }) {
	const { page, api } = admin;
	const before = await readLogSwitches(api);
	if (before.locked.writeLogFiles && !before.writeLogFiles) {
		console.log("  (Write log files is locked off here: the Live log flow is skipped)");
		return;
	}
	try {
		await setLogSwitches(api, { writeLogFiles: true });
		const proxy = await api("POST", "/nginx/proxy-hosts", {
			domain_names: [PROXY_HOST],
			forward_scheme: "http",
			forward_host: "127.0.0.1",
			forward_port: 81,
			// a server level return answers 200 for every path before any location (a second `location /` would fail
			// the nginx test: the template has one), so the Status filter has a 2xx line to keep out
			advanced_config: 'return 200 "ok";',
		});
		await api("POST", "/nginx/dead-hosts", { domain_names: [GONE_HOST] });
		await proxyAnswers200(api, base, proxy.id);
		await rowAndRedaction(page, base);
		await pauseAndResume(page, base);
		await statusFilter(page, base);
		await jumpButton(page, base);
		await backendSource(page);
		await offSources(page, api, base);
	} finally {
		await cleanUp(api);
		try {
			await setLogSwitches(api, {
				writeLogFiles: before.locked.writeLogFiles ? undefined : before.writeLogFiles,
				trafficEnabled: before.locked.trafficEnabled ? undefined : before.trafficEnabled,
			});
		} catch (error) {
			console.error(`restoring the log switches failed: ${String(error.message).split("\n")[0]}`);
		}
	}
}

export const liveLogFlows = [{ name: "live log", run: liveLog }];
