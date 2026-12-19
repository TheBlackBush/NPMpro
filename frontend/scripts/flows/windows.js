// The Pages tab and the denied page of the access list, the proxy host window with a custom location, an access list,
// a certificate and the ACME override note (and the lists that must follow), a save that nginx refuses and its
// re-save, and the unsaved-changes question of all four host windows.
import { TYPES, unsavedChanges, viewOnly } from "./hosts.js";
import {
	addDomain,
	cleanUp,
	openFromMenu,
	openTab,
	revealRow,
	rowAction,
	rowOf,
	rowShows,
	saveWindow,
	uploadCertificate,
	windowClosed,
	windowTitled,
	withToast,
} from "./lib.js";

const CUSTOM_OPTION = /^Custom/u;
const FLOW_LIST_OPTION = /flow-acl/u;
const FLOW_CERTIFICATE_OPTION = /flow-cert/u;
const NEW_CERTIFICATE_OPTION = /Request a new Certificate/u;
const ACME_NOTE = "takes /.well-known/acme-challenge/ over";

async function proxyLocationAccess(env) {
	const { page, api } = env.admin;
	try {
		const list = await api("POST", "/nginx/access-lists", {
			name: "flow-acl",
			satisfy_any: true,
			items: [{ username: "flow", password: "flow-password-1" }],
			clients: [{ address: "10.0.0.0/8", directive: "allow" }],
		});
		await uploadCertificate(api, "flow-cert");
		// the lists a host save must change are opened first, so their cached rows are the old ones
		await page.goto("/certificates");
		await rowShows(page, "flow-cert", "Not Used");
		await openFromMenu(page, "/access");
		await rowShows(page, "flow-acl", "0 Proxy Hosts");
		await openFromMenu(page, "/nginx/proxy");

		await page.getByRole("button", { name: "Add Proxy Host", exact: true }).first().click();
		await windowTitled(page, "Add Proxy Host");
		const dialog = page.getByRole("dialog");
		await addDomain(dialog, "flow-location.example.com");
		await dialog.locator("input[name=forwardHost]").fill("127.0.0.1");
		await dialog.locator("input[name=forwardPort]").fill("8080");
		// the host's access: Custom, then the flow's list in the row Add creates (Add preselects the first unused list)
		await dialog.getByRole("combobox", { name: "Access List" }).first().click();
		await page.getByRole("option", { name: CUSTOM_OPTION }).click();
		await dialog.getByRole("button", { name: "Add", exact: true }).click();
		await dialog.getByRole("combobox", { name: "Access List" }).nth(1).click();
		await page.getByRole("option", { name: FLOW_LIST_OPTION }).click();
		await openTab(dialog, "locations");
		await dialog.getByRole("button", { name: "Add Location", exact: true }).click();
		await dialog.locator('input[name="locations.0.path"]').fill("/flow");
		await dialog.locator('input[name="locations.0.forwardHost"]').fill("127.0.0.1");
		await dialog.locator('input[name="locations.0.forwardPort"]').fill("8081");
		// a new location follows the host's Auth Request (the host's select is on the other tab, so it is not visible)
		const locationAuth = dialog
			.getByRole("combobox", { name: "Auth Request", exact: true })
			.filter({ visible: true });
		if (!(await locationAuth.first().textContent()).includes("Same as host")) {
			throw new Error("a new location does not show Same as host");
		}
		await openTab(dialog, "tls");
		await dialog.locator("#certificateId").click();
		await page.getByRole("option", { name: FLOW_CERTIFICATE_OPTION }).click();
		await saveWindow(page, "Proxy Host");
		await rowShows(page, "flow-location.example.com", "flow-acl");
		await rowShows(page, "flow-location.example.com", "Online");

		const host = (await api("GET", "/nginx/proxy-hosts")).find((row) =>
			row.domain_names.includes("flow-location.example.com"),
		);
		if (host.locations?.[0]?.path !== "/flow") throw new Error("the location was not stored");
		if (!host.access_lists?.some((row) => row.id === list.id)) throw new Error("the access list was not stored");
		if (!host.certificate_id) throw new Error("the certificate was not stored");
		if (host.locations?.[0]?.npmpro_auth_request !== "global") {
			throw new Error("the location did not store Same as host");
		}

		// a host with a certificate: the TLS tab controls are open to the rules, so only the View window locks them
		await viewOnly(
			{
				...TYPES.find((type) => type.name === "proxy hosts"),
				label: "flow-location.example.com",
				noAdvanced: true,
			},
			env,
		);

		// the other lists follow the save without a reload
		await openFromMenu(page, "/access");
		await rowShows(page, "flow-acl", "1 Proxy Host");
		await openFromMenu(page, "/certificates");
		await rowShows(page, "flow-cert", "In Use");
		await openFromMenu(page, "/nginx/proxy");

		await rowAction(page, "flow-location.example.com", "Edit");
		await windowTitled(page, "Edit Proxy Host");
		await openTab(dialog, "locations");
		if ((await dialog.locator('input[name="locations.0.path"]').inputValue()) !== "/flow") {
			throw new Error("the Edit window does not show the location");
		}
		// a location set to none on a host with forward authentication shows the notice; Same as host does not
		const notice = dialog.getByText("this location is set to none");
		if (await notice.count()) throw new Error("the notice shows for a Same as host location");
		await openTab(dialog, "details");
		await dialog.getByRole("combobox", { name: "Auth Request", exact: true }).filter({ visible: true }).click();
		await page.getByRole("option", { name: "anubis", exact: true }).click();
		await openTab(dialog, "locations");
		await dialog.locator("button[aria-controls^=location-body-]").click();
		await dialog.getByRole("combobox", { name: "Auth Request", exact: true }).filter({ visible: true }).click();
		await page.getByRole("option", { name: "none", exact: true }).click();
		await notice.waitFor();
		// a location on the ACME challenge path: no note for the uploaded certificate, the note for a Let's Encrypt
		// certificate with the HTTP challenge, gone again with the DNS challenge (nothing is saved)
		const acmeNote = dialog.getByText(ACME_NOTE);
		await dialog.getByRole("button", { name: "Add Location", exact: true }).click();
		await dialog.locator('input[name="locations.1.path"]').fill("/.well-known/acme-challenge/");
		await dialog.locator('input[name="locations.1.forwardHost"]').fill("127.0.0.1");
		await dialog.locator('input[name="locations.1.forwardPort"]').fill("8082");
		if (await acmeNote.count()) throw new Error("the ACME note shows for an uploaded certificate");
		await openTab(dialog, "tls");
		await dialog.locator("#certificateId").click();
		await page.getByRole("option", { name: NEW_CERTIFICATE_OPTION }).click();
		await openTab(dialog, "locations");
		if (!(await acmeNote.count())) await dialog.locator("button[aria-controls^=location-body-]").nth(1).click();
		await acmeNote.waitFor();
		await openTab(dialog, "tls");
		await dialog.locator("#npmproDnsChallenge").click();
		await openTab(dialog, "locations");
		await acmeNote.waitFor({ state: "detached" });
		// the window was changed: closing it asks, and discarding stores nothing
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes", exact: true }).click();
		await windowClosed(page);
		const stored = (await api("GET", "/nginx/proxy-hosts")).find((row) =>
			row.domain_names.includes("flow-location.example.com"),
		);
		if (stored.locations?.length !== 1) throw new Error("the discarded window stored a location");

		// and a delete frees them again
		await rowAction(page, "flow-location.example.com", "Delete");
		await withToast(page, "Proxy Host has been deleted", () =>
			page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click(),
		);
		await openFromMenu(page, "/access");
		await rowShows(page, "flow-acl", "0 Proxy Hosts");
		await openFromMenu(page, "/certificates");
		await rowShows(page, "flow-cert", "Not Used");
	} finally {
		await cleanUp(api);
	}
}

