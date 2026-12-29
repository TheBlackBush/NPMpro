// The top menu: the underline of a page grows under the pointer and under the keyboard focus and goes away again; the
// open page keeps it.
const underline = (page, path, wanted) =>
	page.waitForFunction(
		([href, scale]) => {
			const link = [...document.querySelectorAll(`nav a[href="${href}"]`)].find((element) => element.offsetParent);
			const line = link && getComputedStyle(link, "::after");
			// "none" as content: there is no underline at all
			return line && line.content !== "none" && Number.parseFloat(line.scale.replace("none", "1")) === scale;
		},
		[path, wanted],
	);

async function menuUnderline({ admin: { page } }) {
	await page.goto("/nginx/proxy");
	await page.locator("h1").first().hover();
	await underline(page, "/nginx/proxy", 1);
	await underline(page, "/nginx/stream", 0);
	const link = page.locator('nav a[href="/nginx/stream"]').filter({ visible: true });
	await link.hover();
	await underline(page, "/nginx/stream", 1);
	await underline(page, "/nginx/proxy", 1);
	await page.locator("h1").first().hover();
	await underline(page, "/nginx/stream", 0);
	// focus moved by the keyboard, as :focus-visible asks for
	await page.locator('nav a[href="/nginx/404"]').filter({ visible: true }).focus();
	await page.keyboard.press("Shift");
	await link.focus();
	await underline(page, "/nginx/stream", 1);
	await page.evaluate(() => document.activeElement.blur());
	await underline(page, "/nginx/stream", 0);
}

export const menuFlows = [{ name: "menu underline", run: menuUnderline }];
