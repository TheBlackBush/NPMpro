// The load balancing flow: a proxy host with extra servers, a method and server options on the host and on a custom
// location, what the API stores, the rules the window shows, the list's "+N" and search, the View window of a limited
// user, the scheme reset, and the first server alone set Down. The flow creates flow-lb.example.com and removes it.
import {
	addDomain,
	assertFields,
	assertViewOnly,
	cleanUp,
	openTab,
	rowAction,
	rowOf,
	rowShows,
	saveWindow,
	signIn,
	VIEWER_EMAIL,
	windowClosed,
	windowTitled,
} from "./lib.js";

const BACKUP_SWITCH = /^Backup/u;
const DOWN_SWITCH = /^Down/u;
const NO_ACTIVE_ERROR = "At least one server must be neither backup nor down.";
const HOST = "flow-lb.example.com";
const BACKUP_METHOD_ERROR = "Backup servers cannot be used with IP hash, hash or random.";
const RESET_NOTICE = "Options and extra servers that do not work with this scheme were turned off or removed.";
const popover = (page) => page.locator("[data-slot=popover-content]");

// the options button of a server on the open tab: index 0 is the forward row (server 1), then one per extra server
const menuButton = (dialog, index) =>
	dialog
		.getByRole("button", { name: `Options of server ${index + 1}`, exact: true })
		.filter({ visible: true })
		.first();

async function openMenu(page, dialog, index) {
	await menuButton(dialog, index).click();
	await popover(page).waitFor();
}

async function closeMenu(page) {
	await page.keyboard.press("Escape");
	await popover(page).waitFor({ state: "detached" });
}

async function addServer(dialog, path, host, port) {
	await dialog.getByRole("button", { name: "Add server", exact: true }).filter({ visible: true }).click();
	await dialog.locator(`input[name="${path}.host"]`).fill(host);
	await dialog.locator(`input[name="${path}.port"]`).fill(port);
}

async function storedHost(api) {
	const row = (await api("GET", "/nginx/proxy-hosts")).find((entry) => entry.domain_names.includes(HOST));
	if (!row) throw new Error("the load balancing host is not stored");
	return api("GET", `/nginx/proxy-hosts/${row.id}`);
}

const serverRow = (server, expected) => assertFields(server, expected, `server ${server?.host}`);

async function openEdit(page) {
	await rowAction(page, HOST, "Edit");
	await windowTitled(page, "Edit Proxy Host");
	return page.getByRole("dialog");
}

async function createHost(page) {
	await page.goto("/nginx/proxy");
	await page.getByRole("button", { name: "Add Proxy Host", exact: true }).first().click();
	await windowTitled(page, "Add Proxy Host");
	const dialog = page.getByRole("dialog");
	await addDomain(dialog, HOST);
	await dialog.locator("input[name=forwardHost]").fill("10.0.0.5");
	await dialog.locator("input[name=forwardPort]").fill("8080");
	await addServer(dialog, "npmproServers.0", "10.0.0.6", "8080");
	await addServer(dialog, "npmproServers.1", "10.0.0.7", "8080");
	// the method shows with the extra servers
	await dialog.locator("#npmproLbMethod").click();
	await page.getByRole("option", { name: "Least connections", exact: true }).click();
	await openMenu(page, dialog, 2);
	await popover(page).getByLabel("Weight", { exact: true }).fill("3");
	await closeMenu(page);
	await dialog.getByText("weight 3", { exact: true }).waitFor();
	await openMenu(page, dialog, 0);
	await popover(page).getByRole("switch", { name: BACKUP_SWITCH }).click();
	await closeMenu(page);
	await dialog.getByText("backup", { exact: true }).waitFor();
	// a custom location with its own servers
	await openTab(dialog, "locations");
	await dialog.getByRole("button", { name: "Add Location", exact: true }).click();
	await dialog.locator('input[name="locations.0.path"]').fill("/api");
	await dialog.locator('input[name="locations.0.forwardHost"]').fill("10.0.1.5");
	await dialog.locator('input[name="locations.0.forwardPort"]').fill("9000");
	await addServer(dialog, "locations.0.npmproServers.0", "10.0.1.6", "9000");
	await saveWindow(page, "Proxy Host");
}