async function nginxErrorResave({ admin }) {
	const { page, api } = admin;
	try {
		await page.goto("/nginx/proxy");
		await page.getByRole("button", { name: "Add Proxy Host", exact: true }).first().click();
		await windowTitled(page, "Add Proxy Host");
		const dialog = page.getByRole("dialog");
		await addDomain(dialog, "flow-broken.example.com");
		await dialog.locator("input[name=forwardHost]").fill("127.0.0.1");
		await dialog.locator("input[name=forwardPort]").fill("8080");
		await openTab(dialog, "advanced");
		await dialog.locator("#advancedConfig").fill("this_is_not_a_directive;");
		await dialog.getByRole("button", { name: "Save", exact: true }).click();
		// saved, but nginx refused the config: the window stays open with the message, now as the host's Edit window
		await dialog.getByText("was saved, but nginx rejected its config").waitFor();
		await windowTitled(page, "Edit Proxy Host");
		await rowShows(page, "flow-broken.example.com", "Config error");
		// the second save updates the same host
		await dialog.locator("#advancedConfig").fill("");
		await saveWindow(page, "Proxy Host");
		await rowShows(page, "flow-broken.example.com", "Online");
		const saved = (await api("GET", "/nginx/proxy-hosts")).filter((row) =>
			row.domain_names.includes("flow-broken.example.com"),
		);
		if (saved.length !== 1) throw new Error(`${saved.length} hosts saved, expected one`);
	} finally {
		await cleanUp(api);
	}
}

