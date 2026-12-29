import { visibleNavItems } from "./Navigation.js";
import { isAdmin } from "./Permissions.js";

const SPACES = /\s+/u;

/**
 * What the command palette offers: the pages the user may open, then (admins) every Settings section, Users and
 * Audit Log among them
 *
 * @param   {Object|undefined} user
 * @param   {Array<{ id: string, labelKey: string }>} settingsSections
 */
export function paletteGroups(user, settingsSections) {
	const admin = Boolean(user && isAdmin(user.roles));
	const nav = visibleNavItems(user);
	// a quick way to the GoAccess report, next to the Monitoring page (where it is also the last tab); skipped when a
	// menu item already points there
	const goaccess =
		user?.goaccess && !nav.some((i) => i.to === "/goaccess")
			? [{ id: "goaccess", to: "/goaccess", labelKey: "goaccess", external: true }]
			: [];
	const pages = { id: "pages", items: [...nav, ...goaccess] };
	if (!admin) return [pages];
	const settings = {
		id: "settings",
		items: settingsSections.map((s) => ({
			id: s.id,
			to: `/settings/${s.id}`,
			labelKey: s.labelKey,
			external: false,
		})),
	};
	return [pages, settings];
}

/**
 * Ctrl+K, or Cmd+K on a Mac. The physical key counts too: on a Cyrillic or other non-Latin layout Ctrl+K reports
 * another character. Browser autofill dispatches keydown events without key and code.
 */
export const isPaletteShortcut = (event) =>
	(event.key?.toLowerCase() === "k" || event.code === "KeyK") &&
	Boolean(event.ctrlKey || event.metaKey) &&
	!event.altKey &&
	!event.shiftKey;

/**
 * The pages and Settings sections for the text typed: every word must be in the label or in the English id,
 * in the order of paletteGroups. Nothing typed keeps them all.
 *
 * @param   {Array<{ id: string, items: Object[] }>} groups
 * @param   {string} query
 * @param   {(item: Object) => string} labelOf
 */
export function matchingGroups(groups, query, labelOf) {
	const words = query.toLowerCase().split(SPACES).filter(Boolean);
	if (words.length === 0) return groups;
	const matches = (item) => {
		const text = `${labelOf(item)} ${item.id}`.toLowerCase();
		return words.every((word) => text.includes(word));
	};
	return groups
		.map((group) => ({ ...group, items: group.items.filter(matches) }))
		.filter((group) => group.items.length > 0);
}

const OPEN_WINDOW = [
	...["dialog-content", "sheet-content", "alert-dialog-content"].map(
		(slot) => `[data-slot="${slot}"][data-state="open"]`,
	),
	// the phone navigation: the sidebar's sheet (components/ui/sidebar.jsx); the desktop sidebar has no data-mobile
	'[data-slot="sidebar"][data-mobile="true"][data-state="open"]',
].join(", ");

/**
 * Whether a window, a help sheet or a question is open. The search stays closed then: a result would replace the
 * window's own object (there is one window per type) or leave it open over another page. Menus and popovers do not count.
 */
export const windowIsOpen = (doc) => doc.querySelector(OPEN_WINDOW) !== null;