function checkStored(row) {
	assertFields(
		row,
		{ forward_host: "10.0.0.5", npmpro_lb_method: "least_conn", npmpro_lb_backup: true },
		"stored host",
	);
	if (row.npmpro_servers?.length !== 2)
		throw new Error(`the host stores ${row.npmpro_servers?.length} extra servers`);
	serverRow(row.npmpro_servers[0], { host: "10.0.0.6", port: 8080, weight: 1 });
	serverRow(row.npmpro_servers[1], { host: "10.0.0.7", port: 8080, weight: 3 });
	const location = row.locations?.find((entry) => entry.path === "/api");
	if (location?.npmpro_servers?.length !== 1) throw new Error("the location does not store its one server");
	serverRow(location.npmpro_servers[0], { host: "10.0.1.6", port: 9000 });
}

async function checkReopened(page) {
	const dialog = await openEdit(page);
	const hosts = await Promise.all(
		[0, 1].map((index) => dialog.locator(`input[name="npmproServers.${index}.host"]`).inputValue()),
	);
	if (hosts.join(" ") !== "10.0.0.6 10.0.0.7") throw new Error(`the servers show ${hosts.join(", ")}`);
	await dialog.getByText("weight 3", { exact: true }).waitFor();
	await dialog.getByText("backup", { exact: true }).waitFor();
	if (!(await dialog.locator("#npmproLbMethod").textContent()).includes("Least connections")) {
		throw new Error("the method is not Least connections");
	}
	return dialog;
}

async function methodRules(page, api, dialog) {
	// IP hash with a backup server shows its error on the method once the select is left
	await dialog.locator("#npmproLbMethod").click();
	await page.getByRole("option", { name: "IP hash", exact: true }).click();
	// the error shows once the select is left
	await dialog.locator("#npmproLbMethod").focus();
	await page.keyboard.press("Tab");
	await dialog.getByText(BACKUP_METHOD_ERROR).first().waitFor();
	await openMenu(page, dialog, 0);
	await popover(page).getByRole("switch", { name: BACKUP_SWITCH }).click();
	await closeMenu(page);
	await dialog.getByText(BACKUP_METHOD_ERROR).waitFor({ state: "detached" });
	await saveWindow(page, "Proxy Host");
	const row = await storedHost(api);
	assertFields(row, { npmpro_lb_method: "ip_hash", npmpro_lb_backup: false }, "stored host with IP hash");
}

async function removeAndReset(page, api) {
	let dialog = await openEdit(page);
	await dialog.getByRole("button", { name: "Remove server 3", exact: true }).click();
	await saveWindow(page, "Proxy Host");
	const row = await storedHost(api);
	if (row.npmpro_servers?.length !== 1) throw new Error(`the host stores ${row.npmpro_servers?.length} servers`);
	// the scheme path takes no servers: the window clears them and says so; Cancel brings them back
	dialog = await openEdit(page);
	await dialog.locator("#forwardScheme").click();
	await page.getByRole("option", { name: "path: (serve files or PHP)", exact: true }).click();
	await dialog.getByText(RESET_NOTICE).waitFor();
	await dialog.locator('input[name="npmproServers.0.host"]').waitFor({ state: "detached" });
	await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes", exact: true }).click();
	await windowClosed(page);
	dialog = await openEdit(page);
	if ((await dialog.locator('input[name="npmproServers.0.host"]').inputValue()) !== "10.0.0.6") {
		throw new Error("Cancel did not keep the server");
	}
	await page.keyboard.press("Escape");
	await windowClosed(page);
}

async function listAndSearch(page) {
	await page.goto("/nginx/proxy");
	await rowShows(page, HOST, "+1");
	await page.getByRole("textbox", { name: "Search", exact: true }).filter({ visible: true }).first().fill("10.0.0.6");
	await rowOf(page, HOST).first().waitFor();
}