const RETRY_HOSTS = ["flow-retry-a.example.com", "flow-retry-b.example.com", "flow-retry-c.example.com"];

// Retry on failed hosts: B and C use the rate limit zone of host A in their advanced config, so nginx refuses both
// while A is disabled (its zone is not written then). Retry config in the row menu and Retry in the status popover
// answer "Still failing", Retry all in the list filtered by Config error and on the dashboard counts the failures, and
// once A is enabled it brings both online.
async function retryConfig({ admin }) {
	const { page, api } = admin;
	const proxy = (name, extra) =>
		api("POST", "/nginx/proxy-hosts", {
			domain_names: [name],
			forward_scheme: "http",
			forward_host: "127.0.0.1",
			forward_port: 8080,
			...extra,
		});
	try {
		const a = await proxy(RETRY_HOSTS[0], { npmpro_rate_limit_enabled: true });
		await api("POST", `/nginx/proxy-hosts/${a.id}/disable`);
		const zone = `limit_req zone=npmpro_rl_proxy_${a.id};`;
		await proxy(RETRY_HOSTS[1], { advanced_config: zone });
		await proxy(RETRY_HOSTS[2], { advanced_config: zone });
		const failing = (await api("GET", "/nginx/proxy-hosts")).filter(
			(row) =>
				RETRY_HOSTS.slice(1).some((name) => row.domain_names.includes(name)) &&
				row.npmpro_nginx_online === false,
		);
		if (failing.length !== 2) throw new Error(`${failing.length} hosts ended in a config error, expected 2`);
		await page.goto("/nginx/proxy");
		await rowShows(page, RETRY_HOSTS[1], "Config error");
		await rowShows(page, RETRY_HOSTS[2], "Config error");
		// the row menu of B
		await withToast(page, "Still failing", () => rowAction(page, RETRY_HOSTS[1], "Retry config"));
		await rowShows(page, RETRY_HOSTS[1], "Config error");
		// the status popover of C
		await rowOf(page, RETRY_HOSTS[2]).getByRole("button", { name: "Config error", exact: true }).click();
		await withToast(page, "Still failing", () => page.getByRole("button", { name: "Retry", exact: true }).click());
		await page.keyboard.press("Escape");
		await rowShows(page, RETRY_HOSTS[2], "Config error");
		// the list filtered by Config error: Retry all in its header
		await page.goto("/nginx/proxy?status=error");
		await rowShows(page, RETRY_HOSTS[1], "Config error");
		await withToast(page, "2 hosts still fail", () =>
			page.getByRole("button", { name: "Retry all", exact: true }).click(),
		);
		// the dashboard: both still fail
		await page.goto("/");
		await withToast(page, "2 hosts still fail", () =>
			page.getByRole("button", { name: "Retry all", exact: true }).click(),
		);
		// A is enabled again: its zone exists, Retry all brings both online
		await api("POST", `/nginx/proxy-hosts/${a.id}/enable`);
		await page.goto("/");
		await withToast(page, "2 hosts are online again", () =>
			page.getByRole("button", { name: "Retry all", exact: true }).click(),
		);
		await page.goto("/nginx/proxy");
		await rowShows(page, RETRY_HOSTS[1], "Online");
		await rowShows(page, RETRY_HOSTS[2], "Online");
	} finally {
		// B and C first: they name A's rate limit zone, so deleting A before them fails the reload of the delete
		await removeRetryUsers(api);
		await cleanUp(api);
	}
}

