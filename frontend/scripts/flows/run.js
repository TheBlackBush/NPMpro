// The browser flows of the image smoke test (.github/workflows/docker.yml), run after the CSP check on the same
// container: the four host lists and their windows, the View window of a limited user, a proxy host with a location
// and an access list, a save nginx refuses and its re-save, the unsaved-changes question, a settings save, the phone
// list, the MFA and help windows, the Users sign-in column, a username set, used and removed, the strength of a new
// password, a refused save that opens a collapsed card, the response buffering select and the bot detection switch of a
// host and a location, a page chunk that cannot load, the takeover of an older installation, the header search and the
// language switch. Flows create their data and remove it (names flow-...).
// A flow that fails runs once more (its data removed first, FLOWS_RERUN=1 for that try): a pass prints a GitHub warning
// annotation, a second failure fails the run. Every failure prints where it happened and the pages open at that moment,
// and saves a screenshot of each in FLOWS_SHOTS (default flow-failures; the smoke test uploads it when the job fails).
// Usage: FLOWS_PASSWORD=... node scripts/flows/run.js <base URL> [chromium|webkit] [flow name ...]
// The instance must be set up (the CSP check does that); FLOWS_PASSWORD is the password of admin@example.com.
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { chromium, webkit } from "playwright";
import { allowedHostFlows } from "./allowedhosts.js";
import { appFlows } from "./app.js";
import { botDetectionFlows } from "./botdetection.js";
import { bufferingFlows } from "./buffering.js";
import { chunkFlows } from "./chunk.js";
import { ddnsFlows } from "./ddns.js";
import { dnsFlows } from "./dns.js";
import { hostDnsFlows } from "./hostdns.js";
import { hostFlows } from "./hosts.js";
import { httpsRedirectFlows } from "./httpsredirect.js";
import { ADMIN_EMAIL, removeFlowData, signIn, VIEWER_EMAIL } from "./lib.js";
import { liveLogFlows } from "./livelog.js";
import { menuFlows } from "./menu.js";
import { migrationFlows } from "./migration.js";
import { monitoringFlows } from "./monitoring.js";
import { notificationsFlows } from "./notifications.js";
import { passwordFlows } from "./passwords.js";
import { rateLimitFlows } from "./ratelimit.js";
import { firstScriptFrame, NoRetryError, rerunWarning, shotName, shouldRetry, trackContexts } from "./runner.js";
import { searchFlows } from "./search.js";
import { serverFlows } from "./servers.js";
import { settingsJumpFlows } from "./settingsjump.js";
import { shadowedFlows } from "./shadowed.js";
import { usernameFlows } from "./usernames.js";
import { webhookFlows } from "./webhooks.js";
import { windowFlows } from "./windows.js";

const [base = "https://127.0.0.1:81", engine = "chromium", ...only] = process.argv.slice(2);
// biome-ignore lint/style/noProcessEnv: the password of the first user comes from the workflow
const password = process.env.FLOWS_PASSWORD;
if (!password) throw new Error("FLOWS_PASSWORD is not set");
const viewerPassword = `Flow-${randomBytes(12).toString("hex")}-1`;
// the limited user: views every host type and what their windows read, manages nothing
const VIEWER_PERMISSIONS = {
	visibility: "all",
	proxy_hosts: "view",
	redirection_hosts: "view",
	dead_hosts: "view",
	streams: "view",
	access_lists: "view",
	certificates: "view",
};

