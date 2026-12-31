// The takeover of an older installation (Settings, Backup and restore). This instance is in use, so its Settings must not
// offer one; the wizard itself runs with canned answers of the API: the upload, the preview with its
// switches, the database step with a test, opened files that have expired, a takeover that nginx refuses, the second
// try without the custom files, the result and its usernames, one of them refused at first. No request of the wizard
// reaches the backend.
import { withToast } from "./lib.js";

const CARD = "Take over nginx-proxy-manager";
// the count of the default site, not the sentence of the preview that names it too
const DEFAULT_SITE = /^Default site/u;
const kinds = ["proxy_hosts", "redirection_hosts", "dead_hosts", "streams", "certificates", "access_lists"];
const NONE = Object.fromEntries([...kinds, "dns_credentials", "users", "custom_nginx"].map((kind) => [kind, 0]));
const PREVIEW = {
	project: "npm",
	counts: { ...NONE, proxy_hosts: 1, users: 1, custom_nginx: 1, settings_default_site: 1 },
	items: {
		proxy_hosts: ["flow-old.example.com"],
		custom_nginx: ["http.conf"],
		settings_default_site: ["congratulations"],
	},
	users: [{ name: "Old", email: "old@example.com", is_admin: true, is_disabled: false, is_you: true }],
	notes: [
		{ code: "cache-assets", count: 1, names: ["flow-old.example.com"] },
		{ code: "certificate-renewal", count: 1, names: ["flow-cert"] },
	],
	server_refusals: [],
	skipped_links: 0,
};
const refusal = (id, code) => ({ error: { code, message: "refused", message_i18n: id } });
const RESULT = {
	counts: { proxy_hosts: 1, users: 1, settings_default_site: 1 },
	skipped_users: [{ email: "old@example.com" }],
	offline_hosts: [{ type: "proxy_host", id: 1, domain: "flow-old.example.com", error: "flow nginx error" }],
	locked_access_lists: [],
	runtime_failed: [],
	automatic_backup: "flow-auto.npmpro",
};

async function usedInstance({ admin }) {
	const { page } = admin;
	const answered = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/migration");
	await page.goto("/settings/backup");
	const { available, reasons } = await (await answered).json();
	if (available || !reasons.includes("users")) throw new Error(`the used instance answers ${reasons}`);
	await page.getByRole("heading", { name: "Stored backups" }).waitFor();
	const offers = page.getByText(CARD).or(page.getByRole("button", { name: "Take over…" }));
	// the page draws a card only after the answer: a second is enough to see one
	const offered = await offers
		.first()
		.waitFor({ timeout: 1000 })
		.then(
			() => true,
			() => false,
		);
	if (offered) throw new Error("a used instance offers the takeover");
}