async function viewerSees({ browser, base, viewerPassword }) {
	const viewer = await signIn(browser, base, VIEWER_EMAIL, viewerPassword);
	try {
		const { page } = viewer;
		await page.goto("/nginx/proxy");
		await page
			.getByRole("button", { name: `View ${HOST}`, exact: true })
			.filter({ visible: true })
			.click();
		await windowTitled(page, "View Proxy Host");
		const dialog = page.getByRole("dialog");
		if ((await dialog.locator('input[name="npmproServers.0.host"]').inputValue()) !== "10.0.0.6") {
			throw new Error("the View window does not show the server");
		}
		const buttons = ["Add server", "Remove server", "Options of server"];
		const counts = await Promise.all(buttons.map((name) => dialog.getByRole("button", { name }).count()));
		const shown = buttons.filter((_, index) => counts[index] !== 0);
		if (shown.length > 0) throw new Error(`the View window has ${shown.join(", ")}`);
		await assertViewOnly(dialog, "load balancing View window");
		await page.keyboard.press("Escape");
		await windowClosed(page);
		if (viewer.errors.length > 0) throw new Error(`page error for the viewer: ${viewer.errors[0]}`);
	} finally {
		await viewer.context.close();
	}
}

// the first server alone set Down: removing the last extra server takes the method (IP hash) back to round robin, the
// message shows under the forward row, Save is refused with the focus on the options button; Down off saves
async function aloneDown(page, api) {
	const dialog = await openEdit(page);
	await dialog.getByRole("button", { name: "Remove server 2", exact: true }).click();
	await dialog.locator("#npmproLbMethod").waitFor({ state: "detached" });
	await openMenu(page, dialog, 0);
	await popover(page).getByRole("switch", { name: DOWN_SWITCH }).click();
	await closeMenu(page);
	await dialog.getByText("down", { exact: true }).waitFor();
	await dialog.getByRole("button", { name: "Save", exact: true }).click();
	await dialog.getByText(NO_ACTIVE_ERROR).waitFor();
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Options of server 1");
	if (!(await dialog.isVisible())) throw new Error("the window closed on a refused save");
	const kept = await storedHost(api);
	if (kept.npmpro_servers?.length !== 1 || kept.npmpro_lb_down) throw new Error("the refused save changed the host");
	await openMenu(page, dialog, 0);
	await popover(page).getByRole("switch", { name: DOWN_SWITCH }).click();
	await closeMenu(page);
	await dialog.getByText(NO_ACTIVE_ERROR).waitFor({ state: "detached" });
	await saveWindow(page, "Proxy Host");
	const row = await storedHost(api);
	assertFields(
		row,
		{ npmpro_servers: [], npmpro_lb_method: "round_robin", npmpro_lb_down: false },
		"stored host with one server",
	);
}

async function loadBalancing(env) {
	const { page, api } = env.admin;
	try {
		await createHost(page);
		checkStored(await storedHost(api));
		const dialog = await checkReopened(page);
		await methodRules(page, api, dialog);
		await removeAndReset(page, api);
		await listAndSearch(page);
		await viewerSees(env);
		await aloneDown(page, api);
	} finally {
		await cleanUp(api);
	}
}

// The stream flow: a stream with extra servers, a method and server options, what the API stores, the method rule, the
// $server_port reset, the first server alone set Down, the list's "+N" and search, and the View window of a limited
// user. The stream is found by its incoming port and removed by its flow- description.
const STREAM_PORT = "19602";
const STREAM_NOTE = "flow-stream-lb";
const PORT_NOTICE = "Extra servers and balancing options were removed: they do not work with $server_port.";

async function storedStream(api) {
	const row = (await api("GET", "/nginx/streams")).find((entry) => String(entry.incoming_port) === STREAM_PORT);
	if (!row) throw new Error("the load balancing stream is not stored");
	return api("GET", `/nginx/streams/${row.id}`);
}

