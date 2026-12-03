// The CSP gate of the image smoke test (.github/workflows/docker.yml): opens every page and the listed menus and
// windows of a fresh NPMpro in a real browser and fails on any Content Security Policy violation or page error.
// The pages and actions are in scripts/csp-check.json; new UI parts add theirs there. Links found on the
// pages are followed too (the Settings sections, the Monitoring tabs). An action's steps are objects with
// one of: click, hover (the pointer moves to the element's centre in steps), waitFor (selectors), gone (a
// selector: waits until it is hidden or removed, e.g. a tooltip after its menu opened), press (a key), fill
// ([selector, text]: types the text into the field, e.g. a token name before Create),
// scroll (a selector: the element is scrolled into view, e.g. a card below the fold), viewport ([width, height],
// until the action ends), skipIfDisabled (a selector: the rest of the action is skipped, and logged, when that
// control is disabled, e.g. by an env var), skipIfMissing (a selector:
// the same when it is not on the page within 5 s, e.g. the map without GeoIP databases), seedAccessLists
// (a number: that many access lists named flow-csp-NN are created through the API, so a list has a paging
// bar; they are removed when the action ends), seedDnsCredential (true: a Cloudflare credential named
// flow-csp-dns is created through the API and removed when the action ends), seedProxyHost (true: a proxy host
// flow-csp.example is created through the API and removed when the action ends), providerDomains (true: the answer of
// Load domains is stubbed with two zones, so no provider is called), routeChallenges (true: the challenge list of
// a credential is stubbed with three records and a zone that failed, so the cleanup window shows its list, notes and
// confirm step without a provider call; a delete is never sent), seedWebhook (true: a webhook flow-csp-hook is created
// through the API and removed when the action ends), seedDdnsRecord (true: a Cloudflare credential for
// flow-csp-ddns.example and a disabled Dynamic DNS record flow-csp.flow-csp-ddns.example are created through the API
// and removed when the action ends; no provider is called) or reload (the page is reloaded).
// An action that fails runs once more (its seeded data is removed first): a pass on the second try prints a GitHub
// warning annotation, a second failure fails the run. A CSP violation or a page error is never tried again. A failed
// try prints the step it was on and saves a screenshot in FLOWS_SHOTS (default flow-failures).
// Usage: node scripts/csp-check.js <base URL> [chromium|webkit] [action name ...]
// (with action names only those actions run and the routes are not walked: for a local look at one action)
// The browser flows (scripts/flows/run.js) run after it on the same instance.
// A fresh instance gets its first user through the setup page (a random password); for an instance that is already
// set up, give that user's password in CSP_CHECK_PASSWORD (email admin@example.com).
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { chromium, webkit } from "playwright";
import { addedRows, rerunWarning, shotName, shouldRetry } from "./flows/runner.js";

const [base = "https://127.0.0.1:81", engine = "chromium", ...only] = process.argv.slice(2);
const config = JSON.parse(readFileSync(new URL("csp-check.json", import.meta.url), "utf8"));
const { routes } = config;
const actions = config.actions.filter((action) => only.length === 0 || only.includes(action.name));
// biome-ignore lint/style/noProcessEnv: the folder of the failure screenshots, as in flows/run.js
const shotsDir = process.env.FLOWS_SHOTS || "flow-failures";
const EMAIL = "admin@example.com";
// biome-ignore lint/style/noProcessEnv: a local run against an instance that is already set up
const password = process.env.CSP_CHECK_PASSWORD || `Ci-${randomBytes(12).toString("hex")}-9`;
const VIOLATION = /Content Security Policy/iu;
const problems = [];
// the paths opened and the paths they ended on (/settings redirects to /settings/landing-pages)
const visited = new Set();

// the challenge list of routeChallenges: an old record (ticked in advance), a recent one and one of unknown age
const challengeItem = (name, extra) => ({
	key: `${name}|set`,
	name,
	id: null,
	values: [`${"t".repeat(48)}-${name.length}`],
	age_seconds: 7200,
	recent: false,
	preselected: true,
	...extra,
});
const CHALLENGES_ANSWER = {
	supported: true,
	busy: false,
	items: [
		challengeItem("_acme-challenge.a.flow-csp.example"),
		challengeItem("_acme-challenge.b.flow-csp.example", { age_seconds: 120, recent: true, preselected: false }),
		challengeItem("_acme-challenge.c.flow-csp.example", { age_seconds: null, preselected: false }),
	],
	skipped_cnames: 1,
	truncated: true,
	failed_zones: [{ zone: "other.flow-csp.example", message: "The zone was not found for this credential" }],
};

