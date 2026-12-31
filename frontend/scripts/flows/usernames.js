// The username of a user: an administrator sets it in the user's Account window (a value that breaks the rule stays
// unsaved, capitals are shown in lower case), the Users list shows it, the user signs in with it in any letter case,
// changes and removes it in the own Account window, and signs in with the email address again (the removed name is
// refused). Creates and removes the user USERNAME_EMAIL. A second flow checks that the setup page (shown with a canned
// health answer) and the Account window of a limited user suggest a username without asking for the user list.
import { randomBytes } from "node:crypto";
import {
	cleanUp,
	rowAction,
	rowOf,
	rowShows,
	signIn,
	USERNAME_EMAIL,
	VIEWER_EMAIL,
	windowClosed,
	withToast,
} from "./lib.js";

const INVALID = "This username is not valid. Use 2 to 32 letters";
const REFUSED = "Invalid email address, username or password";

const profile = (page) => {
	const dialog = page.getByRole("dialog");
	return {
		field: dialog.locator('input[name="npmproUsername"]'),
		error: dialog.locator("#npmproUsername-error"),
		save: dialog.getByRole("button", { name: "Save", exact: true }).filter({ visible: true }),
	};
};

// Sign in waits for something that can be an email address or a username
async function signInWaits(page) {
	const submit = page.locator("form button[type=submit]");
	await page.locator("#login-password").fill("some-password");
	for (const [name, enabled] of [
		["flow user", false],
		["flow@", false],
		["Flow.User", true],
		[USERNAME_EMAIL, true],
	]) {
		// biome-ignore lint/performance/noAwaitInLoops: one value after the other in the same field
		await page.locator("#login-email").fill(name);
		if ((await submit.isEnabled()) !== enabled)
			throw new Error(`Sign in is ${enabled ? "disabled" : "enabled"} for ${JSON.stringify(name)}`);
	}
}

// Saves the Account window with the value typed; the field then shows the username as it is stored
async function saveUsername(page, typed, stored) {
	const { field, save } = profile(page);
	await field.fill(typed);
	await withToast(page, "User has been saved", () => save.click());
	await page.waitForFunction(
		(value) => document.querySelector('[role=dialog] input[name="npmproUsername"]')?.value === value,
		stored,
	);
}

// a window that asked about unsaved changes would stay open
async function closeSaved(page) {
	await page.keyboard.press("Escape");
	await windowClosed(page);
}

async function openOwnAccount(page, username) {
	await page
		.locator("header")
		.getByRole("button", { name: "Open user menu" })
		.locator("visible=true")
		.first()
		.click();
	await page.getByRole("menuitem", { name: "Account", exact: true }).click();
	const { field } = profile(page);
	await field.waitFor();
	const shown = await field.inputValue();
	if (shown !== username) throw new Error(`the Account window shows the username ${JSON.stringify(shown)}`);
}

// the username lines of the user's row (the row holds its name cell twice, for the narrow and the wide layout)
const usernameLines = (page) => rowOf(page, "Flow Username").getByTestId("user-username");
const listedAs = (page, username) =>
	usernameLines(page).filter({ hasText: username }).filter({ visible: true }).waitFor();

// the username of the user's row in a freshly loaded Users list (null: the row has none)
async function listShows(page, username) {
	await page.goto("/settings/users");
	await rowShows(page, "Flow Username", USERNAME_EMAIL);
	if (username) await listedAs(page, username);
	else if ((await usernameLines(page).count()) > 0) throw new Error("the Users list still shows a removed username");
}

