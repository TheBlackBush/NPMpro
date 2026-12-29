import assert from "node:assert/strict";
import { it } from "node:test";
import { isPaletteShortcut, matchingGroups, paletteGroups, windowIsOpen } from "./CommandPalette.js";

const sections = [
	{ id: "landing-pages", labelKey: "settings.landing-pages" },
	{ id: "nginx", labelKey: "settings.nginx" },
	{ id: "users", labelKey: "users" },
	{ id: "audit-log", labelKey: "auditlogs" },
];
const admin = { roles: ["admin"], permissions: {}, monitoring: true };

it("an admin gets the pages and every Settings section, Users and Audit Log among them", () => {
	const [pages, settings] = paletteGroups(admin, sections);
	assert.equal(pages.id, "pages");
	assert.ok(!pages.items.some((i) => i.to === "/users"));
	assert.ok(!pages.items.some((i) => i.to === "/audit-log"));
	assert.deepEqual(
		settings.items.map((i) => i.to),
		["/settings/landing-pages", "/settings/nginx", "/settings/users", "/settings/audit-log"],
	);
});

const goaccessEntry = (user) => paletteGroups(user, sections)[0].items.find((i) => i.id === "goaccess");

it("GoAccess gets its own entry next to the Monitoring page", () => {
	const entry = goaccessEntry({ ...admin, monitoring: true, goaccess: true });
	assert.deepEqual([entry.to, entry.external], ["/goaccess", true]);
});

it("with monitoring off the GoAccess entry stays, and no Monitoring item points at /goaccess", () => {
	const user = { ...admin, monitoring: false, liveLog: true, goaccess: true };
	const items = paletteGroups(user, sections)[0].items;
	assert.equal(items.filter((i) => i.to === "/goaccess").length, 1);
	assert.equal(items.find((i) => i.id === "monitoring").to, "/monitoring");
});

it("no GoAccess entry when GoAccess is off", () => {
	assert.equal(goaccessEntry({ ...admin, goaccess: false }), undefined);
	assert.equal(goaccessEntry(admin), undefined);
});

it("a limited user gets no Settings group and no Users or Audit Log", () => {
	const groups = paletteGroups({ roles: [], permissions: { proxyHosts: "view" } }, sections);
	assert.deepEqual(
		groups.map((g) => g.id),
		["pages"],
	);
	assert.ok(!groups[0].items.some((i) => i.to === "/users"));
});

it("Ctrl+K and Cmd+K open the palette, plain K does not", () => {
	assert.equal(isPaletteShortcut({ key: "k", ctrlKey: true, metaKey: false }), true);
	assert.equal(isPaletteShortcut({ key: "K", ctrlKey: false, metaKey: true }), true);
	assert.equal(isPaletteShortcut({ key: "k", ctrlKey: false, metaKey: false }), false);
});

it("Ctrl+K works on a non-Latin layout, where the key is not a k", () => {
	assert.equal(isPaletteShortcut({ key: "л", code: "KeyK", ctrlKey: true, metaKey: false }), true);
});

it("an event without key and code (browser autofill) is not the shortcut and does not throw", () => {
	assert.equal(isPaletteShortcut({ key: undefined, code: undefined, ctrlKey: true }), false);
});

it("Ctrl+Shift+K and Ctrl+Alt+K are not the shortcut", () => {
	assert.equal(isPaletteShortcut({ key: "K", code: "KeyK", ctrlKey: true, shiftKey: true }), false);
	assert.equal(isPaletteShortcut({ key: "k", code: "KeyK", ctrlKey: true, altKey: true }), false);
});

const LABELS = { "landing-pages": "Landing pages", nginx: "Nginx", users: "Benutzer", "audit-log": "Audit Log" };
const shown = (query) =>
	matchingGroups(paletteGroups(admin, sections), query, (item) => LABELS[item.id] ?? item.id).map((group) => [
		group.id,
		group.items.map((item) => item.id),
	]);

it("nothing typed keeps every page and section, also with only spaces", () => {
	const groups = paletteGroups(admin, sections);
	assert.equal(
		matchingGroups(groups, "", () => ""),
		groups,
	);
	assert.equal(
		matchingGroups(groups, "  ", () => ""),
		groups,
	);
});

it("a page matches when every word is in its label or its English id, a group without a match goes", () => {
	assert.deepEqual(shown("HOSTS"), [["pages", ["proxy-hosts", "redirection-hosts", "dead-hosts"]]]);
	assert.deepEqual(shown(" log audit "), [["settings", ["audit-log"]]]);
	assert.deepEqual(shown("benutz"), [["settings", ["users"]]]);
	assert.deepEqual(shown("users"), [["settings", ["users"]]]);
});

it("the letters of a host name spread over a label are no match, so Enter opens the host", () => {
	// "nas" is in "Landing pages" only letter by letter
	assert.deepEqual(shown("nas"), []);
});

it("the search stays closed over an open window, not over a menu or a window that closes", () => {
	const docWith = (slot, state) => ({
		querySelector: (selector) =>
			selector.split(", ").includes(`[data-slot="${slot}"][data-state="${state}"]`) ? {} : null,
	});
	for (const slot of ["dialog-content", "sheet-content", "alert-dialog-content"]) {
		assert.equal(windowIsOpen(docWith(slot, "open")), true);
		assert.equal(windowIsOpen(docWith(slot, "closed")), false);
	}
	assert.equal(windowIsOpen(docWith("popover-content", "open")), false);
});

it("the phone navigation sheet counts as an open window, the desktop sidebar and a closed sheet do not", () => {
	// an element matches a selector when every [name="value"] of the compound selector is one of its attributes
	const matches = (attrs, compound) =>
		[...compound.matchAll(/\[(?<name>[\w-]+)="(?<value>[^"]*)"\]/gu)].every(
			({ groups: { name, value } }) => attrs[name] === value,
		);
	const docWith = (...elements) => ({
		querySelector: (selector) =>
			selector.split(", ").some((compound) => elements.some((attrs) => matches(attrs, compound))) ? {} : null,
	});
	const phoneSheet = { "data-slot": "sidebar", "data-mobile": "true", "data-state": "open" };
	assert.equal(windowIsOpen(docWith(phoneSheet)), true);
	assert.equal(windowIsOpen(docWith({ ...phoneSheet, "data-state": "closed" })), false);
	assert.equal(
		windowIsOpen(docWith({ "data-slot": "sidebar", "data-state": "expanded", "data-side": "left" })),
		false,
	);
	assert.equal(windowIsOpen(docWith({ "data-slot": "sidebar", "data-state": "collapsed" })), false);
});