// the plan and the reach probe of a host window's DNS tab, answered here: the instance has no public address and no
// provider, and a tick needs both to show its details. mode "wildcard": every name is served by a wildcard record
// and may own a record of its own (the choice the Convert button belongs to)
async function routeHostDns(page, mode) {
	const covered =
		mode === "wildcard"
			? {
					available: false,
					reason: "host-dns.covered-by-wildcard",
					covered_by: "*.example",
					own_allowed: true,
				}
			: { available: true, reason: null, covered_by: null, own_allowed: false };
	const answer = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
	await page.route("**/api/nginx/dns-check/plan", (route) =>
		route.fulfill(
			answer({
				address: "203.0.113.7",
				ipv6_address: null,
				host_disabled: false,
				names: route
					.request()
					.postDataJSON()
					.names.map((name) => ({
						name,
						message: null,
						...covered,
						credential: { id: 1, name: "flow-csp" },
						zone: "flow-csp.example",
						provider_label: "Cloudflare",
						address: "203.0.113.7",
						ipv6_address: null,
						ttl: 300,
						proxied_allowed: false,
						existing: null,
						on_tick: "create",
						adopt_allowed: null,
						wildcard_above: null,
					})),
			}),
		),
	);
	await page.route("**/api/nginx/dns-check/reach", (route) =>
		route.fulfill(answer({ result: "could-not-confirm", port: 80, detail: null, address: "203.0.113.7" })),
	);
}

// the access lists an action made with seedAccessLists, removed when it ends
const seeded = [];
// the credentials an action made with seedDnsCredential
const seededCredentials = [];
// the proxy hosts an action made with seedProxyHost
const seededHosts = [];
// the webhooks an action made with seedWebhook
const seededWebhooks = [];
// the Dynamic DNS records and credentials an action made with seedDdnsRecord
const seededDdnsRecords = [];
const seededDdnsCredentials = [];
// FLOWS_WEBKIT_WS (a remote Playwright WebKit server's WebSocket URL, local runs only) connects instead of launching
// biome-ignore lint/style/noProcessEnv: the same switch as in flows/run.js
const webkitWs = process.env.FLOWS_WEBKIT_WS;
// FLOWS_CDP (a remote Chromium's DevTools WebSocket URL, local runs only) does the same for Chromium
// biome-ignore lint/style/noProcessEnv: the same switch as in flows/run.js
const cdp = process.env.FLOWS_CDP;
const remoteChromium = engine !== "webkit" && Boolean(cdp);
let browser;
try {
	if (engine === "webkit" && webkitWs) browser = await webkit.connect(webkitWs);
	else if (remoteChromium) browser = await chromium.connectOverCDP(cdp);
	else browser = await (engine === "webkit" ? webkit : chromium).launch();
} catch (error) {
	// with a remote URL the error holds it and its token, so it is neither printed nor passed on as the cause
	// biome-ignore lint/style/useErrorCause: the token stays out of the log
	throw new Error(
		engine === "webkit" && webkitWs
			? "FLOWS_WEBKIT_WS did not connect"
			: remoteChromium
				? "FLOWS_CDP did not connect"
				: error.message,
	);
}
const options = { ignoreHTTPSErrors: true, locale: "en-US", viewport: { width: 1440, height: 900 } };

