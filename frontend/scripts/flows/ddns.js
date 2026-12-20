// Dynamic DNS: the tab (status card, Add record, Check now, Update now, History, Disable, Delete, Keep updated, a
// custom record seen by a manager, a preset record) and Settings, Dynamic DNS. The updater never calls a provider or
// an address service: the flow runs only where the IPv4 services are the env value DDNS_IPV4_SERVICES (the smoke
// container sets https://127.0.0.1/ and https://127.0.0.2/, which the guard refuses). The flows create their data as
// flow-... and remove it.
import {
	cleanUp,
	DDNS_MANAGER_EMAIL,
	rowAction,
	rowGone,
	rowOf,
	rowShows,
	signIn,
	windowClosed,
	windowTitled,
	withToast,
} from "./lib.js";

const NAME = "flow-ddns";
const NAME_GANDI = "flow-ddns-gandi";
const ZONE = "flow-ddns.example";
const ZONE_GANDI = "flow-gandi.example";
const RECORD = `home.${ZONE}`;
const KEEP_HOST = `keep.${ZONE}`;
const KEEP_ALL_BUTTON = /^Keep all updated \(\d+\)$/u;
const KEEP_ALL_TOAST = /records? added/u;
const KEEP_ALL_HOST = `keep-all.${ZONE}`;
const CUSTOM = `custom.${ZONE}`;
const PRESET = `nc.${ZONE}`;
const PRESET_RENAMED = `nc2.${ZONE}`;
const PRESET_PASSWORD = "flow-namecheap-password";
const ALIAS = `alias.${ZONE_GANDI}`;
const FIRST = `first.${ZONE}`;
const UNKNOWN = `unknown.${ZONE}`;
const FAILING = `failing.${ZONE}`;
const TEMP = `temp.${ZONE}`;
const CHANGED = `other-value.${ZONE}`;
const KEPT_FAILED = `kept-failed.${ZONE}`;
const KEPT_CHANGED = `kept-changed.${ZONE}`;
const ALIAS_KEPT = `alias-kept.${ZONE_GANDI}`;

// the message of a service address the server may not call
const BLOCKED_TEXT = /may not (?:reach|call)/u;
// the states a first update may end in, the texts of the delete question
const FIRST_DONE = /Up to date|Updated|Failed|Pending/u;
const CREATED_TEXT = /NPMpro created this A record at Cloudflare on /u;
const NOT_CREATED_TEXT = /already at Cloudflare when NPMpro started updating it/u;
const NO_DELETE_TEXT = /has no delete call/u;
const ALIAS_TEXT = /does not delete alias \(CNAME\) records/u;
const CHANGED_MESSAGE = "The record at the provider holds another value now; NPMpro left it there";
const FAILED_TEXT = "The delete at Cloudflare failed: flow-refused";

const recordWindow = (page) => page.locator("[data-ddns-record-window]");
const status = (page) => page.locator("[data-ddns-status]");
const credentialBody = (name, provider, ini, domain) => ({ name, provider, ini, domains: [domain] });

// the updater may call out only to the refused address of the smoke container
const requireLockedServices = async (api) => {
	const settings = await api("GET", "/settings/runtime/ddns");
	const locked = JSON.stringify(settings.locked ?? []);
	if (!(locked.includes("ipv4_services") || locked.includes("ipv4Services")))
		throw new Error(`DDNS_IPV4_SERVICES must be set for this flow (locked: ${locked})`);
	if (!JSON.stringify(settings.values ?? settings).includes("127.0.0.1"))
		throw new Error("DDNS_IPV4_SERVICES is not the refused address https://127.0.0.1/");
};

// the question of the window: asked only when the user changed something; answers by discarding
const closeAsking = async (page, expectQuestion) => {
	const ask = page.getByRole("alertdialog");
	await recordWindow(page).getByRole("button", { name: "Cancel", exact: true }).click();
	if (expectQuestion) {
		await ask.getByRole("heading", { name: "Unsaved changes" }).waitFor({ timeout: 5000 });
		await ask.getByRole("button", { name: "Discard changes", exact: true }).click();
	}
	await recordWindow(page).waitFor({ state: "detached" });
	if ((await ask.count()) !== 0)
		throw new Error(`an unsaved-changes question stayed open (expected ${expectQuestion})`);
};

// types into a name picker (a button that opens a list with a search box) and leaves it with a key: Enter adds the
// name, Tab commits the typed text the same way, Escape dismisses the list with the text still typed, which Save
// must keep
const typeName = async (page, field, text, key) => {
	const search = page.locator("[cmdk-input]");
	const open = async () => {
		await recordWindow(page).locator(field).click();
		return search.waitFor({ timeout: 2000 }).then(
			() => true,
			() => false,
		);
	};
	// the blur of the field before can add its error line and move this field under the click: click again
	if (!((await open()) || (await open()))) await open();
	await search.fill(text);
	await search.press(key);
	await search.waitFor({ state: "detached" });
	if (key !== "Escape") await recordWindow(page).locator(field).getByText(text, { exact: true }).waitFor();
};