async function removeRetryUsers(api) {
	try {
		const rows = await api("GET", "/nginx/proxy-hosts");
		for (const row of rows.filter((host) =>
			RETRY_HOSTS.slice(1).some((name) => host.domain_names.includes(name)),
		)) {
			// biome-ignore lint/performance/noAwaitInLoops: one delete after another, each reloads nginx
			await api("DELETE", `/nginx/proxy-hosts/${row.id}`);
		}
	} catch (error) {
		console.error(`retry config cleanup failed: ${String(error.message).split("\n")[0]}`);
	}
}

async function unsavedChangesOfAllWindows(env) {
	for (const type of TYPES) {
		// biome-ignore lint/performance/noAwaitInLoops: one window type after another
		await unsavedChanges(type, env);
	}
}

// The X of a window with a clean form: the pressed button must not take the focus from the field (a blur validates
// it, and its required error would show while the window closes). Checked while the mouse button is down.
async function closeWithoutErrors({ admin }) {
	const { page } = admin;
	await page.goto("/nginx/stream");
	await page.getByRole("button", { name: "Add Stream", exact: true }).first().click();
	await windowTitled(page, "Add Stream");
	const dialog = page.getByRole("dialog");
	await dialog.locator("input[name=incomingPort]").click();
	// records an invalid field that shows before the window is gone
	await dialog.evaluate((element) => {
		window.flowInvalid = false;
		const observer = new MutationObserver(() => {
			if (element.querySelector("[aria-invalid=true]")) window.flowInvalid = true;
		});
		observer.observe(element, { subtree: true, childList: true, attributes: true });
	});
	const box = await dialog.getByRole("button", { name: "Close", exact: true }).boundingBox();
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	const focused = await page.evaluate(() => document.activeElement?.getAttribute("name"));
	await page.mouse.up();
	await windowClosed(page);
	if (focused !== "incomingPort") throw new Error(`pressing the X moved the focus from the field (to ${focused})`);
	if (await page.evaluate(() => window.flowInvalid))
		throw new Error("a required error showed while the window closed");
}

// The help text scrolls with the keyboard: Tab reaches its region and PageDown moves it
async function helpScrollsWithKeyboard({ admin }) {
	const { page } = admin;
	await page.goto("/nginx/proxy");
	await page.getByRole("button", { name: "Help", exact: true }).first().click();
	const region = page.locator("[data-slot=sheet-content]").getByRole("region", { name: "Help", exact: true });
	await region.locator(".prose").getByRole("heading").first().waitFor();
	await region.focus();
	const focused = await region.evaluate((element) => element === document.activeElement);
	if (!focused) throw new Error("the help text cannot take the keyboard focus");
	await page.keyboard.press("PageDown");
	await page.waitForFunction(
		() => document.querySelector("[data-slot=sheet-content] section")?.scrollTop > 0,
		undefined,
		{ timeout: 5000 },
	);
	await page.keyboard.press("Escape");
	await windowClosed(page);
}

const UPSTREAM_PAGE = "<p>flow upstream down</p>";

// The proxy host's Pages tab: maintenance on and a custom upstream error page by upload; the stored host has both,
// and the reopened window shows the saved page in its paste box (the single-row load path)
async function proxyHostPages({ admin }) {
	const { page, api } = admin;
	try {
		const host = await api("POST", "/nginx/proxy-hosts", {
			domain_names: ["flow-pages.example.com"],
			forward_scheme: "http",
			forward_host: "127.0.0.1",
			forward_port: 8080,
		});
		await page.goto("/nginx/proxy");
		await rowAction(page, "flow-pages.example.com", "Edit");
		await windowTitled(page, "Edit Proxy Host");
		const dialog = page.getByRole("dialog");
		await openTab(dialog, "pages");
		await dialog.locator("#npmproMaintenance").click();
		await dialog.locator("#npmproPageUpstream").click();
		await page.getByRole("option", { name: "Custom page", exact: true }).click();
		await dialog.locator("[data-page-upload=npmproPageUpstreamHtml]").setInputFiles({
			name: "down.html",
			mimeType: "text/html",
			buffer: Buffer.from(UPSTREAM_PAGE),
		});
		// the window reads the file asynchronously: wait for the field to take its text. The field is found by its
		// selector at each check (a handle taken once goes stale when the editor renders again), and a failure says why
		await page
			.waitForFunction(
				([selector, text]) => document.querySelector(selector)?.value === text,
				["#npmproPageUpstream-html", UPSTREAM_PAGE],
				{ timeout: 15_000 },
			)
			.catch((error) => {
				throw new Error(`the uploaded file did not fill the field: ${String(error.message).split("\n")[0]}`, {
					cause: error,
				});
			});
		await saveWindow(page, "Proxy Host");
		const stored = await api("GET", `/nginx/proxy-hosts/${host.id}`);
		if (!(stored.npmpro_maintenance && stored.npmpro_page_upstream === "custom")) {
			throw new Error(`the pages were not stored: ${stored.npmpro_maintenance} ${stored.npmpro_page_upstream}`);
		}
		if (stored.npmpro_page_upstream_html !== UPSTREAM_PAGE) throw new Error("the page was not stored");

		// reopened: the saved page is in the paste box
		await rowAction(page, "flow-pages.example.com", "Edit");
		await windowTitled(page, "Edit Proxy Host");
		await openTab(dialog, "pages");
		await dialog.locator("#npmproPageUpstream-html").waitFor();
		if ((await dialog.locator("#npmproPageUpstream-html").inputValue()) !== UPSTREAM_PAGE) {
			throw new Error("the reopened window does not show the saved page");
		}
		// Preview follows the saved choice: the site's own 404 (the default) has no page of NPMpro to preview
		const preview = (type) => dialog.locator(`a[href$="/preview/proxy-host/${host.id}/${type}"]`).count();
		if ((await preview("upstream_error")) !== 1 || (await preview("not_found")) !== 0) {
			throw new Error("Preview does not follow the saved choices of the Pages tab");
		}
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await windowClosed(page);
	} finally {
		await cleanUp(api);
	}
}

