// Allowed Proxy Hosts: an administrator gives a user one host of another owner in the permissions window; the user sees
// that host and not the other one, saves it with the owner's access list and certificate, and loses it again.
import {
	addDomain,
	cleanUp,
	openTab,
	rowAction,
	rowGone,
	rowOf,
	rowShows,
	saveWindow,
	saveWindowSent,
	signIn,
	uploadCertificate,
	VIEWER_EMAIL,
	windowClosed,
	withToast,
} from "./lib.js";

const SHARED = "flow-shared.example.com";
const OWN = "flow-own-host.example.com";
const OTHER = "flow-not-shared.example.com";
const LIST = "flow-owner-list";
const CERTIFICATE = "flow-owner-certificate";
const FIELD = "#allowedProxyHosts";
const LEVELS = { visibility: "user", proxy_hosts: "manage", access_lists: "view", certificates: "view" };

const openPermissions = async (page) => {
	await page.goto("/settings/users");
	await rowAction(page, "Flow Viewer", "Permissions");
	await page.locator(FIELD).waitFor();
};

const savePermissions = (page) =>
	withToast(page, "User has been updated", () =>
		page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click(),
	);

const storedIds = async (api, id) =>
	(await api("GET", `/users/${id}?expand=permissions`)).permissions.meta.proxy_host_ids;

const CLONE = "flow-clone.example.com";

/**
 * Gives the viewer the levels of LEVELS (created items only, proxy hosts managed), runs the flow with the viewer's
 * row and removes the flow data afterwards, also when restoring the viewer's own levels fails
 */
async function asCreatedItemsOnly(api, run) {
	const viewer = (await api("GET", "/users")).find((row) => row.email === VIEWER_EMAIL);
	const before = (await api("GET", `/users/${viewer.id}?expand=permissions`)).permissions;
	try {
		await api("PUT", `/users/${viewer.id}/permissions`, LEVELS);
		await run(viewer);
	} finally {
		try {
			const { visibility, proxy_hosts, redirection_hosts, dead_hosts, streams, access_lists, certificates } =
				before;
			const levels = {
				visibility,
				proxy_hosts,
				redirection_hosts,
				dead_hosts,
				streams,
				access_lists,
				certificates,
			};
			await api("PUT", `/users/${viewer.id}/permissions`, levels);
		} catch (error) {
			console.error(`restoring the viewer failed: ${String(error.message).split("\n")[0]}`);
		}
		await cleanUp(api);
	}
}

async function allowedProxyHosts({ browser, base, admin, viewerPassword }) {
	const { page, api } = admin;
	await asCreatedItemsOnly(api, (viewer) =>
		allowedProxyHostsOf({ browser, base, page, api, viewer, viewerPassword }),
	);
}

