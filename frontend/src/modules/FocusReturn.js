import { focusBack } from "./InputModality.js";

// Where keyboard focus goes back to after a row action or a window, when the element that had it is gone.
//
// A row's action menu button carries data-row-actions="<key>" (for instance proxy-host-12), and the row's edit (or
// view) button next to it data-row-edit="<key>". The row may re-render, move after a re-sort or exist twice (the
// phone and the desktop copy, one hidden), so the button is found again by its key: the first visible match. A
// control that may itself go away (a bar that is gone once its last item is done) names another one:
// data-focus-return="<key>" on it, data-focus-target="<key>" on the control to fall back to.
// The list page heading (data-list-heading, tabIndex -1) is the last fallback.

const ROW_ACTIONS_ATTR = "data-row-actions";
const ROW_EDIT_ATTR = "data-row-edit";
const FOCUS_RETURN_ATTR = "data-focus-return";
const FOCUS_TARGET_ATTR = "data-focus-target";
const LIST_HEADING_SELECTOR = "[data-list-heading]";

// CSS.escape exists in every supported browser; the fallback only serves the unit tests
const escapeValue = (value) =>
	globalThis.CSS?.escape ? globalThis.CSS.escape(value) : value.replace(/["\\]/gu, "\\$&");

/** The selector of the row action buttons with this key (the edit buttons with attr = ROW_EDIT_ATTR) */
function rowActionsSelector(key, attr = ROW_ACTIONS_ATTR) {
	return `[${attr}="${escapeValue(key)}"]`;
}

function isVisible(element) {
	return element.checkVisibility?.() ?? element.offsetParent !== null;
}

// a Radix dialog or sheet during its exit animation (not a closed trigger or menu)
const CLOSED_WINDOW = '[role="dialog"][data-state="closed"], [data-slot$="-content"][data-state="closed"]';

/**
 * True when nothing useful has focus: the focused element was removed or moved so the browser fell back to the body,
 * or WebKit still reports an element of a window that has already closed (stale activeElement).
 */
function focusLost(doc) {
	const active = doc.activeElement;
	return !active || active === doc.body || Boolean(active.closest?.(CLOSED_WINDOW));
}

// older presses are not the opener of a window opened by something else (a timer, a route)
const PRESS_MAX_AGE = 2000;

/**
 * The element a window should give focus back to. Safari (and Firefox on macOS) do not focus a button on click, so
 * document.activeElement is the body when a window opens from a click. The last pressed control (lastPressed) is the
 * opener then, when it is still in the page and was pressed less than PRESS_MAX_AGE ago.
 */
function pickOpener(doc, lastPressed, now = Date.now()) {
	const active = doc.activeElement;
	if (active && active !== doc.body) return active;
	return lastPressed?.element?.isConnected && now - lastPressed.at < PRESS_MAX_AGE ? lastPressed.element : active;
}

const PRESSABLE = 'button, a[href], [role="button"], [role="menuitem"], [tabindex]';

/**
 * Starts remembering the control that was pressed last (capture phase, so no handler can hide it); returns a reader
 * of { element, at }
 */
function trackPressed(doc) {
	let last = null;
	doc.addEventListener(
		"pointerdown",
		(event) => {
			const element = event.target?.closest?.(PRESSABLE);
			last = element ? { element, at: Date.now() } : null;
		},
		true,
	);
	return () => last;
}

/** The first visible row action button with this key, or null (the edit button with attr = ROW_EDIT_ATTR) */
function findRowActions(doc, key, attr = ROW_ACTIONS_ATTR) {
	if (!key) return null;
	for (const element of doc.querySelectorAll(rowActionsSelector(key, attr))) {
		if (isVisible(element)) return element;
	}
	return null;
}

/**
 * Where focus returns to after a window closes: the element that had focus when it opened if it is still in the
 * page, else the visible twin of that row action button, else the control it names as its fallback, else the list
 * page heading (null if there is none).
 */
function returnTarget(doc, captured) {
	const usable = captured && captured !== doc.body;
	if (usable && captured.isConnected) return captured;
	const twin = usable
		? (findRowActions(doc, captured.getAttribute?.(ROW_ACTIONS_ATTR)) ??
			findRowActions(doc, captured.getAttribute?.(ROW_EDIT_ATTR), ROW_EDIT_ATTR) ??
			findRowActions(doc, captured.getAttribute?.(FOCUS_RETURN_ATTR), FOCUS_TARGET_ATTR))
		: null;
	return twin ?? doc.querySelector(LIST_HEADING_SELECTOR);
}

/** Runs fn after the next paint and after the timers queued so far (Radix and query updates use setTimeout 0) */
function afterPaint(fn) {
	requestAnimationFrame(() => setTimeout(fn, 0));
}

/**
 * After a row action settles: if focus fell to the body, put it on the row's action button again (attr: ROW_EDIT_ATTR
 * for the edit button)
 */
function restoreRowFocus(key, attr = ROW_ACTIONS_ATTR) {
	afterPaint(() => {
		if (focusLost(document)) findRowActions(document, key, attr)?.focus();
	});
}

/**
 * How to give the focus back to this element. The list heading is only where the focus goes when no control has it, so
 * the page does not scroll up to it.
 */
const focusOptions = (element) => (element?.matches?.(LIST_HEADING_SELECTOR) ? { preventScroll: true } : undefined);

/** After a window closed: if focus fell to the body, put it on returnTarget(captured) */
function restoreWindowFocus(captured) {
	afterPaint(() => {
		if (!focusLost(document)) return;
		const target = returnTarget(document, captured);
		focusBack(target, focusOptions(target));
	});
}

export {
	FOCUS_TARGET_ATTR,
	findRowActions,
	focusLost,
	focusOptions,
	pickOpener,
	ROW_EDIT_ATTR,
	restoreRowFocus,
	restoreWindowFocus,
	returnTarget,
	rowActionsSelector,
	trackPressed,
};