async function openStream(page) {
	await page.goto("/nginx/stream");
	await rowAction(page, STREAM_PORT, "Edit");
	await windowTitled(page, "Edit Stream");
	return page.getByRole("dialog");
}

async function createStream(page) {
	await page.goto("/nginx/stream");
	await page.getByRole("button", { name: "Add Stream", exact: true }).first().click();
	await windowTitled(page, "Add Stream");
	const dialog = page.getByRole("dialog");
	await dialog.locator("input[name=incomingPort]").fill(STREAM_PORT);
	await dialog.locator("input[name=forwardingHost]").fill("10.0.0.5");
	await dialog.locator("input[name=forwardingPort]").fill("22");
	await dialog.locator("input[name=npmproDescription]").fill(STREAM_NOTE);
	await addServer(dialog, "npmproServers.0", "10.0.0.6", "22");
	await addServer(dialog, "npmproServers.1", "10.0.0.7", "22");
	await dialog.locator("#npmproLbMethod").click();
	await page.getByRole("option", { name: "Least connections", exact: true }).click();
	await openMenu(page, dialog, 2);
	await popover(page).getByLabel("Weight", { exact: true }).fill("3");
	await closeMenu(page);
	await dialog.getByText("weight 3", { exact: true }).waitFor();
	await saveWindow(page, "Stream");
}

async function checkStream(page, api) {
	const row = await storedStream(api);
	assertFields(row, { forwarding_host: "10.0.0.5", forwarding_port: "22", npmpro_lb_method: "least_conn" }, "stream");
	if (row.npmpro_servers?.length !== 2) throw new Error(`the stream stores ${row.npmpro_servers?.length} servers`);
	serverRow(row.npmpro_servers[0], { host: "10.0.0.6", port: 22, weight: 1 });
	serverRow(row.npmpro_servers[1], { host: "10.0.0.7", port: 22, weight: 3 });
	const dialog = await openStream(page);
	const hosts = await Promise.all(
		[0, 1].map((index) => dialog.locator(`input[name="npmproServers.${index}.host"]`).inputValue()),
	);
	if (hosts.join(" ") !== "10.0.0.6 10.0.0.7") throw new Error(`the stream servers show ${hosts.join(", ")}`);
	await dialog.getByText("weight 3", { exact: true }).waitFor();
	if (!(await dialog.locator("#npmproLbMethod").textContent()).includes("Least connections")) {
		throw new Error("the stream method is not Least connections");
	}
	return dialog;
}

// the hash method with a backup server: the error shows once the select is left and goes with the backup switch
async function streamMethodRules(page, api, dialog) {
	await openMenu(page, dialog, 0);
	await popover(page).getByRole("switch", { name: BACKUP_SWITCH }).click();
	await closeMenu(page);
	await dialog.locator("#npmproLbMethod").click();
	await page.getByRole("option", { name: "Hash of the client address", exact: true }).click();
	await dialog.locator("#npmproLbMethod").focus();
	await page.keyboard.press("Tab");
	await dialog.getByText(BACKUP_METHOD_ERROR).first().waitFor();
	await openMenu(page, dialog, 0);
	await popover(page).getByRole("switch", { name: BACKUP_SWITCH }).click();
	await closeMenu(page);
	await dialog.getByText(BACKUP_METHOD_ERROR).waitFor({ state: "detached" });
	await saveWindow(page, "Stream");
	assertFields(
		await storedStream(api),
		{ npmpro_lb_method: "hash", npmpro_lb_hash_key: "$remote_addr", npmpro_lb_backup: false },
		"stream with hash",
	);
}

// a port of $server_port takes no servers: the window clears them and says so; Cancel brings them back
async function streamPortReset(page) {
	let dialog = await openStream(page);
	await dialog.locator("input[name=forwardingPort]").fill("$server_port");
	await dialog.getByText(PORT_NOTICE).waitFor();
	await dialog.locator('input[name="npmproServers.0.host"]').waitFor({ state: "detached" });
	await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Discard changes", exact: true }).click();
	await windowClosed(page);
	dialog = await openStream(page);
	if ((await dialog.locator('input[name="npmproServers.0.host"]').inputValue()) !== "10.0.0.6") {
		throw new Error("Cancel did not keep the stream server");
	}
	await page.keyboard.press("Escape");
	await windowClosed(page);
}