// The access list's Denied page: nginx's plain page is stored, and the list answer holds no page HTML
async function accessListDeniedPage({ admin }) {
	const { page, api } = admin;
	try {
		await page.goto("/access");
		await page.getByRole("button", { name: "Add Access List", exact: true }).first().click();
		await windowTitled(page, "Add Access List");
		const dialog = page.getByRole("dialog");
		await dialog.locator("input[name=name]").fill("flow-denied");
		await dialog.locator("#npmproDeniedPage").click();
		await page.getByRole("option", { name: "nginx's plain page", exact: true }).click();
		await openTab(dialog, "rules");
		await dialog.getByRole("button", { name: "Add", exact: true }).click();
		await dialog.locator('input[name="clients.0.address"]').fill("10.0.0.0/8");
		await dialog.locator('input[name="clients.0.comment"]').fill("flow lan");
		await saveWindow(page, "Access List");
		const list = (await api("GET", "/nginx/access-lists?expand=clients")).find((row) => row.name === "flow-denied");
		if (list?.npmpro_denied_page !== "plain") throw new Error(`the denied page is ${list?.npmpro_denied_page}`);
		if (list.clients?.[0]?.npmpro_comment !== "flow lan") throw new Error("the rule comment was not stored");
		if (Object.hasOwn(list, "npmpro_denied_page_html")) throw new Error("the list answer holds the page HTML");
	} finally {
		await cleanUp(api);
	}
}

const UNKNOWN_SWITCH = /^Block visitors whose country is unknown/u;
const GEOIP_STATUS_URL = /\/api\/nginx\/access-lists\/geoip(?:\?|$)/u;
const GERMANY_OPTION = /Germany/u;
const FRANCE_OPTION = /France/u;
const NO_DATABASE_NOTE = /No GeoIP country database is available/u;

const openCountries = async (page, name) => {
	await page.getByRole("button", { name: `Edit ${name}`, exact: true }).click();
	await windowTitled(page, "Edit Access List");
	const dialog = page.getByRole("dialog");
	await openTab(dialog, "countries");
	return dialog;
};

const pickCountry = async (page, dialog, search, name) => {
	await dialog.getByRole("combobox", { name: "Add a country", exact: true }).click();
	await page.getByPlaceholder("Search countries", { exact: true }).fill(search);
	await page.getByRole("option", { name }).first().click();
};

// what a save may not change on its own: the geo fields, the countries and the IP rules with their comments
const storedRules = async (api, name) => {
	const { id } = (await api("GET", "/nginx/access-lists")).find((row) => row.name === name);
	const list = await api("GET", `/nginx/access-lists/${id}?expand=clients,npmpro_countries`);
	return {
		mode: list.npmpro_geo_mode,
		unknown: list.npmpro_geo_unknown,
		drop: list.npmpro_geo_drop,
		countries: list.npmpro_countries.map((row) => `${row.country}:${row.npmpro_comment ?? ""}`).sort(),
		clients: list.clients.map((row) => `${row.directive} ${row.address}:${row.npmpro_comment ?? ""}`),
	};
};