const addRecord = async (page) => {
	await page.getByRole("button", { name: "Add record", exact: true }).filter({ visible: true }).first().click();
	await recordWindow(page).waitFor();
	await windowTitled(page, "Add Dynamic DNS record");
};

const chooseCredential = async (page, name) => {
	await recordWindow(page).locator("#dnsCredential").click();
	await page.getByRole("option", { name: new RegExp(`^${name}`, "u") }).click();
};

// the failure of the first update, once: the toasts of the page are collected from here on (the elements are kept, so a
// toast that has gone is still read)
const watchToasts = (page) =>
	page.evaluate(() => {
		window.flowToasts = [];
		const seen = new WeakSet();
		const note = () => {
			for (const toast of document.querySelectorAll("[data-sonner-toast]")) {
				if (!seen.has(toast)) {
					seen.add(toast);
					window.flowToasts.push(toast);
				}
			}
		};
		new MutationObserver(note).observe(document.body, { childList: true, subtree: true });
		note();
	});

const toastsSeen = (page) =>
	page.evaluate(() =>
		window.flowToasts.map((toast) => ({ type: toast.getAttribute("data-type"), text: toast.textContent })),
	);

// a new record: right after Save the row says Updating (the save answer says so, and the list is held on it until
// the flow lets go), then, within 30 s, a state that is not Updating (the real one: in CI the address service is
// refused, so the record stays Pending, then a Failed one the flow writes into the list), the failure announced
// once; the API says the update is over
const firstUpdate = async (page, api) => {
	const win = recordWindow(page);
	const credential = (await api("GET", "/nginx/dns-credentials")).find((row) => row.name === NAME);
	await api("POST", "/nginx/ddns-records", {
		name: TEMP,
		kind: "address",
		ip_version: "ipv4",
		dns_credential_id: credential.id,
		enabled: false,
	});
	await page.goto("/certificates/dynamic-dns");
	let answer = "updating";
	await page.route("**/api/nginx/ddns-records?*", async (route) => {
		if (answer === "real" || route.request().method() !== "GET") return route.fallback();
		const response = await route.fetch();
		const rows = await response.json();
		const changes =
			answer === "updating"
				? { updating: true }
				: {
						updating: false,
						state: "failed",
						error: "flow-provider-refused",
						last_checked_on: new Date().toISOString(),
					};
		return route.fulfill({
			response,
			json: rows.map((row) => (row.name === FIRST ? { ...row, ...changes } : row)),
		});
	});
	try {
		await addRecord(page);
		await typeName(page, "#ddnsName", FIRST, "Enter");
		await win.locator("#dnsCredential").getByText(NAME, { exact: false }).waitFor();
		await watchToasts(page);
		const saved = page.waitForResponse(
			(response) => response.request().method() === "POST" && response.url().endsWith("/nginx/ddns-records"),
		);
		await withToast(page, `${FIRST} is saved and being updated`, () =>
			win.getByRole("button", { name: "Save", exact: true }).click(),
		);
		if ((await (await saved).json()).updating !== true) throw new Error("the save answer does not say updating");
		await windowClosed(page);
		await rowShows(page, FIRST, "Updating");
		// the update ends: within 30 s the row shows how
		answer = "failed";
		await rowOf(page, FIRST)
			.filter({ hasText: "Failed: flow-provider-refused" })
			.first()
			.waitFor({ timeout: 30_000 });
		// the list is fetched again (deleting another record refreshes it): the failure is not announced a second time
		const refetched = page.waitForResponse(
			(response) => response.request().method() === "GET" && response.url().includes("/nginx/ddns-records?"),
			{ timeout: 10_000 },
		);
		const ask = await openDelete(page, TEMP);
		await ask.getByRole("button", { name: "Delete", exact: true }).click();
		await refetched;
		await rowGone(page, TEMP);
		// the row was found by searching for it: the search goes, so the list shows FIRST again
		const search = page.getByRole("textbox", { name: "Search", exact: true }).filter({ visible: true }).first();
		if ((await search.count()) > 0) await search.fill("");
		await rowOf(page, FIRST).filter({ hasText: "Failed: flow-provider-refused" }).first().waitFor();
		const errors = (await toastsSeen(page)).filter((toast) => toast.type === "error");
		if (errors.length !== 1 || !errors[0].text.includes("flow-provider-refused"))
			throw new Error(`the failure of the first update was announced as ${JSON.stringify(errors)}`);
		// the real state: the update is over and the row is not Updating
		answer = "real";
		await page.reload();
		await rowOf(page, FIRST).filter({ hasText: FIRST_DONE }).first().waitFor({ timeout: 30_000 });
		const stored = (await api("GET", "/nginx/ddns-records")).find((row) => row.name === FIRST);
		if (stored?.updating !== false) throw new Error(`the first update is still running: ${JSON.stringify(stored)}`);
	} finally {
		await page.unroute("**/api/nginx/ddns-records?*");
	}
};

