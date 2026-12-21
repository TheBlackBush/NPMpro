import { NAV_ITEMS } from "./Navigation.js";

const PRODUCT = "NPMpro";

/** The browser tab title: "<page> | NPMpro", or the product name alone for a route without a page name */
export function pageTitle(pageName) {
	return pageName ? `${pageName} | ${PRODUCT}` : PRODUCT;
}

/** The main nav item a path belongs to ("/" matches exactly, the others by prefix); undefined outside the menu */
export function navItemForPath(pathname) {
	return NAV_ITEMS.find(({ to }) => (to === "/" ? pathname === "/" : pathname.startsWith(to)));
}