/** A page that records CSP violations and page errors under the name of what it is doing (page.step) */
async function watchedPage(browserContext) {
	await browserContext.addInitScript(() => {
		// the event also covers violations a browser does not log to the console
		document.addEventListener("securitypolicyviolation", (event) => {
			console.error(
				`Content Security Policy violation (event): ${event.effectiveDirective} blocked ${event.blockedURI || "inline"} at ${event.sourceFile}:${event.lineNumber}`,
			);
		});
	});
	const watched = await browserContext.newPage();
	// a remote Chromium ignores the context's viewport and stays 800 x 600: set it by hand (as flows/lib.js does)
	if (remoteChromium) {
		const session = await browserContext.newCDPSession(watched);
		await session.send("Emulation.setDeviceMetricsOverride", {
			...options.viewport,
			deviceScaleFactor: 1,
			mobile: false,
		});
	}
	// FLOWS_CPU_THROTTLE=4 slows the page's CPU four times (Chromium): a local way to make a slow runner's races show
	// biome-ignore lint/style/noProcessEnv: a local switch, as in flows/run.js
	const cpuThrottle = Number(process.env.FLOWS_CPU_THROTTLE) || 1;
	if (cpuThrottle > 1 && engine !== "webkit") {
		const session = await browserContext.newCDPSession(watched);
		await session.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle });
	}
	// a missing button fails its action in 10 s, not 30
	watched.setDefaultTimeout(10_000);
	// navigations get 30 s on a cold runner (the page's own default would shadow a context setting)
	watched.setDefaultNavigationTimeout(30_000);
	watched.step = "start";
	watched.on("console", (message) => {
		if (VIOLATION.test(message.text())) problems.push(`${watched.step}: ${message.text()}`);
	});
	watched.on("pageerror", (error) => problems.push(`${watched.step}: page error: ${error.message}`));
	return watched;
}

// the session's own requests: the same cookie as the page
let session;
const apiOf = (method, path, data) => session.request.fetch(`${base}/api${path}`, { method, data });

async function seedAccessLists(count) {
	for (let index = 1; index <= count; index++) {
		// biome-ignore lint/performance/noAwaitInLoops: one request after another
		const answer = await apiOf("POST", "/nginx/access-lists", {
			name: `flow-csp-${String(index).padStart(2, "0")}`,
			satisfy_any: true,
			items: [{ username: "csp", password: "flow-password-1" }],
			clients: [{ address: "10.0.0.0/8", directive: "allow" }],
		});
		if (!answer.ok()) throw new Error(`seeding an access list failed: ${answer.status()}`);
		seeded.push((await answer.json()).id);
	}
}

async function seedDnsCredential() {
	const answer = await apiOf("POST", "/nginx/dns-credentials", {
		name: "flow-csp-dns",
		provider: "cloudflare",
		ini: "dns_cloudflare_api_token=flow-token",
	});
	if (!answer.ok()) throw new Error(`seeding a DNS credential failed: ${answer.status()}`);
	seededCredentials.push((await answer.json()).id);
}

async function seedProxyHost() {
	const answer = await apiOf("POST", "/nginx/proxy-hosts", {
		domain_names: ["flow-csp.example"],
		forward_scheme: "http",
		forward_host: "127.0.0.1",
		forward_port: 8080,
	});
	if (!answer.ok()) throw new Error(`seeding a proxy host failed: ${answer.status()}`);
	seededHosts.push((await answer.json()).id);
}

async function seedWebhook() {
	// a webhook of a run that was killed would make the row's buttons ambiguous
	const left = await apiOf("GET", "/webhooks");
	const leftovers = left.ok() ? (await left.json()).filter((item) => item.name === "flow-csp-hook") : [];
	for (const hook of leftovers) {
		// biome-ignore lint/performance/noAwaitInLoops: one request after another
		await apiOf("DELETE", `/webhooks/${hook.id}`);
	}
	const answer = await apiOf("POST", "/webhooks", {
		name: "flow-csp-hook",
		url: "https://192.0.2.10/csp",
		events: ["*"],
		enabled: true,
		verify_tls: true,
	});
	if (!answer.ok()) throw new Error(`seeding a webhook failed: ${answer.status()}`);
	seededWebhooks.push((await answer.json()).id);
}

async function seedDdnsRecord() {
	const credential = await apiOf("POST", "/nginx/dns-credentials", {
		name: "flow-csp-ddns",
		provider: "cloudflare",
		ini: "dns_cloudflare_api_token=flow-token",
		domains: ["flow-csp-ddns.example"],
	});
	if (!credential.ok()) throw new Error(`seeding a DNS credential for a record failed: ${credential.status()}`);
	const credentialId = (await credential.json()).id;
	seededDdnsCredentials.push(credentialId);
	// disabled: nothing is checked or written
	const record = await apiOf("POST", "/nginx/ddns-records", {
		name: "flow-csp.flow-csp-ddns.example",
		kind: "address",
		ip_version: "ipv4",
		dns_credential_id: credentialId,
		enabled: false,
	});
	if (!record.ok()) throw new Error(`seeding a Dynamic DNS record failed: ${record.status()}`);
	seededDdnsRecords.push((await record.json()).id);
}