// the list answer with what the flow needs to be true of a record: the mocked part of the delete question
const rewriteList = async (page, changes) => {
	await page.route("**/api/nginx/ddns-records?*", async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		const response = await route.fetch();
		const rows = await response.json();
		return route.fulfill({ response, json: rows.map((row) => ({ ...row, ...(changes[row.name] ?? {}) })) });
	});
};

const openDelete = async (page, name) => {
	await rowAction(page, name, "Delete");
	const ask = page.getByRole("alertdialog");
	await ask.getByText(name, { exact: false }).first().waitFor();
	return ask;
};

const closeDelete = async (ask) => {
	await ask.getByRole("button", { name: "Cancel", exact: true }).click();
	await ask.waitFor({ state: "detached" });
};

// the states of the box "Also delete it at the provider" (the record answers are rewritten, the providers are real)
const deleteStates = async (page) => {
	await rewriteList(page, {
		[RECORD]: { origin: "created", origin_on: "2026-11-30T10:00:00.000Z" },
		[PRESET_RENAMED]: { provider: "duckdns" },
	});
	try {
		await page.goto("/certificates/dynamic-dns");
		const states = [
			[RECORD, true, true, CREATED_TEXT],
			[UNKNOWN, true, false, NOT_CREATED_TEXT],
			[PRESET_RENAMED, false, false, NO_DELETE_TEXT],
			[ALIAS_KEPT, false, false, ALIAS_TEXT],
			[CUSTOM, false, false, NO_DELETE_TEXT],
		];
		for (const [name, offered, ticked, text] of states) {
			// biome-ignore lint/performance/noAwaitInLoops: one window after another
			const ask = await openDelete(page, name);
			const box = ask.getByRole("checkbox", { name: "Also delete it at the provider" });
			await ask.getByText(text).waitFor();
			if ((await box.isDisabled()) === offered)
				throw new Error(`${name}: the box is ${offered ? "disabled" : "offered"}`);
			if ((await box.isChecked()) !== ticked)
				throw new Error(`${name}: the box is ${ticked ? "unticked" : "ticked"}`);
			await closeDelete(ask);
		}
	} finally {
		await page.unroute("**/api/nginx/ddns-records?*");
	}
};

// the answers of a delete at the provider the flow gives instead of the server (the real shapes of
// internal/ddns-record.js: message_i18n with message_values { message, provider })
const DELETE_ANSWERS = {
	failed: {
		code: 400,
		message: "flow-refused",
		message_i18n: "error.ddns-delete-failed",
		message_values: { message: "flow-refused", provider: "Cloudflare" },
	},
	changed: {
		code: 400,
		message: CHANGED_MESSAGE,
		message_i18n: "error.ddns-delete-changed",
		message_values: { message: CHANGED_MESSAGE, provider: "Cloudflare" },
	},
};

// every DELETE goes into requests; one with at_provider gets the answer of kind, any other reaches the server
const failDeletes = async (page, kind, requests) => {
	await page.route("**/api/nginx/ddns-records/*", (route) => {
		const request = route.request();
		if (request.method() !== "DELETE") return route.fallback();
		requests.push(request.url());
		if (!request.url().includes("at_provider=true")) return route.fallback();
		return route.fulfill({
			status: 400,
			contentType: "application/json",
			body: JSON.stringify({ error: DELETE_ANSWERS[kind] }),
		});
	});
};

// clicks a button that sends a DELETE and waits for its answer
const deleteAnswered = async (page, button) => {
	const answered = page.waitForResponse((response) => response.request().method() === "DELETE");
	await button.click();
	await answered;
};