// The country rules of an access list: a mode, countries with a comment, the unknown switch following the mode and,
// when the database is missing, the locked window that still saves (keep on save). Without a database only the window
// is checked.
async function accessListCountries({ admin }) {
	const { page, api } = admin;
	try {
		const status = await api("GET", "/nginx/access-lists/geoip");
		let name = "flow-countries";
		if (status.available) {
			await page.goto("/access");
			await page.getByRole("button", { name: "Add Access List", exact: true }).first().click();
			await windowTitled(page, "Add Access List");
			let dialog = page.getByRole("dialog");
			await dialog.locator("input[name=name]").fill(name);
			await openTab(dialog, "countries");
			await dialog.getByRole("radio", { name: "Allow only these countries", exact: true }).check();
			await pickCountry(page, dialog, "germ", GERMANY_OPTION);
			await pickCountry(page, dialog, "fran", FRANCE_OPTION);
			await dialog
				.getByRole("textbox", { name: "Comment for Germany", exact: true })
				.filter({ visible: true })
				.first()
				.fill("flow office");
			await saveWindow(page, "Access List");
			let list = (await api("GET", "/nginx/access-lists?expand=npmpro_countries")).find(
				(row) => row.name === name,
			);
			if (list?.npmpro_geo_mode !== "allow") throw new Error(`the mode is ${list?.npmpro_geo_mode}`);
			const stored = list.npmpro_countries.map((row) => `${row.country}:${row.npmpro_comment ?? ""}`).sort();
			if (stored.join() !== "DE:flow office,FR:") throw new Error(`the countries are ${stored.join()}`);

			dialog = await openCountries(page, name);
			await dialog.getByText("Germany", { exact: true }).waitFor();
			await dialog.getByText("France", { exact: true }).waitFor();
			const comment = await dialog
				.getByRole("textbox", { name: "Comment for Germany", exact: true })
				.filter({ visible: true })
				.first()
				.inputValue();
			if (comment !== "flow office") throw new Error(`the reopened comment is "${comment}"`);
			if (!(await dialog.getByRole("switch", { name: UNKNOWN_SWITCH }).isChecked())) {
				throw new Error("the unknown switch is off in Allow mode");
			}
			await dialog.getByRole("radio", { name: "Block these countries", exact: true }).check();
			if (await dialog.getByRole("switch", { name: UNKNOWN_SWITCH }).isChecked()) {
				throw new Error("the unknown switch stays on after the change to Block");
			}
			await saveWindow(page, "Access List");
			list = (await api("GET", "/nginx/access-lists?expand=npmpro_countries")).find((row) => row.name === name);
			if (list?.npmpro_geo_mode !== "deny" || list.npmpro_geo_unknown !== "auto") {
				throw new Error(`the list is ${list?.npmpro_geo_mode} and ${list?.npmpro_geo_unknown}`);
			}
			// what the save without a database must keep: an explicit unknown value, the drop switch, commented rules
			await api("PUT", `/nginx/access-lists/${list.id}`, {
				npmpro_geo_unknown: "block",
				npmpro_geo_drop: true,
				clients: [
					{ address: "10.0.0.0/8", directive: "allow", npmpro_comment: "flow lan" },
					{ address: "all", directive: "deny", npmpro_comment: "" },
				],
			});
		} else {
			console.log("no GeoIP database, the window checks only");
			await api("POST", "/nginx/access-lists", {
				name,
				satisfy_any: true,
				items: [],
				clients: [{ address: "10.0.0.0/8", directive: "allow" }],
			});
		}

		// the status answer says no database: the picker and the other mode are locked, the saved mode and Off are not
		await page.route(GEOIP_STATUS_URL, (route) =>
			route.fulfill({
				json: {
					available: false,
					fails_open: true,
					provider: "dbip",
					custom_directive: false,
					lists_with_rules: 1,
				},
			}),
		);
		const before = await storedRules(api, name);
		try {
			await page.goto("/access");
			const dialog = await openCountries(page, name);
			await dialog.getByText(NO_DATABASE_NOTE).waitFor();
			if (!(await dialog.getByRole("combobox", { name: "Add a country", exact: true }).isDisabled())) {
				throw new Error("the picker is enabled without a database");
			}
			const saved = status.available ? "Block these countries" : "Off";
			const other = status.available ? "Allow only these countries" : "Block these countries";
			if (!(await dialog.getByRole("radio", { name: saved, exact: true }).isEnabled())) {
				throw new Error("the saved mode is locked");
			}
			if (!(await dialog.getByRole("radio", { name: other, exact: true }).isDisabled())) {
				throw new Error("the other mode is enabled without a database");
			}
			if (!(await dialog.getByRole("radio", { name: "Off", exact: true }).isEnabled())) {
				throw new Error("Off is locked");
			}
			if (!status.available) {
				await page.keyboard.press("Escape");
				await windowClosed(page);
				return;
			}
			await openTab(dialog, "details");
			await dialog.locator("input[name=name]").fill("flow-countries-2");
			await saveWindow(page, "Access List");
			name = "flow-countries-2";
			const kept = await storedRules(api, name);
			if (
				kept.mode !== "deny" ||
				kept.countries.length !== 2 ||
				JSON.stringify(kept) !== JSON.stringify(before)
			) {
				throw new Error(
					`the save without a database changed the rules: ${JSON.stringify(before)} to ${JSON.stringify(kept)}`,
				);
			}
		} finally {
			await page.unroute(GEOIP_STATUS_URL);
		}
	} finally {
		await cleanUp(api);
	}
}

