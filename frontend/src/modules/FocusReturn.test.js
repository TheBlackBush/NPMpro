import assert from "node:assert/strict";
import { it } from "node:test";
import {
	findRowActions,
	focusLost,
	focusOptions,
	pickOpener,
	restoreWindowFocus,
	returnTarget,
	rowActionsSelector,
} from "./FocusReturn.js";

const element = ({ connected = true, visible = true, key, attr = "data-row-actions" } = {}) => ({
	isConnected: connected,
	checkVisibility: () => visible,
	getAttribute: (name) => (name === attr ? (key ?? null) : null),
	focus() {},
});

const fakeDoc = ({ active, buttons = [], heading = null } = {}) => {
	const body = { isBody: true };
	return {
		body,
		activeElement: active === "body" ? body : active,
		querySelectorAll: (selector) =>
			buttons.filter((button) =>
				["data-row-actions", "data-row-edit", "data-focus-target"].some(
					(attr) =>
						button.getAttribute(attr) !== null &&
						selector === rowActionsSelector(button.getAttribute(attr), attr),
				),
			),
		querySelector: (selector) => (selector === "[data-list-heading]" ? heading : null),
	};
};

it("sees lost focus when the body or nothing has it", () => {
	assert.equal(focusLost(fakeDoc({ active: "body" })), true);
	assert.equal(focusLost(fakeDoc({ active: null })), true);
	assert.equal(focusLost(fakeDoc({ active: element() })), false);
});

it("quotes the key in the selector", () => {
	assert.equal(rowActionsSelector("proxy-host-12"), '[data-row-actions="proxy-host-12"]');
	assert.equal(rowActionsSelector('a"b'), '[data-row-actions="a\\"b"]');
});

it("finds the first visible row action button with the key", () => {
	const hidden = element({ key: "proxy-host-1", visible: false });
	const shown = element({ key: "proxy-host-1" });
	const other = element({ key: "proxy-host-2" });
	const doc = fakeDoc({ buttons: [hidden, other, shown] });
	assert.equal(findRowActions(doc, "proxy-host-1"), shown);
	assert.equal(findRowActions(doc, "proxy-host-3"), null);
	assert.equal(findRowActions(doc, null), null);
});

it("returns to the captured element while it is in the page", () => {
	const captured = element({ key: "proxy-host-1" });
	const twin = element({ key: "proxy-host-1" });
	assert.equal(returnTarget(fakeDoc({ buttons: [twin] }), captured), captured);
});

it("returns to the visible twin when the captured button was replaced", () => {
	const captured = element({ key: "proxy-host-1", connected: false });
	const hiddenTwin = element({ key: "proxy-host-1", visible: false });
	const twin = element({ key: "proxy-host-1" });
	const heading = element();
	assert.equal(returnTarget(fakeDoc({ buttons: [hiddenTwin, twin], heading }), captured), twin);
});

it("finds the row's edit button by its own attribute", () => {
	const menu = element({ key: "proxy-host-1" });
	const edit = element({ key: "proxy-host-1", attr: "data-row-edit" });
	const doc = fakeDoc({ buttons: [menu, edit] });
	assert.equal(findRowActions(doc, "proxy-host-1", "data-row-edit"), edit);
	assert.equal(findRowActions(doc, "proxy-host-1"), menu);
	assert.equal(rowActionsSelector("x-1", "data-row-edit"), '[data-row-edit="x-1"]');
});

it("returns to the visible twin of a replaced edit button", () => {
	const captured = element({ key: "proxy-host-1", attr: "data-row-edit", connected: false });
	const menuTwin = element({ key: "proxy-host-1" });
	const twin = element({ key: "proxy-host-1", attr: "data-row-edit" });
	assert.equal(returnTarget(fakeDoc({ buttons: [menuTwin, twin] }), captured), twin);
});