async function removeSeeded() {
	for (const id of seededDdnsRecords.splice(0)) {
		// biome-ignore lint/performance/noAwaitInLoops: one request after another
		await apiOf("DELETE", `/nginx/ddns-records/${id}`).catch(() => undefined);
	}
	for (const id of seededDdnsCredentials.splice(0)) {
		// biome-ignore lint/performance/noAwaitInLoops: one request after another
		await apiOf("DELETE", `/nginx/dns-credentials/${id}`).catch(() => undefined);
	}
	for (const id of seededWebhooks.splice(0)) {
		// biome-ignore lint/performance/noAwaitInLoops: one request after another
		await apiOf("DELETE", `/webhooks/${id}`).catch(() => undefined);
	}
	for (const id of seededHosts.splice(0)) {
		// biome-ignore lint/performance/noAwaitInLoops: one request after another
		await apiOf("DELETE", `/nginx/proxy-hosts/${id}`).catch(() => undefined);
	}
	for (const id of seededCredentials.splice(0)) {
		// biome-ignore lint/performance/noAwaitInLoops: one request after another
		await apiOf("DELETE", `/nginx/dns-credentials/${id}`).catch(() => undefined);
	}
	for (const id of seeded.splice(0)) {
		// biome-ignore lint/performance/noAwaitInLoops: one request after another
		await apiOf("DELETE", `/nginx/access-lists/${id}`).catch(() => undefined);
	}
}

// the app's error pages (main.jsx's crash page, components/Unhealthy.jsx) carry data-error-page
async function checkErrorPage(target, where) {
	if (await target.locator("[data-error-page]").first().isVisible()) problems.push(`error page shown ${where}`);
}

async function open(target, route) {
	target.step = route;
	await target.goto(new URL(route, base).href, { waitUntil: "load" });
	// pages that poll never go idle: wait at most 5 s, then a moment for effects that run late
	await target.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => undefined);
	await target.waitForTimeout(300);
	await checkErrorPage(target, `on ${route}`);
	visited.add(route);
	visited.add(new URL(target.url()).pathname);
}

async function appLinks(target) {
	const hrefs = await target.locator("a[href^='/']:not([target])").evaluateAll((all) => all.map((a) => a.pathname));
	return hrefs.filter((href) => !href.startsWith("/api"));
}

// the collections an action can add rows to through its windows, children before what they use (a host before its
// access list or certificate, a Dynamic DNS record before its credential)
const COLLECTIONS = [
	"/nginx/ddns-records",
	"/nginx/proxy-hosts",
	"/nginx/redirection-hosts",
	"/nginx/dead-hosts",
	"/nginx/streams",
	"/webhooks",
	"/nginx/access-lists",
	"/nginx/certificates",
	"/nginx/dns-credentials",
	"/api-tokens",
	"/users",
];

// the ids of every collection now
async function snapshot() {
	const ids = {};
	for (const path of COLLECTIONS) {
		// biome-ignore lint/performance/noAwaitInLoops: one request after another
		const answer = await apiOf("GET", path);
		ids[path] = answer.ok() ? (await answer.json()).map((row) => row.id) : [];
	}
	return ids;
}

// what an action that failed made through its windows (a user, an access list) is removed by id before it runs again:
// the second try would otherwise find it (a refused duplicate, a second row of the same name)
async function removeAdded(before) {
	const added = addedRows(before, await snapshot());
	const paths = COLLECTIONS.flatMap((path) => (added[path] ?? []).map((id) => `${path}/${id}`));
	for (const path of paths) {
		// biome-ignore lint/performance/noAwaitInLoops: one request after another
		await apiOf("DELETE", path).catch(() => undefined);
	}
}

// where an action stopped: its step, the page and a screenshot
async function describeFailure(page, action, failure, tryNo) {
	const step = JSON.stringify(action.steps[failure.stepIndex]);
	console.log(
		`${page.step}: try ${tryNo + 1} failed at step ${failure.stepIndex + 1} of ${action.steps.length} (${step}), page ${page.url()}: ${failure.error.message.split("\n")[0]}`,
	);
	mkdirSync(shotsDir, { recursive: true });
	await page
		.screenshot({ path: join(shotsDir, `csp-${shotName(action.name)}-try${tryNo + 1}.png`), timeout: 10_000 })
		.catch(() => undefined);
}