async function streamListAndSearch(page) {
	await page.goto("/nginx/stream");
	await rowShows(page, STREAM_PORT, "+2");
	await page.getByRole("textbox", { name: "Search", exact: true }).filter({ visible: true }).first().fill("10.0.0.7");
	await rowOf(page, STREAM_PORT).first().waitFor();
}

async function streamViewerSees({ browser, base, viewerPassword }) {
	const viewer = await signIn(browser, base, VIEWER_EMAIL, viewerPassword);
	try {
		const { page } = viewer;
		await page.goto("/nginx/stream");
		await page
			.getByRole("button", { name: `View ${STREAM_PORT}`, exact: true })
			.filter({ visible: true })
			.click();
		await windowTitled(page, "View Stream");
		const dialog = page.getByRole("dialog");
		if ((await dialog.locator('input[name="npmproServers.0.host"]').inputValue()) !== "10.0.0.6") {
			throw new Error("the stream View window does not show the server");
		}
		const buttons = ["Add server", "Remove server", "Options of server"];
		const counts = await Promise.all(buttons.map((name) => dialog.getByRole("button", { name }).count()));
		const shown = buttons.filter((_, index) => counts[index] !== 0);
		if (shown.length > 0) throw new Error(`the stream View window has ${shown.join(", ")}`);
		await assertViewOnly(dialog, "stream load balancing View window");
		await page.keyboard.press("Escape");
		await windowClosed(page);
		if (viewer.errors.length > 0) throw new Error(`page error for the viewer: ${viewer.errors[0]}`);
	} finally {
		await viewer.context.close();
	}
}

// the first server alone set Down: removing the last extra server takes the method back to round robin, the message
// shows, Save is refused with the focus on the options button; Down off saves
async function streamAloneDown(page, api) {
	const dialog = await openStream(page);
	await dialog.getByRole("button", { name: "Remove server 2", exact: true }).click();
	await dialog.getByRole("button", { name: "Remove server 2", exact: true }).click();
	await dialog.locator("#npmproLbMethod").waitFor({ state: "detached" });
	await openMenu(page, dialog, 0);
	await popover(page).getByRole("switch", { name: DOWN_SWITCH }).click();
	await closeMenu(page);
	await dialog.getByText("down", { exact: true }).waitFor();
	await dialog.getByRole("button", { name: "Save", exact: true }).click();
	await dialog.getByText(NO_ACTIVE_ERROR).waitFor();
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Options of server 1");
	if (!(await dialog.isVisible())) throw new Error("the window closed on a refused save");
	const kept = await storedStream(api);
	if (kept.npmpro_servers?.length !== 2 || kept.npmpro_lb_down)
		throw new Error("the refused save changed the stream");
	await openMenu(page, dialog, 0);
	await popover(page).getByRole("switch", { name: DOWN_SWITCH }).click();
	await closeMenu(page);
	await dialog.getByText(NO_ACTIVE_ERROR).waitFor({ state: "detached" });
	await saveWindow(page, "Stream");
	assertFields(
		await storedStream(api),
		{ npmpro_servers: [], npmpro_lb_method: "round_robin", npmpro_lb_hash_key: "", npmpro_lb_down: false },
		"stream with one server",
	);
}

async function streamLoadBalancing(env) {
	const { page, api } = env.admin;
	try {
		await createStream(page);
		const dialog = await checkStream(page, api);
		await streamMethodRules(page, api, dialog);
		await streamPortReset(page);
		await streamListAndSearch(page);
		await streamViewerSees(env);
		await streamAloneDown(page, api);
	} finally {
		await cleanUp(api);
	}
}

export const serverFlows = [
	{ name: "load balancing", run: loadBalancing },
	{ name: "stream load balancing", run: streamLoadBalancing },
];