const flows = [
	...hostFlows,
	...windowFlows,
	...appFlows,
	...dnsFlows,
	...hostDnsFlows,
	...allowedHostFlows,
	...ddnsFlows,
	...notificationsFlows,
	...webhookFlows,
	...serverFlows,
	...liveLogFlows,
	...monitoringFlows,
	...rateLimitFlows,
	...bufferingFlows,
	...botDetectionFlows,
	...shadowedFlows,
	...usernameFlows,
	...passwordFlows,
	...settingsJumpFlows,
	...httpsRedirectFlows,
	...searchFlows,
	...menuFlows,
	...migrationFlows,
	...chunkFlows,
].filter((flow) => only.length === 0 || only.includes(flow.name));
// FLOWS_CDP (a remote Chromium's DevTools WebSocket URL, for machines that cannot launch one) is for local runs only;
// the smoke test launches Chromium itself. The URL holds a token: no message prints it.
// biome-ignore lint/style/noProcessEnv: the switch is read once
const cdp = process.env.FLOWS_CDP;
// FLOWS_WEBKIT_WS (a remote Playwright WebKit server's WebSocket URL, with its token) does the same for WebKit
// biome-ignore lint/style/noProcessEnv: the switch is read once
const webkitWs = process.env.FLOWS_WEBKIT_WS;
const firstLine = (error) =>
	String(error.message)
		.split("\n")[0]
		.replaceAll(cdp || "\u0000", "<FLOWS_CDP>")
		.replaceAll(webkitWs || "\u0000", "<FLOWS_WEBKIT_WS>");
// biome-ignore lint/style/noProcessEnv: the folder of the failure screenshots
const shotsDir = process.env.FLOWS_SHOTS || "flow-failures";
// FLOWS_CPU_THROTTLE=4 slows every page's CPU four times (Chromium): a local way to make a slow runner's races show
// biome-ignore lint/style/noProcessEnv: a local switch
const cpuThrottle = Number(process.env.FLOWS_CPU_THROTTLE) || 1;
const failed = [];
const rerunPassed = [];
let tracker;
// FLOWS_RERUN marks the second try of a flow (the flows that hit a rate limit read it); a run started with it keeps it
// biome-ignore lint/style/noProcessEnv: the flows read the mark at each use
const markedFromOutside = process.env.FLOWS_RERUN;
function markRerun(on) {
	// biome-ignore lint/style/noProcessEnv: the flows read the mark at each use
	process.env.FLOWS_RERUN = on ? "1" : (markedFromOutside ?? "");
}

// one try of a flow: a page error of the admin page fails it too, and is the app's own error (never tried again)
async function tryFlow(flow, env, rerun) {
	const errorsBefore = admin.errors.length;
	const started = Date.now();
	tracker.clearEvents();
	markRerun(rerun);
	try {
		await flow.run(env);
		const errors = admin.errors.slice(errorsBefore);
		if (errors.length > 0) throw new NoRetryError(`page error: ${errors[0]}`);
	} finally {
		markRerun(false);
	}
	return Date.now() - started;
}

// where a failure happened: the first stack frame in scripts/, every page open at that moment (not only the admin
// page: a flow's own context is open until the flow is over) and a screenshot of each
async function describeFailure(flow, error, tryNo) {
	const pages = tracker.open().flatMap((context) => context.pages());
	const urls = pages.map((page) => page.url());
	console.log(
		`FAIL ${flow.name}: ${firstLine(error)} (try ${tryNo + 1}, at ${firstScriptFrame(error) ?? "no script frame"}; open pages: ${urls.join(" ") || "none"})`,
	);
	for (const event of tracker.events()) console.log(`  ${event.replaceAll(cdp || "\u0000", "<FLOWS_CDP>")}`);
	mkdirSync(shotsDir, { recursive: true });
	for (const [index, page] of pages.entries()) {
		// biome-ignore lint/performance/noAwaitInLoops: one screenshot after the other
		await page
			.screenshot({
				path: join(shotsDir, `${shotName(flow.name)}-try${tryNo + 1}-page${index + 1}.png`),
				timeout: 10_000,
			})
			.catch(() => undefined);
	}
}