// one step of an action; true when the rest of the action is skipped (skipIfDisabled, skipIfMissing)
async function runStep(page, step) {
	// an action that needs a control an env var may lock (TRAFFIC_STATS): skipped, and said so, when disabled
	if (step.skipIfDisabled && (await page.locator(step.skipIfDisabled).first().isDisabled())) {
		console.log(`${page.step}: skipped (${step.skipIfDisabled} is disabled)`);
		return true;
	}
	// an action on a part that needs outside data (the map needs GeoIP databases): skipped, and said so, when absent
	if (
		step.skipIfMissing &&
		!(await page
			.locator(step.skipIfMissing)
			.first()
			.waitFor({ timeout: 5000 })
			.then(
				() => true,
				() => false,
			))
	) {
		console.log(`${page.step}: skipped (${step.skipIfMissing} is not on the page)`);
		return true;
	}
	if (step.seedAccessLists) await seedAccessLists(step.seedAccessLists);
	if (step.seedDnsCredential) await seedDnsCredential();
	if (step.seedProxyHost) await seedProxyHost();
	if (step.seedWebhook) await seedWebhook();
	if (step.seedDdnsRecord) await seedDdnsRecord();
	if (step.providerDomains)
		await page.route("**/api/nginx/dns-credentials/provider-domains", (route) =>
			route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					supported: true,
					truncated: false,
					zones: [
						{ name: "flow-csp-a.example", state: "new" },
						{ name: "flow-csp-b.example", state: "new" },
					],
				}),
			}),
		);
	if (step.routeHostDns) await routeHostDns(page, step.routeHostDns);
	if (step.routeChallenges)
		await page.route("**/api/nginx/dns-credentials/*/challenges", (route) =>
			route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify(CHALLENGES_ANSWER),
			}),
		);
	if (step.reload) await page.reload();
	if (step.viewport) await page.setViewportSize({ width: step.viewport[0], height: step.viewport[1] });
	if (step.colorScheme) await page.emulateMedia({ colorScheme: step.colorScheme });
	if (step.click) await page.locator(step.click).first().click();
	if (step.hover) {
		// stepped pointer moves: a teleported pointer does not open a second tooltip while the first is open
		const target = page.locator(step.hover).first();
		await target.waitFor({ state: "visible" });
		await target.scrollIntoViewIfNeeded();
		const box = await target.boundingBox();
		const x = box.x + box.width / 2;
		const y = box.y + box.height / 2;
		await page.mouse.move(x, y, { steps: 8 });
		// a small move inside the element: the tooltip of the previous trigger leaves its pointer state on the last move
		await page.mouse.move(x + 3, y, { steps: 3 });
	}
	if (step.waitFor) await page.locator(step.waitFor).first().waitFor();
	if (step.gone) await page.locator(step.gone).first().waitFor({ state: "hidden" });
	if (step.fill) await page.locator(step.fill[0]).first().fill(step.fill[1]);
	if (step.scroll) await page.locator(step.scroll).first().scrollIntoViewIfNeeded();
	if (step.press) await page.keyboard.press(step.press);
	return false;
}

// one try of an action's steps; returns null, or the error and the index of the step it stopped on
async function runAction(page, action) {
	let stepIndex = 0;
	try {
		for (const [index, step] of action.steps.entries()) {
			stepIndex = index;
			// biome-ignore lint/performance/noAwaitInLoops: the steps of an action run in order
			if (await runStep(page, step)) break;
		}
		// biome-ignore lint/suspicious/noPlaywrightWaitForTimeout: what opened may still add its styles
		await page.waitForTimeout(500);
		return null;
	} catch (error) {
		return { error, stepIndex };
	} finally {
		await removeSeeded();
		// a phone action changes the size: every action starts on the desktop size again
		await page.setViewportSize(options.viewport);
		// a dark action leaves the system theme to the next one
		await page.emulateMedia({ colorScheme: null });
	}
}