// a provider that fails: the window stays with the error, Try again asks again, Remove only NPMpro's row deletes
// the row without the provider
const failedDelete = async (page) => {
	const requests = [];
	await failDeletes(page, "failed", requests);
	try {
		await page.goto("/certificates/dynamic-dns");
		const ask = await openDelete(page, FAILING);
		await ask.getByRole("checkbox", { name: "Also delete it at the provider" }).click();
		for (const [attempt, count] of [
			["Delete", 1],
			["Try again", 2],
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: the same window, one answer after another
			await deleteAnswered(page, ask.getByRole("button", { name: attempt, exact: true }));
			if (requests.length !== count) throw new Error(`${attempt} sent ${JSON.stringify(requests)}`);
			await ask.getByText(FAILED_TEXT).waitFor();
		}
		if (requests.length !== 2 || requests.some((url) => !url.includes("at_provider=true")))
			throw new Error(`the failed deletes asked ${JSON.stringify(requests)}`);
		await Promise.all(
			["Try again", "Remove only NPMpro's row", "Cancel"].map((name) =>
				ask.getByRole("button", { name, exact: true }).waitFor(),
			),
		);
		await deleteAnswered(page, ask.getByRole("button", { name: "Remove only NPMpro's row", exact: true }));
		await ask.waitFor({ state: "detached" });
		await rowGone(page, FAILING);
		if (requests.length !== 3 || requests[2].includes("at_provider"))
			throw new Error(`Remove only NPMpro's row asked ${requests[2]}`);
	} finally {
		await page.unroute("**/api/nginx/ddns-records/*");
	}
};

// another value at the provider: the window offers only Remove only NPMpro's row and Cancel, never Try again
const changedDelete = async (page) => {
	const requests = [];
	await failDeletes(page, "changed", requests);
	try {
		await page.goto("/certificates/dynamic-dns");
		const ask = await openDelete(page, CHANGED);
		await ask.getByRole("checkbox", { name: "Also delete it at the provider" }).click();
		await deleteAnswered(page, ask.getByRole("button", { name: "Delete", exact: true }));
		await ask.getByText("holds another value now").first().waitFor();
		await Promise.all(
			["Remove only NPMpro's row", "Cancel"].map((name) =>
				ask.getByRole("button", { name, exact: true }).waitFor(),
			),
		);
		if ((await ask.getByRole("button", { name: "Try again", exact: true }).count()) !== 0)
			throw new Error("the changed answer offers Try again");
		await deleteAnswered(page, ask.getByRole("button", { name: "Remove only NPMpro's row", exact: true }));
		await ask.waitFor({ state: "detached" });
		await rowGone(page, CHANGED);
		if (requests.length !== 2 || requests[1].includes("at_provider"))
			throw new Error(`the changed delete asked ${JSON.stringify(requests)}`);
	} finally {
		await page.unroute("**/api/nginx/ddns-records/*");
	}
};

// the items of a row's menu, read and closed again
const menuItems = async (page, name) => {
	await page
		.getByRole("button", { name: `Actions for ${name}`, exact: true })
		.filter({ visible: true })
		.click();
	await page.getByRole("menuitem").first().waitFor();
	const items = await page.getByRole("menuitem").allTextContents();
	await page.keyboard.press("Escape");
	await page.getByRole("menu").waitFor({ state: "detached" });
	return items;
};

// rows a failed delete kept (the list answer says so): Failed with the delete's error and a note, not only Disabled;
// the menu has the ways out instead of Delete, Delete at the provider again only when the provider failed
const keptRows = async (page) => {
	const kept = (deleteFailed, key, values) => ({
		enabled: false,
		state: "failed",
		delete_failed: deleteFailed,
		error: "flow-refused",
		error_i18n: key,
		error_values: values,
	});
	await rewriteList(page, {
		[KEPT_FAILED]: kept("failed", "error.ddns-delete-failed", { message: "flow-refused" }),
		[KEPT_CHANGED]: kept("changed", "error.ddns-delete-changed", null),
	});
	const requests = [];
	await failDeletes(page, "failed", requests);
	try {
		await page.goto("/certificates/dynamic-dns");
		await rowShows(page, KEPT_FAILED, "Failed: The delete at the provider failed: flow-refused");
		await rowShows(page, KEPT_FAILED, "delete it there again, or remove only NPMpro's row");
		await rowShows(page, KEPT_CHANGED, `Failed: ${CHANGED_MESSAGE}`);
		await rowShows(page, KEPT_CHANGED, "holds another value and stays there");
		for (const [name, expected] of [
			[KEPT_FAILED, ["Delete at the provider again", "Remove only NPMpro's row"]],
			[KEPT_CHANGED, ["Remove only NPMpro's row"]],
		]) {
			// biome-ignore lint/performance/noAwaitInLoops: one menu after another
			const items = await menuItems(page, name);
			const ways = items.filter((item) => item.includes("provider again") || item.includes("Remove only"));
			if (JSON.stringify(ways) !== JSON.stringify(expected) || items.includes("Delete"))
				throw new Error(`the menu of ${name} is ${JSON.stringify(items)}`);
		}
		// Delete at the provider again: the provider fails, a toast says so and the row stays
		await rowAction(page, KEPT_FAILED, "Delete at the provider again");
		const ask = page.getByRole("alertdialog");
		await ask.getByText(KEPT_FAILED).first().waitFor();
		await withToast(page, FAILED_TEXT, () =>
			deleteAnswered(page, ask.getByRole("button", { name: "Delete at the provider again", exact: true })),
		);
		await ask.waitFor({ state: "detached" });
		if (requests.length !== 1 || !requests[0].includes("at_provider=true"))
			throw new Error(`Delete at the provider again asked ${JSON.stringify(requests)}`);
		await rowShows(page, KEPT_FAILED, "Failed");
		// Remove only NPMpro's row: the row goes without the provider
		for (const name of [KEPT_FAILED, KEPT_CHANGED]) {
			// biome-ignore lint/performance/noAwaitInLoops: one row after another
			await rowAction(page, name, "Remove only NPMpro's row");
			await ask.getByText(name).first().waitFor();
			await deleteAnswered(page, ask.getByRole("button", { name: "Remove only NPMpro's row", exact: true }));
			await ask.waitFor({ state: "detached" });
			await rowGone(page, name);
		}
		if (requests.length !== 3 || requests.slice(1).some((url) => url.includes("at_provider")))
			throw new Error(`Remove only NPMpro's row asked ${JSON.stringify(requests)}`);
	} finally {
		await page.unroute("**/api/nginx/ddns-records/*");
		await page.unroute("**/api/nginx/ddns-records?*");
	}
};

// a custom HTTP record has no delete call: its box is disabled (deleteStates) and the delete goes without at_provider
const customDelete = async (page) => {
	await page.goto("/certificates/dynamic-dns");
	const ask = await openDelete(page, CUSTOM);
	const sent = page.waitForRequest(
		(request) => request.method() === "DELETE" && request.url().includes("/ddns-records/"),
	);
	await ask.getByRole("button", { name: "Delete", exact: true }).click();
	if ((await sent).url().includes("at_provider")) throw new Error("a custom record delete asked the provider");
	await rowGone(page, CUSTOM);
};

// an unticked box: the delete is sent without at_provider and the row is gone
const plainDelete = async (page) => {
	await page.goto("/certificates/dynamic-dns");
	const ask = await openDelete(page, UNKNOWN);
	const sent = page.waitForRequest(
		(request) => request.method() === "DELETE" && request.url().includes("/ddns-records/"),
	);
	await ask.getByRole("button", { name: "Delete", exact: true }).click();
	if ((await sent).url().includes("at_provider")) throw new Error("an unticked delete asked the provider");
	await rowGone(page, UNKNOWN);
};

async function dynamicDns({ admin, browser, base }) {
	const { page, api, errors } = admin;
	let managerId;
	try {
		await requireLockedServices(api);
		await api(
			"POST",
			"/nginx/dns-credentials",
			credentialBody(NAME, "cloudflare", "dns_cloudflare_api_token=flow-token", ZONE),
		);
		await api(
			"POST",
			"/nginx/dns-credentials",
			credentialBody(NAME_GANDI, "gandi", "dns_gandi_token=flow-token", ZONE_GANDI),
		);

		// 1. no records: the status card says so
		await page.goto("/certificates/dynamic-dns");
		await status(page).waitFor();
		if ((await status(page).getAttribute("data-ddns-status")) !== "none") throw new Error("the status is not none");
		await status(page).getByText("No records", { exact: true }).waitFor();

		// 2. the window: untouched it closes without a question; the IP version shows the suffix field
		await addRecord(page);
		await closeAsking(page, false);
		await addRecord(page);
		const win = recordWindow(page);
		await typeName(page, "#ddnsName", RECORD, "Enter");
		await win.locator("#dnsCredential").getByText(NAME, { exact: false }).waitFor();
		await win.locator("#ddnsZone").waitFor();
		if ((await win.locator("#ddnsZone").inputValue()) !== ZONE)
			throw new Error("the zone is not the credential's domain");
		await win.getByRole("radio", { name: "IPv6", exact: true }).click();
		await win.locator("#ddnsIpv6Suffix").waitFor();
		await win.getByRole("radio", { name: "IPv4", exact: true }).click();
		await win.locator("#ddnsIpv6Suffix").waitFor({ state: "detached" });
		await withToast(page, `${RECORD} is saved and being updated`, () =>
			win.getByRole("button", { name: "Save", exact: true }).click(),
		);
		await windowClosed(page);
		await rowShows(page, RECORD, "Pending");

		// 3. Check now: in CI the guard refuses the address service and the record stays Pending
		await status(page).getByRole("button", { name: "Check now", exact: true }).click();
		await page.locator('[data-ddns-status="failed"]').waitFor({ timeout: 30_000 });
		await rowShows(page, RECORD, "Pending");

		// 4. Update now: the toast names the failure; History opens and closes
		await withToast(page, "public address could not be found", () => rowAction(page, RECORD, "Update now"));
		await rowAction(page, RECORD, "History");
		await page.locator("[data-ddns-history-window]").waitFor();
		await page
			.getByRole("dialog")
			.getByRole("heading", { name: `History of ${RECORD}`, exact: true })
			.waitFor();
		await page.keyboard.press("Escape");
		await windowClosed(page);

		// 5. an alias on a provider without wildcards: Tab commits a typed target, a name left with Escape is kept on
		// Save, a wildcard is refused. The alias is saved disabled: an enabled alias needs no address, so a background
		// check could read it at the provider
		await addRecord(page);
		await chooseCredential(page, NAME_GANDI);
		await win.getByRole("radio", { name: "Alias (CNAME)", exact: true }).click();
		await typeName(page, "#ddnsTarget", RECORD, "Tab");
		await typeName(page, "#ddnsName", `*.${ALIAS}`, "Escape");
		await win.getByRole("button", { name: "Save", exact: true }).click();
		await win.getByText("does not allow wildcard records").first().waitFor();
		if (!(await win.isVisible())) throw new Error("the window closed on a refused wildcard");
		await typeName(page, "#ddnsName", ALIAS, "Enter");
		await win.locator("#ddnsEnabled").click();
		if (await win.locator("#ddnsEnabled").isChecked()) throw new Error("the Enabled switch did not turn off");
		await withToast(page, "saved", () => win.getByRole("button", { name: "Save", exact: true }).click());
		await windowClosed(page);
		await rowShows(page, ALIAS, "Disabled");
		const stored = (await api("GET", "/nginx/ddns-records")).find((row) => row.name === ALIAS);
		if (stored?.kind !== "alias" || stored.target !== RECORD || stored.enabled !== false)
			throw new Error(`the alias is stored as ${JSON.stringify(stored)}`);

		// 6. the unsaved-changes question: none for a window opened and closed, one for typed text
		await rowAction(page, ALIAS, "Edit");
		await recordWindow(page).waitFor();
		await windowTitled(page, "Edit Dynamic DNS record");
		await closeAsking(page, false);
		await rowAction(page, ALIAS, "Edit");
		await recordWindow(page).waitFor();
		await typeName(page, "#ddnsTarget", `typed.${ZONE}`, "Escape");
		await closeAsking(page, true);
		if ((await api("GET", "/nginx/ddns-records")).find((row) => row.name === ALIAS).target !== RECORD)
			throw new Error("the discarded target was stored");

		// 7. Disable the address record, then Delete the alias (the question names the record)
		await rowAction(page, RECORD, "Disable");
		await rowShows(page, RECORD, "Disabled");
		await rowAction(page, ALIAS, "Delete");
		const ask = page.getByRole("alertdialog");
		await ask.getByText(ALIAS, { exact: false }).first().waitFor();
		await ask.getByRole("button", { name: "Delete", exact: true }).click();
		await rowGone(page, ALIAS);

		// 8. Keep updated on the tab: a proxy host with a name under a credential's zone opens the record window with
		// the name and the credential filled in
		await api("POST", "/nginx/proxy-hosts", {
			domain_names: [KEEP_HOST],
			forward_scheme: "http",
			forward_host: "127.0.0.1",
			forward_port: 8080,
		});
		await page.goto("/certificates/dynamic-dns");
		await page.locator("[data-ddns-suggestions]").waitFor();
		await page.locator("[data-ddns-suggestions]").getByRole("button", { name: "Review", exact: true }).click();
		await page.getByRole("button", { name: `Keep updated ${KEEP_HOST}`, exact: true }).click();
		await recordWindow(page).waitFor();
		await windowTitled(page, "Add Dynamic DNS record");
		await win.locator("#ddnsName").getByText(KEEP_HOST, { exact: true }).waitFor();
		await win.locator("#dnsCredential").getByText(NAME, { exact: false }).waitFor();
		await closeAsking(page, false);

		// 8b. Keep all updated: two suggestions (the host of step 8 and a second one), the window names the credential
		// and its count, IPv4 is chosen, one request adds both records and the banner goes
		await api("POST", "/nginx/proxy-hosts", {
			domain_names: [KEEP_ALL_HOST],
			forward_scheme: "http",
			forward_host: "127.0.0.1",
			forward_port: 8080,
		});
		await page.goto("/certificates/dynamic-dns");
		await page.locator("[data-ddns-suggestions]").waitFor();
		await page.locator("[data-ddns-suggestions]").getByRole("button", { name: "Review", exact: true }).click();
		await page.getByRole("button", { name: KEEP_ALL_BUTTON }).click();
		const keepAll = page.locator("[data-ddns-keep-all]");
		await keepAll.waitFor();
		await keepAll.getByText(new RegExp(`^${NAME}: [2-9]\\d*$`, "u")).waitFor();
		await keepAll.getByRole("radio", { name: "IPv4", exact: true }).waitFor();
		const applied = page.waitForRequest(
			(request) => request.url().includes("/api/nginx/ddns/suggestions/apply") && request.method() === "POST",
		);
		await withToast(page, KEEP_ALL_TOAST, () =>
			keepAll.getByRole("button", { name: "Keep all updated", exact: true }).click(),
		);
		const applyBody = (await applied).postDataJSON();
		if (
			applyBody.ip_version !== "ipv4" ||
			!applyBody.names.includes(KEEP_HOST) ||
			!applyBody.names.includes(KEEP_ALL_HOST)
		)
			throw new Error(`Keep all updated sent ${JSON.stringify(applyBody)}`);
		await keepAll.waitFor({ state: "detached" });
		await page.locator("[data-ddns-suggestions]").waitFor({ state: "detached" });
		await rowShows(page, KEEP_HOST, KEEP_HOST);
		await rowShows(page, KEEP_ALL_HOST, KEEP_ALL_HOST);
		// the records of this step go, so later steps start from the same list
		const made = (await api("GET", "/nginx/ddns-records")).filter((row) =>
			[KEEP_HOST, KEEP_ALL_HOST].includes(row.name),
		);
		if (made.length !== 2) throw new Error(`Keep all updated made ${made.length} records`);
		for (const row of made) {
			// biome-ignore lint/performance/noAwaitInLoops: one delete after another
			await api("DELETE", `/nginx/ddns-records/${row.id}`);
		}

		// 9. a custom HTTP record (administrators only, made through the API): a user who manages certificates but
		// is no administrator has no Custom HTTP in the provider list, sees the row with the view action only and a
		// window with no URL
		await api("POST", "/nginx/ddns-records", {
			name: CUSTOM,
			provider: "custom",
			kind: "address",
			ip_version: "ipv4",
			url: "https://flow-custom.example.com/update?name={name}&ip={ip}",
			method: "GET",
			enabled: false,
		});
		const managerPassword = `Flow-${Date.now().toString(16)}-ddns-1`;
		const manager = await api("POST", "/users", {
			name: "Flow DDNS Manager",
			email: DDNS_MANAGER_EMAIL,
			roles: [],
			is_disabled: false,
			auth: { type: "password", secret: managerPassword },
		});
		managerId = manager.id;
		await api("PUT", `/users/${managerId}/permissions`, {
			visibility: "all",
			proxy_hosts: "hidden",
			redirection_hosts: "hidden",
			dead_hosts: "hidden",
			streams: "hidden",
			access_lists: "hidden",
			certificates: "manage",
		});
		const other = await signIn(browser, base, DDNS_MANAGER_EMAIL, managerPassword);
		try {
			await other.page.goto("/certificates/dynamic-dns");
			await rowShows(other.page, CUSTOM, "Disabled");
			await addRecord(other.page);
			await recordWindow(other.page).locator("#ddnsProvider").click();
			await other.page.getByRole("option").first().waitFor();
			const options = await other.page.getByRole("option").allTextContents();
			await other.page.keyboard.press("Escape");
			await other.page.getByRole("option").first().waitFor({ state: "detached" });
			if (options.length === 0 || options.includes("Custom HTTP"))
				throw new Error(`the provider list of a manager is ${JSON.stringify(options)}`);
			await closeAsking(other.page, false);
			if ((await other.page.getByRole("button", { name: `Edit ${CUSTOM}`, exact: true }).count()) !== 0)
				throw new Error("a manager has an Edit button on a custom record");
			// the menu of a record the user may not change has no Delete
			await other.page
				.getByRole("button", { name: `Actions for ${CUSTOM}`, exact: true })
				.filter({ visible: true })
				.click();
			await other.page.getByRole("menuitem", { name: "History", exact: true }).waitFor();
			if ((await other.page.getByRole("menuitem", { name: "Delete", exact: true }).count()) !== 0)
				throw new Error("a manager has Delete on a custom record");
			await other.page.keyboard.press("Escape");
			await other.page.getByRole("menu").waitFor({ state: "detached" });
			await rowAction(other.page, CUSTOM, "View");
			await recordWindow(other.page).waitFor();
			await windowTitled(other.page, "View Dynamic DNS record");
			await recordWindow(other.page).getByText("custom HTTP record", { exact: false }).waitFor();
			if ((await recordWindow(other.page).locator("#ddnsUrl").count()) !== 0)
				throw new Error("the custom record window shows its URL");
			if ((await recordWindow(other.page).getByRole("button", { name: "Save", exact: true }).count()) !== 0)
				throw new Error("the custom record window can save");
			await other.page.keyboard.press("Escape");
			await windowClosed(other.page);
			if (other.errors.length > 0) throw new Error(`page error for the manager: ${other.errors[0]}`);
		} finally {
			await other.context.close();
		}

		// 10. a preset in the window: Namecheap's domain and password, saved disabled (no provider is called). Opened
		// again it says the password is saved; an edit that leaves the password empty sends none and keeps it
		await addRecord(page);
		await win.locator("#ddnsProvider").click();
		await page.getByRole("option", { name: "Namecheap", exact: true }).click();
		await typeName(page, "#ddnsName", PRESET, "Enter");
		await win.locator("#ddnsDomain").fill(ZONE);
		await win.locator("#ddnsPassword").fill(PRESET_PASSWORD);
		await win.locator("#ddnsEnabled").click();
		if (await win.locator("#ddnsEnabled").isChecked()) throw new Error("the Enabled switch did not turn off");
		await withToast(page, "saved", () => win.getByRole("button", { name: "Save", exact: true }).click());
		await windowClosed(page);
		await rowShows(page, PRESET, "Disabled");
		const preset = (await api("GET", "/nginx/ddns-records")).find((row) => row.name === PRESET);
		if (preset?.provider !== "namecheap" || preset.secret_set !== true || preset.domain !== ZONE)
			throw new Error(`the preset is stored as ${JSON.stringify(preset)}`);
		await rowAction(page, PRESET, "Edit");
		await recordWindow(page).waitFor();
		await windowTitled(page, "Edit Dynamic DNS record");
		await win.getByText("Saved. Leave empty to keep it.", { exact: true }).waitFor();
		if ((await win.locator("#ddnsPassword").inputValue()) !== "")
			throw new Error("the saved password is filled in the window");
		await typeName(page, "#ddnsName", PRESET_RENAMED, "Enter");
		const sent = page.waitForRequest(
			(request) => request.method() === "PUT" && request.url().endsWith(`/nginx/ddns-records/${preset.id}`),
		);
		await withToast(page, "saved", () => win.getByRole("button", { name: "Save", exact: true }).click());
		const body = (await sent).postDataJSON();
		if (Object.hasOwn(body, "password") || Object.hasOwn(body, "username"))
			throw new Error(`the edit sent account details: ${Object.keys(body).join(", ")}`);
		await windowClosed(page);
		const edited = (await api("GET", "/nginx/ddns-records")).find((row) => row.id === preset.id);
		if (edited?.name !== PRESET_RENAMED || edited.secret_set !== true)
			throw new Error(`the edited preset is stored as ${JSON.stringify(edited)}`);

		// 11. the first update of a new record, then the delete question
		await firstUpdate(page, api);
		const credentials = await api("GET", "/nginx/dns-credentials");
		const idOf = (name) => credentials.find((row) => row.name === name).id;
		for (const name of [UNKNOWN, FAILING, CHANGED, KEPT_FAILED, KEPT_CHANGED]) {
			// biome-ignore lint/performance/noAwaitInLoops: one request after another
			await api("POST", "/nginx/ddns-records", {
				name,
				kind: "address",
				ip_version: "ipv4",
				dns_credential_id: idOf(NAME),
				enabled: false,
			});
		}
		await api("POST", "/nginx/ddns-records", {
			name: ALIAS_KEPT,
			kind: "alias",
			target: RECORD,
			dns_credential_id: idOf(NAME_GANDI),
			enabled: false,
		});
		await deleteStates(page);
		await failedDelete(page);
		await changedDelete(page);
		await keptRows(page);
		await customDelete(page);
		await plainDelete(page);

		if (errors.length > 0) throw new Error(`page error: ${errors[0]}`);
	} finally {
		if (managerId !== undefined) await api("DELETE", `/users/${managerId}`).catch(() => undefined);
		await cleanUp(api);
	}
}

async function dynamicDnsSettings({ admin }) {
	const { page, api, errors } = admin;
	const before = await api("GET", "/settings/runtime/ddns");
	try {
		await page.goto("/settings/dynamic-dns");
		await page.locator("#runtime-ipv6Services").waitFor();
		// DDNS_IPV4_SERVICES locks the IPv4 line (CI): its Lock note shows
		const locked = JSON.stringify(before.locked ?? []).includes("ipv4");
		const note = page.getByText("Set by environment", { exact: true });
		if (locked) await note.first().waitFor();
		else console.log("dynamic dns settings: the IPv4 services are not locked here");

		// a service address the server may not call is refused and the message shows under the field
		const input = page.locator("#runtime-ipv6Services");
		await input.fill("https://[::1]/");
		await input.press("Enter");
		await page.locator("form").getByRole("button", { name: "Save", exact: true }).click();
		await page.locator("form").getByText(BLOCKED_TEXT).first().waitFor();
		if (JSON.stringify((await api("GET", "/settings/runtime/ddns")).values) !== JSON.stringify(before.values))
			throw new Error("a refused save changed the settings");
		if (errors.length > 0) throw new Error(`page error: ${errors[0]}`);
	} finally {
		await cleanUp(api);
	}
}

export const ddnsFlows = [
	{ name: "dynamic dns", run: dynamicDns },
	{ name: "dynamic dns settings", run: dynamicDnsSettings },
];