it("falls back to the list heading when the row is gone or nothing was captured", () => {
	const heading = element();
	const gone = element({ key: "proxy-host-1", connected: false });
	const doc = fakeDoc({ heading });
	assert.equal(returnTarget(doc, gone), heading);
	assert.equal(returnTarget(doc, null), heading);
	assert.equal(returnTarget(doc, doc.body), heading);
	assert.equal(returnTarget(fakeDoc(), gone), null);
	// a captured element without a row key that left the page
	assert.equal(returnTarget(doc, element({ connected: false })), heading);
});

it("sees a stale activeElement inside a closed window as lost focus", () => {
	const stale = { closest: (selector) => (selector.includes('[role="dialog"][data-state="closed"]') ? {} : null) };
	assert.equal(focusLost(fakeDoc({ active: stale })), true);
});

it("takes the last pressed control as the opener when Safari left the body focused", () => {
	const pressed = { element: element(), at: 1000 };
	assert.equal(pickOpener(fakeDoc({ active: "body" }), pressed, 1500), pressed.element);
	assert.equal(
		pickOpener(fakeDoc({ active: "body" }), { element: element({ connected: false }), at: 1000 }, 1500).isBody,
		true,
	);
	assert.equal(pickOpener(fakeDoc({ active: "body" }), pressed, 4000).isBody, true);
	const focused = element();
	assert.equal(pickOpener(fakeDoc({ active: focused }), pressed, 1500), focused);
});

it("falls back to the control a gone opener names, before the list heading", () => {
	const captured = element({ key: "ddns-add", attr: "data-focus-return", connected: false });
	const hiddenTarget = element({ key: "ddns-add", attr: "data-focus-target", visible: false });
	const target = element({ key: "ddns-add", attr: "data-focus-target" });
	const heading = element();
	assert.equal(returnTarget(fakeDoc({ buttons: [hiddenTarget, target], heading }), captured), target);
	assert.equal(returnTarget(fakeDoc({ heading }), captured), heading);
	assert.equal(findRowActions(fakeDoc({ buttons: [target] }), "ddns-add", "data-focus-target"), target);
});

// runs restoreWindowFocus on a page where nothing has the focus, and waits for the paint and the timer it waits for
const restored = async ({ captured, heading }) => {
	const body = {};
	const before = { document: globalThis.document, requestAnimationFrame: globalThis.requestAnimationFrame };
	globalThis.document = {
		body,
		activeElement: body,
		querySelectorAll: () => [],
		querySelector: () => heading,
		addEventListener() {},
		removeEventListener() {},
	};
	globalThis.requestAnimationFrame = (fn) => fn();
	try {
		restoreWindowFocus(captured ?? body);
		await new Promise((resolve) => setTimeout(resolve, 0));
	} finally {
		Object.assign(globalThis, before);
	}
};

const focusable = ({ listHeading = false } = {}) => {
	const calls = [];
	return {
		calls,
		isConnected: true,
		getAttribute: () => null,
		matches: (selector) => listHeading && selector === "[data-list-heading]",
		setAttribute() {},
		addEventListener() {},
		focus: (options) => calls.push(options),
	};
};

it("keeps the scroll position when the focus only falls back to the list heading", async () => {
	const heading = focusable({ listHeading: true });
	await restored({ heading });
	assert.deepEqual(heading.calls, [{ preventScroll: true }]);
});

it("keeps it too when that heading still had the focus from an earlier fallback", async () => {
	const heading = focusable({ listHeading: true });
	await restored({ captured: heading, heading });
	assert.deepEqual(heading.calls, [{ preventScroll: true }]);
});

it("scrolls to a real opener as before", async () => {
	const captured = focusable();
	await restored({ captured, heading: focusable({ listHeading: true }) });
	assert.deepEqual(captured.calls, [undefined]);
});

it("asks for no scrolling for the list heading only", () => {
	assert.deepEqual(focusOptions(focusable({ listHeading: true })), { preventScroll: true });
	assert.equal(focusOptions(focusable()), undefined);
	assert.equal(focusOptions(null), undefined);
});