const FLOW_CA = "https://acme-v02.api.letsencrypt.org/directory";
const CA_FIELD = /^Certificate authority/u;
const ACME_SERVERS_URL = /\/api\/nginx\/certificates\/acme-servers/u;
const CERTIFICATE_LIST_URL = /\/api\/nginx\/certificates(?:\?|$)/u;

const TRAILING_SLASHES = /\/+$/u;
// a CA URL compared in any case of its scheme and host and without a trailing slash (enough for the flow's lists)
const caKey = (server) => server.toLowerCase().replace(TRAILING_SLASHES, "");

// The CA of a certificate: the list has the CA column with the certificate's CA. With the one CA of a fresh instance
// the create windows show no CA select and Re-issue says there is no other CA; with several CAs (an instance where an
// administrator added some) the create windows show the select and Re-issue offers the other CAs, nothing chosen.
// Cancel closes each window. The list answer is rewritten so the uploaded certificate looks like a Let's Encrypt one.
async function certificateAuthority({ admin }) {
	const { page, api } = admin;
	try {
		await uploadCertificate(api, "flow-ca");
		await page.route(CERTIFICATE_LIST_URL, async (route) => {
			const answer = await route.fetch();
			const rows = await answer.json();
			await route.fulfill({
				response: answer,
				json: rows.map((row) =>
					row.nice_name === "flow-ca"
						? { ...row, provider: "letsencrypt", npmpro_acme_server: FLOW_CA, npmpro_dns_challenge: false }
						: row,
				),
			});
		});
		// the list itself reads the CAs (for the CAA badge), so the answer is waited for from before the page opens
		const serversLoaded = page.waitForResponse(ACME_SERVERS_URL);
		await page.goto("/certificates");
		await page.getByRole("columnheader", { name: "CA", exact: true }).waitFor();
		// the cell under the CA header, not the Provider column that also says Let's Encrypt
		const headers = await page.locator("thead th").allInnerTexts();
		const column = headers.findIndex((text) => text.trim() === "CA");
		// the row shows the certificate's domain (the uploaded CN), the nice name only names its actions
		await revealRow(page, "flow.example.com");
		const cell = await rowOf(page, "flow.example.com").locator("td").nth(column).textContent();
		if (cell.trim() !== "Let's Encrypt") throw new Error(`the CA cell shows "${cell}"`);
		let servers;
		for (const menuItem of ["Certbot via HTTP", "Certbot via DNS"]) {
			// biome-ignore lint/performance/noAwaitInLoops: one window after the other
			await page.getByRole("button", { name: "Add Certificate", exact: true }).first().click();
			await page.getByRole("menuitem", { name: menuItem, exact: true }).click();
			await page.getByRole("dialog").waitFor();
			// the list of CAs has answered (cached for the second window) before the select is looked for
			servers ??= await (await serversLoaded).json();
			const field = page.getByRole("dialog").getByText(CA_FIELD);
			if (servers.length > 1) {
				await field.waitFor();
			} else {
				await page.evaluate(
					() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
				);
				if ((await field.count()) > 0) throw new Error(`${menuItem}: the CA select shows with one CA`);
			}
			await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
			await windowClosed(page);
		}
		const others = servers.filter((entry) => caKey(entry.server) !== caKey(FLOW_CA));
		await rowAction(page, "flow-ca", "Re-issue");
		await windowTitled(page, "Re-issue Certificate");
		const reissue = page.getByRole("dialog");
		if (others.length > 0) {
			await reissue.getByText(CA_FIELD).waitFor();
			await reissue.getByRole("combobox").click();
			const options = await page.getByRole("option").count();
			if (options !== others.length) throw new Error(`Re-issue offers ${options} CAs, not ${others.length}`);
			await page.keyboard.press("Escape");
		} else {
			await reissue.getByText("There is no other certificate authority").waitFor();
		}
		// nothing is chosen yet, so there is nothing to re-issue at
		if (!(await reissue.getByRole("button", { name: "Re-issue", exact: true }).isDisabled()))
			throw new Error("Re-issue is enabled with no CA chosen");
		await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
		await windowClosed(page);
	} finally {
		await page.unroute(CERTIFICATE_LIST_URL);
		await cleanUp(api);
	}
}