async function usernameSignIn({ admin, base, browser }) {
	const { page, api } = admin;
	const password = `Flow-${randomBytes(12).toString("hex")}-1`;
	const sessions = [];
	await cleanUp(api);
	try {
		const user = await api("POST", "/users", {
			name: "Flow Username",
			email: USERNAME_EMAIL,
			auth: { type: "password", secret: password },
		});
		await listShows(page, null);
		await rowAction(page, "Flow Username", "Edit");
		const edit = profile(page);
		// the part of the email address before the @, offered while the field is empty
		await page.getByTestId("username-suggestion").click();
		if ((await edit.field.inputValue()) !== USERNAME_EMAIL.split("@")[0]) throw new Error("no username suggested");
		await edit.field.fill("flow user");
		await edit.save.click();
		await edit.error.filter({ hasText: INVALID }).waitFor();
		await saveUsername(page, "Flow.User", "flow.user");
		// the stored name typed again with capitals: nothing changes on the server, the field still goes back
		await saveUsername(page, "FLOW.User", "flow.user");
		await closeSaved(page);
		await listedAs(page, "flow.user");

		const named = await signIn(browser, base, "FLOW.user", password);
		sessions.push(named);
		if ((await named.api("GET", "/users/me")).id !== user.id)
			throw new Error("the username signed in another user");
		await openOwnAccount(named.page, "flow.user");
		await saveUsername(named.page, "Flow.Second", "flow.second");
		await closeSaved(named.page);
		await listShows(page, "flow.second");

		await openOwnAccount(named.page, "flow.second");
		await saveUsername(named.page, "", "");
		if ((await named.api("GET", "/users/me")).npmpro_username !== null)
			throw new Error("an emptied field did not remove the username");
		await closeSaved(named.page);
		await listShows(page, null);
		if (named.errors.length > 0) throw new Error(`page error of the user: ${named.errors[0]}`);

		await named.context.clearCookies();
		await named.page.goto("/");
		await named.page.locator("#login-email").waitFor();
		await signInWaits(named.page);
		// with the right password, so only the removed name can be the reason; one refused try, since the sign-in limit
		// counts 5 of them per address in 5 minutes
		await named.page.locator("#login-email").fill("flow.second");
		await named.page.locator("#login-password").fill(password);
		await named.page.locator("form button[type=submit]").click();
		await named.page.getByText(REFUSED, { exact: true }).waitFor();
		sessions.push(await signIn(browser, base, USERNAME_EMAIL, password));
	} finally {
		for (const { context } of sessions) {
			// biome-ignore lint/performance/noAwaitInLoops: one context after the other
			await context.close();
		}
		await cleanUp(api);
	}
}

// collects the requests for the user list; /api/users/me and the other /users/... requests are not the list
function listRequests(page) {
	const asked = [];
	page.on("request", (request) => {
		if (new URL(request.url()).pathname === "/api/users") asked.push(request.url());
	});
	return asked;
}

const suggestionOf = (page, name) => page.getByTestId("username-suggestion").filter({ hasText: name });

async function suggestionWithoutList({ base, browser, viewerPassword }) {
	// no session, and the instance says it has no user yet
	const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: "en-US", baseURL: base });
	try {
		const page = await context.newPage();
		await page.route(
			(url) => url.pathname === "/api/",
			async (route) => {
				const response = await route.fetch();
				await route.fulfill({ response, json: { ...(await response.json()), setup: false } });
			},
		);
		const asked = listRequests(page);
		await page.goto("/");
		await page.locator("#email").fill("flow-setup@example.com");
		await suggestionOf(page, "flow-setup").waitFor();
		if (asked.length > 0) throw new Error("the setup page asked for the user list");
		await page.unrouteAll({ behavior: "wait" });
	} finally {
		await context.close();
	}
	const viewer = await signIn(browser, base, VIEWER_EMAIL, viewerPassword);
	try {
		const asked = listRequests(viewer.page);
		await openOwnAccount(viewer.page, "");
		await suggestionOf(viewer.page, VIEWER_EMAIL.split("@")[0]).waitFor();
		if (asked.length > 0) throw new Error("a limited user's Account window asked for the user list");
		if (viewer.errors.length > 0) throw new Error(`page error for the viewer: ${viewer.errors[0]}`);
	} finally {
		await viewer.context.close();
	}
}

export const usernameFlows = [
	{ name: "username sign-in", run: usernameSignIn },
	{ name: "username suggestion without the user list", run: suggestionWithoutList },
];
