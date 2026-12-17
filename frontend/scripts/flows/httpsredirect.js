// Redirect all HTTP to HTTPS (item 55): switched on in Settings, Network, every host window with a certificate and
// Force HTTPS off says so beside Force HTTPS, also for a user who cannot open the settings and without a page reload;
// switched off, the note is gone. The flow creates its data as flow-https... and puts the setting back, also when a
// step fails.
import {
	cleanUp,
	openFromMenu,
	openTab,
	rowAction,
	signIn,
	uploadCertificate,
	VIEWER_EMAIL,
	windowClosed,
	windowTitled,
	withToast,
} from "./lib.js";

const NOTE = "All HTTP visits are redirected to HTTPS (Settings, Network).";
const NETWORK = "/settings/runtime/network";
const SWITCH = "#runtime-redirectHttp";
// shorter than the 15 seconds between two health checks of the page, so that a missing refresh after the save shows
const NOTE_WAIT = { timeout: 4000 };
const HOSTS = [
	["Proxy Host", "/nginx/proxy", "/nginx/proxy-hosts", "flow-https-proxy.example.com"],
	["Redirection Host", "/nginx/redirection", "/nginx/redirection-hosts", "flow-https-redirect.example.com"],
	["404 Host", "/nginx/404", "/nginx/dead-hosts", "flow-https-dead.example.com"],
];
const FIELDS = {
	"/nginx/proxy-hosts": { forward_scheme: "http", forward_host: "10.0.0.5", forward_port: 80 },
	"/nginx/redirection-hosts": {
		forward_scheme: "https",
		forward_domain_name: "to.example.com",
		forward_http_code: 301,
	},
	"/nginx/dead-hosts": {},
};

async function closeWindow(page) {
	await page.keyboard.press("Escape");
	await windowClosed(page);
}

// the note in the window of a host that is open on its TLS tab
async function expectNote(dialog, shown) {
	await openTab(dialog, "tls");
	const force = dialog.locator("#sslForced");
	await force.waitFor();
	const note = dialog.getByText(NOTE, { exact: true });
	await note.waitFor({ ...NOTE_WAIT, state: shown ? "visible" : "detached" });
}

async function setRedirect(page, on) {
	await page.goto("/settings/network");
	const control = page.locator(SWITCH);
	await control.waitFor();
	await control.setChecked(on);
	await withToast(page, "Setting has been saved", () =>
		page.getByRole("button", { name: "Save", exact: true }).filter({ visible: true }).first().click(),
	);
}

async function httpsRedirect({ admin, browser, base, viewerPassword }) {
	const { page, api } = admin;
	const dialog = page.getByRole("dialog");
	const { redirect_http: saved, locked } = await api("GET", NETWORK);
	if (locked.includes("redirect_http")) throw new Error("REDIRECT_HTTP_TO_HTTPS is set on the instance");
	try {
		if (saved) await api("PUT", NETWORK, { redirect_http: false });
		const certificate = await uploadCertificate(api, "flow-https");
		for (const [, , path, name] of HOSTS) {
			// biome-ignore lint/performance/noAwaitInLoops: one host after the other
			await api("POST", path, {
				domain_names: [name],
				...FIELDS[path],
				certificate_id: certificate.id,
				ssl_forced: false,
			});
		}
		await page.goto("/nginx/proxy");
		await rowAction(page, HOSTS[0][3], "Edit");
		await expectNote(dialog, false);
		await closeWindow(page);

		await setRedirect(page, true);
		for (const [object, href, , name] of HOSTS) {
			// through the menu: the page is not reloaded, so the note comes from the refreshed health check
			// biome-ignore lint/performance/noAwaitInLoops: one window after the other
			await openFromMenu(page, href);
			await rowAction(page, name, "Edit");
			await windowTitled(page, `Edit ${object}`);
			await expectNote(dialog, true);
			// Force HTTPS on: the host's own redirect, no note; back off without saving
			await dialog.locator("#sslForced").check();
			await dialog.getByText(NOTE, { exact: true }).waitFor({ state: "detached" });
			await dialog.locator("#sslForced").uncheck();
			await dialog.getByText(NOTE, { exact: true }).waitFor();
			await closeWindow(page);
		}

		const viewer = await signIn(browser, base, VIEWER_EMAIL, viewerPassword);
		try {
			await viewer.page.goto("/nginx/proxy");
			await rowAction(viewer.page, HOSTS[0][3], "View");
			await expectNote(viewer.page.getByRole("dialog"), true);
			if (viewer.errors.length > 0) throw new Error(`page error for the viewer: ${viewer.errors[0]}`);
		} finally {
			await viewer.context.close();
		}

		await setRedirect(page, false);
		await openFromMenu(page, HOSTS[0][1]);
		await rowAction(page, HOSTS[0][3], "Edit");
		await expectNote(dialog, false);
		await closeWindow(page);
		console.log("https redirect: the note in three host windows and for a viewer, gone when switched off");
	} finally {
		await api("PUT", NETWORK, { redirect_http: saved }).catch((error) => console.error(error.message));
		await cleanUp(api);
	}
}

export const httpsRedirectFlows = [{ name: "https redirect", run: httpsRedirect }];