async function wizard({ admin }) {
	const { page } = admin;
	const sent = [];
	const answer = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
	const applied = [
		answer(refusal("migration.error.session-expired", 410), 410),
		answer(refusal("backup.error.nginx-failed", 400), 400),
		answer(RESULT),
	];
	let dropped = 0;
	const routes = {
		"**/api/migration": answer({ available: true, reasons: [], folder: true, max_upload: 1000 }),
		"**/api/migration/upload": answer({ token: "flow-token", preview: PREVIEW }),
		"**/api/migration/folder": answer(refusal("migration.error.no-sqlite", 400), 400),
		"**/api/database": answer({ source: "default", engine: "sqlite", tables: [], move: null }),
		"**/api/database/test": answer({ error: { code: 400, message: "flow refused" } }, 400),
	};
	for (const [url, response] of Object.entries(routes)) {
		// biome-ignore lint/performance/noAwaitInLoops: a few short calls
		await page.route(url, (route) => route.fulfill(response));
	}
	// two users without a username: the result offers the ones of their addresses
	const users = ["one", "two"].map((name, index) => ({
		id: index + 2,
		name: `Flow ${name}`,
		email: `flow-${name}@example.com`,
		npmpro_username: null,
	}));
	await page.route("**/api/users", (route) => route.fulfill(answer(users)));
	// the first save of flow-one is refused: the name belongs to a user that the list did not hold yet
	const saves = [];
	let refuse = true;
	await page.route("**/api/users/*", (route) => {
		if (route.request().method() !== "PUT") return route.fallback();
		const id = Number(new URL(route.request().url()).pathname.split("/").pop());
		const body = route.request().postDataJSON();
		saves.push([id, body]);
		if (id === 2 && refuse) {
			refuse = false;
			users.push({ id: 4, name: "Flow other", email: "other@example.com", npmpro_username: "flow-one" });
			return route.fulfill(answer(refusal("error.username-in-use", 400), 400));
		}
		const user = users.find((other) => other.id === id);
		Object.assign(user, body);
		return route.fulfill(answer(user));
	});
	await page.route("**/api/migration/flow-token", (route) => {
		dropped += 1;
		return route.fulfill(answer(true));
	});
	await page.route("**/api/migration/flow-token/apply", (route) => {
		sent.push(route.request().postDataJSON());
		return route.fulfill(applied.shift());
	});
	try {
		await page.goto("/settings/backup");
		await page.getByRole("button", { name: "Take over…" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByText("docker run --rm --volumes-from npm:ro").waitFor();
		await dialog.getByRole("button", { name: "Use the mounted folder" }).waitFor();
		const file = { name: "npm-export.tar.gz", mimeType: "application/gzip", buffer: Buffer.alloc(1001) };
		await dialog.locator("input[type=file]").setInputFiles(file);
		await dialog.getByRole("alert").filter({ hasText: "too large" }).waitFor();
		await dialog.getByRole("button", { name: "Use the mounted folder" }).click();
		await dialog.getByRole("link", { name: "Open this guide in the wiki" }).waitFor();
		await dialog.locator("input[type=file]").setInputFiles({ ...file, buffer: Buffer.alloc(10) });
		await dialog.getByRole("heading", { name: "Needs your attention" }).waitFor();
		// the default site is a count only: its stored value is not a name
		await dialog.getByText(DEFAULT_SITE).waitFor();
		if ((await dialog.getByText("congratulations").count()) > 0)
			throw new Error("the preview shows the value of the default site");
		// a wrong file: Back drops the opened files and offers the choice again
		await dialog.getByRole("button", { name: "Back", exact: true }).click();
		await dialog.locator("input[type=file]").setInputFiles({ ...file, buffer: Buffer.alloc(10) });
		await dialog.getByText("Users").first().click();
		await dialog.getByText("Your account", { exact: true }).waitFor();
		await dialog.getByRole("switch", { name: "Users", exact: true }).click();
		await dialog.getByRole("button", { name: "Next", exact: true }).click();

		// a server needs a test that passes; SQLite needs none
		await dialog.getByRole("combobox").click();
		await page.getByRole("option", { name: "PostgreSQL" }).click();
		await dialog.locator("input[name=host]").fill("db.example.com");
		await dialog.getByRole("button", { name: "Test connection" }).click();
		await dialog.getByText("flow refused").waitFor();
		if ((await dialog.getByRole("button", { name: "Take over now" }).count()) > 0)
			throw new Error("the takeover starts without a passed test");
		await dialog.getByRole("combobox").click();
		await page.getByRole("option", { name: "SQLite" }).click();
		await dialog.getByRole("button", { name: "Take over now" }).click();

		// expired files: they are dropped and chosen again, with the switches back on
		await dialog.getByRole("button", { name: "Choose the files again" }).click();
		await dialog.locator("input[type=file]").setInputFiles({ ...file, buffer: Buffer.alloc(10) });
		await dialog.getByRole("button", { name: "Next", exact: true }).click();
		await dialog.getByRole("button", { name: "Take over now" }).click();

		await dialog.getByRole("button", { name: "Take over without them" }).click();
		await dialog.getByText("flow nginx error").waitFor();
		await dialog.getByText("flow-auto.npmpro").waitFor();
		await dialog.getByText("it became your account").waitFor();
		await dialog.getByText(DEFAULT_SITE).waitFor();
		if (dropped !== 2)
			throw new Error(`opened files were dropped ${dropped} times, not for Back and for the expired ones`);
		const wanted = [
			{ users: false, custom_nginx: true, confirm: true },
			{ users: true, custom_nginx: true, confirm: true },
			{ users: true, custom_nginx: false, confirm: true },
		];
		if (JSON.stringify(sent) !== JSON.stringify(wanted)) throw new Error(`the wizard sent ${JSON.stringify(sent)}`);
		// no username is chosen for the user
		const boxes = dialog.getByRole("checkbox");
		await dialog.getByRole("checkbox", { name: "flow-two" }).waitFor();
		if ((await boxes.count()) !== 2 || (await dialog.getByRole("checkbox", { checked: true }).count()) !== 0)
			throw new Error("the usernames are not offered unchecked");
		const save = dialog.getByRole("button", { name: "Save usernames" });
		if (!(await save.isDisabled())) throw new Error("usernames can be saved although none is chosen");
		await dialog.getByRole("checkbox", { name: "flow-one" }).click();
		await dialog.getByRole("checkbox", { name: "flow-two" }).click();
		await withToast(page, "User has been saved", () => save.click());
		// the refused row stays with its error although its name counts as taken now, the saved one leaves
		await dialog.getByText("This username is already in use").waitFor();
		await dialog.getByRole("checkbox", { name: "flow-two" }).waitFor({ state: "detached" });
		await dialog.getByRole("checkbox", { name: "flow-one", checked: true }).waitFor();
		await withToast(page, "User has been saved", () => save.click());
		await save.waitFor({ state: "detached" });
		// the button is gone: the focus is on the window's title
		await page.waitForFunction(() => document.activeElement?.closest("[role=dialog] h2") !== null);
		const names = [
			[2, "flow-one"],
			[3, "flow-two"],
			[2, "flow-one"],
		].map(([id, name]) => [id, { npmpro_username: name }]);
		if (JSON.stringify(saves) !== JSON.stringify(names)) throw new Error(`the saves were ${JSON.stringify(saves)}`);
		await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
		await dialog.waitFor({ state: "hidden" });
	} finally {
		await page.unrouteAll({ behavior: "wait" });
	}
}

// The move to a server whose request gets no answer: the next read of the database fails and the one after it does
// not know the move yet, then it has ended. Every answer is canned, so no database server is needed.
async function lostMove({ admin }) {
	const { page } = admin;
	const answer = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
	const inUse = (engine) => answer({ source: "default", engine, tables: [], move: null });
	const routes = {
		"**/api/migration": answer({ available: true, reasons: [], folder: true, max_upload: 1000 }),
		"**/api/migration/folder": answer({ token: "flow-token", preview: PREVIEW }),
		"**/api/migration/flow-token": answer(true),
		"**/api/migration/flow-token/apply": answer(RESULT),
		"**/api/database/test": answer({ ok: true, version: "17.0" }),
		"**/api/users": answer([{ id: 2, name: "Flow one", email: "flow-one@example.com", npmpro_username: null }]),
	};
	for (const [url, response] of Object.entries(routes)) {
		// biome-ignore lint/performance/noAwaitInLoops: a few short calls
		await page.route(url, (route) => route.fulfill(response));
	}
	let moves = 0;
	let reads = 0;
	await page.route("**/api/database/move", (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		moves += 1;
		return route.abort();
	});
	await page.route("**/api/database", (route) => {
		if (moves === 0) return route.fulfill(inUse("sqlite"));
		reads += 1;
		if (reads === 1) return route.abort();
		return route.fulfill(inUse(reads === 2 ? "sqlite" : "postgres"));
	});
	try {
		await page.goto("/settings/backup");
		await page.getByRole("button", { name: "Take over…" }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("button", { name: "Use the mounted folder" }).click();
		await dialog.getByRole("button", { name: "Next", exact: true }).click();
		await dialog.getByRole("combobox").click();
		await page.getByRole("option", { name: "PostgreSQL" }).click();
		await dialog.locator("input[name=host]").fill("db.example.com");
		await dialog.getByRole("button", { name: "Test connection" }).click();
		await dialog.getByRole("button", { name: "Take over now" }).click();
		await dialog.getByText("NPMpro now uses the PostgreSQL database.").waitFor();
		await dialog.getByRole("checkbox", { name: "flow-one" }).waitFor();
		if (moves !== 1 || reads < 3) throw new Error(`${moves} move requests and ${reads} reads after them`);
		await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
		await dialog.waitFor({ state: "hidden" });
	} finally {
		await page.unrouteAll({ behavior: "wait" });
	}
}

// The setup page with canned answers, in a session of its own: without the switch NPMpro opens after the account, with
// it the takeover is the second step of the same page, also while the backend does not answer.
async function setupPage({ admin, browser, base }) {
	const context = await browser.newContext({
		ignoreHTTPSErrors: true,
		locale: "en-US",
		baseURL: base,
		storageState: await admin.context.storageState(),
	});
	const page = await context.newPage();
	const answer = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
	const health = await admin.api("GET", "/");
	let exists = false;
	let away = false;
	let dropped = 0;
	const created = [];
	const folder = [answer(refusal("migration.error.nothing-found", 400), 400)];
	const routes = {
		"**/api/tokens": () => answer({ expires: new Date(Date.now() + 3_600_000).toISOString() }),
		"**/api/migration": () => answer({ available: true, reasons: [], folder: true, max_upload: 1000 }),
		"**/api/migration/folder": () => folder.shift() ?? answer({ token: "flow-token", preview: PREVIEW }),
		"**/api/migration/flow-token": () => {
			dropped += 1;
			return answer(true);
		},
		"**/api/migration/flow-token/apply": () => answer(RESULT),
		"**/api/database": () => answer({ source: "default", engine: "sqlite", tables: [], move: null }),
	};
	for (const [url, response] of Object.entries(routes)) {
		// biome-ignore lint/performance/noAwaitInLoops: a few short calls
		await page.route(url, (route) => route.fulfill(response()));
	}
	await page.route(
		(url) => url.pathname === "/api/",
		(route) => route.fulfill(away ? answer({}, 502) : answer({ ...health, setup: exists })),
	);
	await page.route("**/api/users/setup", (route) => {
		created.push(route.request().postDataJSON());
		exists = true;
		return route.fulfill(answer({ id: 1, email: "flow@example.com" }, 201));
	});
	const fill = async () => {
		await page.goto("/");
		await page.locator("#name").fill("Flow Setup");
		await page.locator("#email").fill("flow@example.com");
		await page.locator("#password").fill("flow-password");
	};
	const heading = (name) => page.getByRole("heading", { level: 2, name, exact: true });
	const dashboard = () => page.locator("main").getByRole("heading", { name: "Dashboard" }).first();
	const steps = page.getByRole("list", { name: "Setup steps" });
	const takeOver = page.getByRole("switch", { name: "Take over an old installation" });
	try {
		await fill();
		if ((await steps.count()) > 0 || (await takeOver.isChecked())) throw new Error("the takeover is on by itself");
		await page.getByRole("button", { name: "Create account", exact: true }).click();
		await dashboard().waitFor();

		exists = false;
		await fill();
		await takeOver.click();
		await steps.waitFor();
		await page.getByRole("button", { name: "Create account and continue" }).click();
		await heading("Your old installation").waitFor();
		if ((await page.getByRole("dialog").count()) > 0) throw new Error("the takeover opened in a window");
		await page.waitForFunction(() => document.activeElement?.textContent === "Your old installation");
		// the page also stays while the backend does not answer, as after the restart of a database move
		away = true;
		// the first failed check is repeated once, the third comes after the page has shown what it makes of them
		for (let failed = 0; failed < 3; failed += 1) {
			// biome-ignore lint/performance/noAwaitInLoops: one check after the other
			await page.waitForResponse((response) => response.status() === 502, { timeout: 25_000 });
		}
		await heading("Your old installation").waitFor({ timeout: 1000 });
		away = false;
		if ((await page.getByRole("button", { name: "Select language" }).count()) > 0)
			throw new Error("the language menu could reload the page during a takeover");
		// a refused folder: the error takes the focus
		await page.getByRole("button", { name: "Use the mounted folder" }).click();
		await page.getByRole("alert").filter({ hasText: "No older installation was found" }).waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "alert");
		await page.getByRole("button", { name: "Use the mounted folder" }).click();
		await heading("This is what comes over").waitFor();
		await page.getByRole("button", { name: "Skip", exact: true }).waitFor();
		await page.getByRole("button", { name: "Next", exact: true }).click();
		await heading("Where should the data go?").waitFor();
		await page.getByRole("button", { name: "Skip", exact: true }).waitFor();
		await page.getByRole("button", { name: "Take over now" }).click();
		await heading("The old installation was taken over.").waitFor();
		await page.getByText("flow-auto.npmpro").waitFor();
		await page.getByRole("button", { name: "Open NPMpro", exact: true }).click();
		await dashboard().waitFor();

		exists = false;
		await fill();
		await takeOver.click();
		await page.getByRole("button", { name: "Create account and continue" }).click();
		await page.getByRole("button", { name: "Skip and open NPMpro" }).waitFor();
		await page.getByRole("button", { name: "Use the mounted folder" }).click();
		await page.getByRole("button", { name: "Skip", exact: true }).click();
		await dashboard().waitFor();
		if (dropped !== 1) throw new Error(`Skip dropped the opened files ${dropped} times`);
		if (created.length !== 3 || created.some((user) => "take_over" in user))
			throw new Error(`the setup sent ${JSON.stringify(created.map(Object.keys))}`);
	} finally {
		await context.close();
	}
}

export const migrationFlows = [
	{ name: "takeover on the setup page", run: setupPage },
	{ name: "takeover on a used instance", run: usedInstance },
	{ name: "takeover wizard", run: wizard },
	{ name: "takeover move without an answer", run: lostMove },
];