// The Edit window of an ACME certificate's domain names. Issuing is not part of the flows, so the list answer is
// rewritten: an uploaded certificate looks like a Let's Encrypt one with a proxy host that uses two of its names.
// Nothing is saved: the window opens with the names and Save disabled, dropping a name the host uses shows the
// uncovered warning, and Cancel then the discard question closes it.
async function editCertificateDomains({ admin }) {
	const { page, api } = admin;
	const names = ["flow-a.example.com", "flow-b.example.com"];
	try {
		await uploadCertificate(api, "flow-edit-domains");
		await page.route(CERTIFICATE_LIST_URL, async (route) => {
			const answer = await route.fetch();
			const rows = await answer.json();
			await route.fulfill({
				response: answer,
				json: rows.map((row) =>
					row.nice_name === "flow-edit-domains"
						? {
								...row,
								provider: "letsencrypt",
								domain_names: names,
								npmpro_acme_server: FLOW_CA,
								npmpro_dns_challenge: false,
								proxy_hosts: [{ id: 999999, domain_names: names }],
							}
						: row,
				),
			});
		});
		await page.goto("/certificates");
		await rowAction(page, "flow-edit-domains", "Edit");
		await windowTitled(page, "Edit Domain Names");
		const dialog = page.locator("[role=dialog][data-edit-domains]");
		await dialog.waitFor();
		const chips = dialog.locator("[data-slot=combobox-chips]");
		for (const domain of names) {
			// biome-ignore lint/performance/noAwaitInLoops: each name is looked for in turn
			await chips.getByText(domain, { exact: true }).waitFor();
		}
		if (!(await dialog.getByRole("button", { name: "Save", exact: true }).isDisabled()))
			throw new Error("Save is enabled with the names unchanged");
		if ((await dialog.locator("[data-uncovered-hosts]").count()) !== 0)
			throw new Error("the warning shows before a change");
		await dialog.getByRole("button", { name: `Remove ${names[1]}`, exact: true }).click();
		await dialog.locator("[data-uncovered-hosts]").waitFor();
		if (await dialog.getByRole("button", { name: "Save", exact: true }).isDisabled())
			throw new Error("Save is disabled with a changed list");
		await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes", exact: true }).click();
		await windowClosed(page);
	} finally {
		await page.unroute(CERTIFICATE_LIST_URL);
		await cleanUp(api);
	}
}

export const windowFlows = [
	{ name: "proxy location and access list", run: proxyLocationAccess },
	{ name: "proxy host pages", run: proxyHostPages },
	{ name: "access list denied page", run: accessListDeniedPage },
	{ name: "access list countries", run: accessListCountries },
	{ name: "nginx error and re-save", run: nginxErrorResave },
	{ name: "retry config", run: retryConfig },
	{ name: "unsaved changes", run: unsavedChangesOfAllWindows },
	{ name: "close without errors", run: closeWithoutErrors },
	{ name: "help scrolls with the keyboard", run: helpScrollsWithKeyboard },
	{ name: "certificate authority", run: certificateAuthority },
	{ name: "edit certificate domains", run: editCertificateDomains },
];