// setup on a fresh instance, then the login page itself in a context without a session
try {
	const setupContext = await browser.newContext(options);
	const setupPage = await watchedPage(setupContext);
	await open(setupPage, "/");
	// a page that polls or loads late may not show a form yet: wait for either form before choosing
	await setupPage.locator("#password, #login-email").first().waitFor();
	if ((await setupPage.locator("#password").count()) > 0) {
		setupPage.step = "setup";
		await setupPage.locator("#name").fill("Admin");
		await setupPage.locator("#email").fill(EMAIL);
		await setupPage.locator("#password").fill(password);
		await setupPage.locator("form button[type=submit]").click();
		await setupPage.locator("#login-email").or(setupPage.getByRole("navigation")).first().waitFor();
	}
	await setupContext.close();

	const context = await browser.newContext(options);
	session = context;
	const page = await watchedPage(context);
	await open(page, "/");
	// the language and theme menus of the signed-out page (dropdowns render in a portal: check each opens and closes)
	page.step = "signed-out menus";
	const menuTriggers = page.locator("button[aria-haspopup=menu]");
	await page.locator("#login-email").waitFor();
	const triggerCount = await menuTriggers.count();
	if (triggerCount !== 2) throw new Error(`expected 2 menu buttons on the signed-out page, found ${triggerCount}`);
	for (const trigger of await menuTriggers.all()) {
		// biome-ignore lint/performance/noAwaitInLoops: one menu, one after another
		await trigger.click();
		await page.getByRole("menu").waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("menu").waitFor({ state: "detached" });
	}
	page.step = "login";
	await page.locator("#login-email").fill(EMAIL);
	await page.locator("#login-password").fill(password);
	await page.locator("form button[type=submit]").click();
	await page.locator("#login-email").waitFor({ state: "detached" });

	// every listed route, then every app link found on the way that is not listed (one page at a time)
	// with action names given the routes are not walked
	const queue = only.length > 0 ? [] : [...routes];
	while (queue.length > 0) {
		const route = queue.shift();
		if (!visited.has(route)) {
			// biome-ignore lint/performance/noAwaitInLoops: one page, one route after another
			await open(page, route);
			for (const href of await appLinks(page)) if (!(visited.has(href) || queue.includes(href))) queue.push(href);
		}
	}

	for (const action of actions) {
		let firstFailure = null;
		// biome-ignore lint/performance/noAwaitInLoops: one action after another
		const rowsBefore = await snapshot();
		for (let tryNo = 0; tryNo < 2; tryNo++) {
			const problemsBefore = problems.length;
			// biome-ignore lint/performance/noAwaitInLoops: one page, one action after another
			await open(page, action.route);
			page.step = `${action.route}: ${action.name}`;
			const failure = await runAction(page, action);
			await checkErrorPage(page, `on ${action.route} (after ${action.name})`);
			if (!failure) {
				if (firstFailure) {
					console.log(`${page.step}: passed on its second try`);
					console.log(rerunWarning("action", page.step, firstFailure));
				}
				break;
			}
			await describeFailure(page, action, failure, tryNo);
			// a CSP violation or a page error of the try is the app's own error: the action is not tried again
			if (problems.length > problemsBefore || !shouldRetry(failure.error, tryNo)) {
				// the whole Playwright error: its call log says which locator waited for what (the CI log keeps only this)
				problems.push(`${page.step}: the action failed (fix scripts/csp-check.json): ${failure.error.message}`);
				break;
			}
			firstFailure = failure.error.message.split("\n")[0];
			await removeAdded(rowsBefore);
			console.log(`${page.step}: running once more`);
		}
	}
} catch (error) {
	// a throw (login, navigation) is a failure too; the findings collected so far are printed below
	console.error(`${engine}: the run stopped: ${error.message}`);
	process.exitCode = 1;
} finally {
	console.log(`${engine}: ${visited.size} paths, ${actions.length} actions`);
	console.log([...visited].sort((a, b) => a.localeCompare(b)).join(" "));
	for (const problem of problems) console.log(problem);
	if (problems.length > 0) {
		console.log(`${problems.length} problems`);
		process.exitCode = 1;
	}
	// the findings are printed first; a browser that does not close only gets logged
	try {
		await browser.close();
	} catch (error) {
		console.error(`${engine}: the browser did not close: ${error.message.split("\n")[0]}`);
	}
}
