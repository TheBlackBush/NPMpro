// The parts of the flow runner (scripts/flows/run.js) that need no browser, so they are unit tested
// (runner.test.js): which failure gets one more try, where a failure happened, and the annotation of a pass on the
// second try. Used by scripts/csp-check.js too.

/** A failure that is the app's own error (a page error or a CSP violation): it is never tried again */
export class NoRetryError extends Error {}

/**
 * Whether a flow or action that failed on try attempt (0 for the first) runs once more: one more try only, and never
 * for a page error or a CSP violation, whether the failure itself is one or only came with one (a timeout on a page
 * that crashed).
 *
 * @param   {Error}    error
 * @param   {number}   attempt
 * @param   {string[]} [pageErrors]  what the pages of the try reported (trackContexts().pageErrors())
 * @returns {boolean}
 */
export function shouldRetry(error, attempt, pageErrors = []) {
	return attempt === 0 && !(error instanceof NoRetryError) && pageErrors.length === 0;
}

const SCRIPT_FRAME = /(?<place>scripts\/[^\s():]+:\d+:\d+)/u;

/**
 * The first place of an error's stack inside scripts/ (the flow or helper that threw or waited), such as
 * scripts/flows/hostdns.js:1470:21, or null when no frame is in a script.
 *
 * @param   {Error} error
 * @returns {string|null}
 */
export function firstScriptFrame(error) {
	for (const line of String(error?.stack ?? "").split("\n")) {
		const match = line.includes("node_modules") ? null : SCRIPT_FRAME.exec(line);
		if (match) return match.groups.place;
	}
	return null;
}

/**
 * The rows of each collection that are not in an earlier snapshot ({ path: [ids] }): what an action made through the
 * window, to be removed before the action runs again. A collection with nothing new is left out.
 *
 * @param   {Object<string, number[]>} before
 * @param   {Object<string, number[]>} after
 * @returns {Object<string, number[]>}
 */
export function addedRows(before, after) {
	const added = {};
	for (const [path, ids] of Object.entries(after)) {
		const fresh = ids.filter((id) => !(before[path] ?? []).includes(id));
		if (fresh.length > 0) added[path] = fresh;
	}
	return added;
}

// the characters GitHub reads in a workflow command's message
const escapeCommand = (text) => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

/**
 * The warning annotation of a flow (or action) that passed on its second try.
 *
 * @param   {string} kind     "flow" or "action"
 * @param   {string} name
 * @param   {string} message  the first line of the error of the first try
 * @returns {string}
 */
export function rerunWarning(kind, name, message) {
	const title = escapeCommand(`${kind} passed on its second try`).replaceAll(",", "%2C");
	return `::warning title=${title}::${escapeCommand(`${kind} "${name}" failed once and passed on its second try: ${message}`)}`;
}

/** A file name for a screenshot: letters, digits and dashes of the label */
export const shotName = (label) =>
	label
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/gu, "-")
		.replaceAll(/^-|-$/gu, "");

const MAX_EVENTS = 30;
const CSP_VIOLATION = /Content Security Policy/iu;

/**
 * Wraps browser.newContext so that the contexts a flow opens stay open (their close is deferred) until the flow is
 * over: a failed flow's pages can then be photographed as they were at the failure, before its own finally closes them.
 *
 * @param   {Object} browser  a Playwright browser
 * @param   {number} [cpuThrottle]  a factor above 1 slows the CPU of every page (Chromium only): a local way to make a
 *                                  slow runner's races show
 * @returns {{open: () => Object[], events: () => string[], pageErrors: () => string[], clearEvents: () => void, closeAll: (keep?: Object) => Promise<void>}}
 */
export function trackContexts(browser, cpuThrottle = 1) {
	const tracked = new Set();
	// what the pages reported since the flow began (failed requests, answers of 400 and above, console errors): the
	// last ones are printed with a failure, as a page that never shows a form often lost a request
	let events = [];
	// every page error and CSP violation of every page since the flow began (not capped like events)
	let pageErrors = [];
	const note = (text) => {
		events.push(text);
		if (events.length > MAX_EVENTS) events.shift();
	};
	const watch = (page) => {
		page.on("requestfailed", (request) =>
			note(`request failed: ${request.method()} ${request.url()} ${request.failure()?.errorText}`),
		);
		page.on("response", (response) => {
			if (response.status() >= 400)
				note(`answer ${response.status()}: ${response.request().method()} ${response.url()}`);
		});
		page.on("console", (message) => {
			if (message.type() !== "error") return;
			note(`console error: ${message.text().slice(0, 200)}`);
			if (CSP_VIOLATION.test(message.text())) pageErrors.push(`CSP violation: ${message.text().slice(0, 200)}`);
		});
		page.on("pageerror", (error) => {
			note(`page error: ${error.message.slice(0, 200)}`);
			pageErrors.push(`page error: ${error.message.slice(0, 200)}`);
		});
	};
	const original = browser.newContext.bind(browser);
	browser.newContext = async (...args) => {
		const context = await original(...args);
		context.on("page", watch);
		if (cpuThrottle > 1) {
			context.on("page", async (page) => {
				const session = await context.newCDPSession(page);
				await session.send("Emulation.setCPUThrottlingRate", { rate: cpuThrottle });
			});
		}
		const close = context.close.bind(context);
		let wanted = false;
		context.close = () => {
			wanted = true;
			return Promise.resolve();
		};
		tracked.add({ context, close, wanted: () => wanted });
		return context;
	};
	return {
		open: () => [...tracked].map((entry) => entry.context),
		events: () => [...events],
		pageErrors: () => [...pageErrors],
		clearEvents() {
			events = [];
			pageErrors = [];
		},
		// closes the contexts whose flow asked to close them (the admin session stays)
		async closeAll(keep) {
			const done = [...tracked].filter((entry) => entry.context !== keep && entry.wanted());
			for (const entry of done) {
				tracked.delete(entry);
				// biome-ignore lint/performance/noAwaitInLoops: one context after another
				await entry.close().catch(() => undefined);
			}
		},
	};
}