async function allowedProxyHostsOf({ browser, base, page, api, viewer, viewerPassword }) {
	let user;
	try {
		const certificate = await uploadCertificate(api, CERTIFICATE);
		const list = await api("POST", "/nginx/access-lists", {
			name: LIST,
			clients: [{ address: "10.0.0.0/8", directive: "allow" }],
		});
		const target = { forward_scheme: "http", forward_host: "10.0.0.1", forward_port: 8080 };
		const shared = await api("POST", "/nginx/proxy-hosts", {
			...target,
			domain_names: [SHARED],
			certificate_id: certificate.id,
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [list.id],
		});
		await api("POST", "/nginx/proxy-hosts", { ...target, domain_names: [OTHER] });
		await openPermissions(page);
		const dialog = page.getByRole("dialog");
		// the field is there only while it has an effect
		await dialog.getByText("All Items", { exact: true }).click();
		await page.locator(FIELD).waitFor({ state: "detached" });
		await dialog.getByText("Created Items Only", { exact: true }).click();
		await page.locator(FIELD).fill("flow-shared");
		await page.getByRole("option", { name: SHARED, exact: true }).click();
		await page.locator(FIELD).press("Escape");
		await dialog.locator("[data-slot=combobox-chips]").getByText(SHARED, { exact: true }).waitFor();
		await savePermissions(page);
		await windowClosed(page);
		if (JSON.stringify(await storedIds(api, viewer.id)) !== JSON.stringify([shared.id]))
			throw new Error("the list was not saved");

		user = await signIn(browser, base, VIEWER_EMAIL, viewerPassword, { width: 390, height: 844 });
		await user.page.goto("/nginx/proxy");
		// the list as it is, no search: only the allowed host is in it, in the page and in the API
		await rowOf(user.page, SHARED).first().waitFor();
		if ((await user.page.getByText(OTHER).count()) > 0) throw new Error("a host outside the list shows");
		const reachable = (await user.api("GET", "/nginx/proxy-hosts")).map((row) => row.id);
		if (JSON.stringify(reachable) !== JSON.stringify([shared.id])) throw new Error("the API lists another host");
		await user.page.setViewportSize({ width: 1440, height: 900 });
		await rowShows(user.page, SHARED, "Online");
		await rowAction(user.page, SHARED, "Edit");
		const edit = user.page.getByRole("dialog");
		await edit.getByText(LIST, { exact: true }).first().waitFor();
		await openTab(edit, "tls");
		await edit.getByText(CERTIFICATE).first().waitFor();
		await openTab(edit, "details");
		await edit.locator("input[name=npmproDescription]").fill("flow by the user");
		await saveWindow(user.page, "Proxy Host");
		const saved = await api("GET", `/nginx/proxy-hosts/${shared.id}`);
		if (saved.npmpro_description !== "flow by the user") throw new Error("the user's save was not stored");
		if (saved.certificate_id !== certificate.id || saved.access_lists[0]?.id !== list.id)
			throw new Error("the user's save lost the owner's certificate or access list");

		// a clone takes neither: the owner's certificate and list are not the user's to use
		await rowAction(user.page, SHARED, "Clone");
		await openTab(edit, "tls");
		await edit.getByRole("combobox", { name: "TLS Certificate" }).filter({ hasText: "None" }).first().waitFor();
		await openTab(edit, "details");
		await edit.getByRole("combobox", { name: "Access List" }).first().filter({ hasText: "Custom" }).waitFor();
		if ((await edit.getByText(LIST).count()) > 0) throw new Error("the clone carries the owner's access list");
		// no list and no public choice yet: the window refuses the save
		await addDomain(edit, CLONE);
		await edit.getByRole("button", { name: "Save", exact: true }).click();
		await edit.getByText("This is required").first().waitFor();
		// another choice makes it savable without the owner's objects
		await edit.getByRole("combobox", { name: "Access List" }).first().click();
		await user.page.getByRole("option", { name: "Publicly Accessible" }).click();
		const sent = await saveWindowSent(user.page, "Proxy Host", "/nginx/proxy-hosts");
		if (sent.certificate_id || (sent.npmpro_access_list_ids ?? []).length > 0)
			throw new Error("the clone was sent with the owner's certificate or access list");
		const clone = (await api("GET", "/nginx/proxy-hosts")).find((row) =>
			row.domain_names.includes(CLONE),
		);
		if (!clone) throw new Error("the clone was not stored");
		if (clone.certificate_id || (clone.access_lists ?? []).length > 0)
			throw new Error("the stored clone has the owner's certificate or access list");

		await openPermissions(page);
		await dialog.getByRole("button", { name: `Remove ${SHARED}`, exact: true }).click();
		await savePermissions(page);
		await windowClosed(page);
		await user.page.reload();
		await rowGone(user.page, SHARED);
		if (user.errors.length > 0) throw new Error(`page error: ${user.errors[0]}`);
	} finally {
		await user?.context.close();
	}
}

// An owner who sees only created items opens a host of theirs that carries another user's access list: the list shows
// with its mark, a changed description saves, and the list stays.
async function ownHostWithForeignList({ browser, base, admin, viewerPassword }) {
	const { api } = admin;
	await asCreatedItemsOnly(api, () => ownHostWithForeignListOf({ browser, base, api, viewerPassword }));
}

async function ownHostWithForeignListOf({ browser, base, api, viewerPassword }) {
	let user;
	try {
		const list = await api("POST", "/nginx/access-lists", {
			name: LIST,
			clients: [{ address: "10.0.0.0/8", directive: "allow" }],
		});
		user = await signIn(browser, base, VIEWER_EMAIL, viewerPassword, { width: 1440, height: 900 });
		const own = await user.api("POST", "/nginx/proxy-hosts", {
			forward_scheme: "http",
			forward_host: "10.0.0.1",
			forward_port: 8080,
			domain_names: [OWN],
		});
		// the administrator puts a list of theirs on the host of the user
		await api("PUT", `/nginx/proxy-hosts/${own.id}`, {
			npmpro_access_list_type: "custom",
			npmpro_access_list_ids: [list.id],
		});
		await user.page.goto("/nginx/proxy");
		await rowAction(user.page, OWN, "Edit");
		const edit = user.page.getByRole("dialog");
		await edit.getByText(LIST, { exact: true }).first().waitFor();
		// the mark is in the list of choices of that row
		await edit.getByRole("combobox").filter({ hasText: LIST }).click();
		await user.page.getByText("Belongs to another user", { exact: true }).first().waitFor();
		await user.page.keyboard.press("Escape");
		await edit.locator("input[name=npmproDescription]").fill("flow own host");
		await saveWindow(user.page, "Proxy Host");
		const saved = await api("GET", `/nginx/proxy-hosts/${own.id}`);
		if (saved.npmpro_description !== "flow own host") throw new Error("the owner's save was not stored");
		if (saved.access_lists[0]?.id !== list.id) throw new Error("the owner's save dropped the other user's list");
		if (user.errors.length > 0) throw new Error(`page error: ${user.errors[0]}`);
	} finally {
		await user?.context.close();
	}
}

export const allowedHostFlows = [
	{ name: "allowed proxy hosts", run: allowedProxyHosts },
	{ name: "own host with another user's list", run: ownHostWithForeignList },
];