// a flow that fails runs once more with its data removed (a page error or a CSP violation is not tried again); a pass
// on the second try is a warning annotation, a second failure fails the run
async function runWithRerun(flow, env) {
	let firstFailure = null;
	for (let tryNo = 0; tryNo < 2; tryNo++) {
		try {
			// biome-ignore lint/performance/noAwaitInLoops: a try after the first one
			const ms = await tryFlow(flow, env, tryNo > 0);
			console.log(`ok ${flow.name} (${ms} ms${firstFailure ? ", second try" : ""})`);
			if (firstFailure) {
				rerunPassed.push(flow.name);
				console.log(rerunWarning("flow", flow.name, firstFailure));
			}
			break;
		} catch (error) {
			await describeFailure(flow, error, tryNo);
			// a page error or a CSP violation of any page of the try (the flow's own contexts too) ends the flow here
			const pageErrors = tracker.pageErrors();
			if (!shouldRetry(error, tryNo, pageErrors)) {
				if (pageErrors.length > 0)
					console.log(`${flow.name}: not tried again, a page reported ${pageErrors[0]}`);
				failed.push(flow.name);
				break;
			}
			firstFailure = firstLine(error);
			try {
				// the first try's pages and routes go, and the data it left (the viewer stays)
				await tracker.closeAll(admin.context);
				await admin.page.unrouteAll({ behavior: "ignoreErrors" });
				await admin.context.unrouteAll({ behavior: "ignoreErrors" });
				await removeFlowData(admin.api, false);
			} catch (cleanError) {
				console.log(`the cleanup before the second try failed: ${firstLine(cleanError)}`);
				failed.push(flow.name);
				break;
			}
			console.log(`${flow.name}: running once more`);
		}
	}
	await tracker.closeAll(admin.context);
}
let browser;
let admin;
let remote = null;
try {
	try {
		if (engine === "webkit" && webkitWs) {
			remote = "FLOWS_WEBKIT_WS";
			browser = await webkit.connect(webkitWs);
		} else if (cdp) {
			remote = "FLOWS_CDP";
			browser = await chromium.connectOverCDP(cdp);
		} else {
			browser = await (engine === "webkit" ? webkit : chromium).launch();
		}
	} catch (error) {
		// a remote connect error holds the browser URL and its token, so it is not passed on as the cause
		// biome-ignore lint/style/useErrorCause: the token stays out of the log
		throw new Error(`the browser did not start: ${remote ? `${remote} did not connect` : firstLine(error)}`, {
			cause: remote ? undefined : error,
		});
	}
	tracker = trackContexts(browser, cpuThrottle);
	admin = await signIn(browser, base, ADMIN_EMAIL, password);
	// what a run that stopped half way left
	await removeFlowData(admin.api);
	const viewer = await admin.api("POST", "/users", {
		name: "Flow Viewer",
		email: VIEWER_EMAIL,
		roles: [],
		is_disabled: false,
		auth: { type: "password", secret: viewerPassword },
	});
	await admin.api("PUT", `/users/${viewer.id}/permissions`, VIEWER_PERMISSIONS);
	const env = { browser, base, admin, password, viewerPassword };
	for (const flow of flows) {
		// biome-ignore lint/performance/noAwaitInLoops: one flow after another on the one admin session
		await runWithRerun(flow, env);
	}
} catch (error) {
	console.error(`${engine}: the run stopped: ${firstLine(error)}`);
	process.exitCode = 1;
} finally {
	// the flows remove their own data; this also removes the viewer and what a failed step left
	try {
		if (admin) await removeFlowData(admin.api);
	} catch (error) {
		console.error(`${engine}: the cleanup failed: ${firstLine(error)}`);
		process.exitCode = 1;
	}
	try {
		await browser?.close();
	} catch (error) {
		console.error(`${engine}: the browser did not close: ${firstLine(error)}`);
	}
}
if (!process.exitCode) console.log(`${engine}: ${flows.length - failed.length} of ${flows.length} flows passed`);
if (rerunPassed.length > 0) console.log(`passed on the second try: ${rerunPassed.join(", ")}`);
if (failed.length > 0) {
	console.log(`failed: ${failed.join(", ")}`);
	process.exitCode = 1;
}
