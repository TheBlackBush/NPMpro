// The top menu, the tabs of a page and the tabs of a window: the underline grows under the pointer and under the keyboard
// focus and goes away again; the open one keeps it.
const lineOf = (page, selector, wanted) =>
	page.waitForFunction(
		([query, scale]) => {
			const link = [...document.querySelectorAll(query)].find((element) => element.offsetParent);
			const line = link && getComputedStyle(link, "::after");
			// "none" as content: there is no underline at all
			return (
				line &&
				line.content !== "none" &&
				line.opacity === "1" &&
				Number.parseFloat(line.scale.replace("none", "1")) === scale
			);
		},
		[selector, wanted],
	);
const underline = (page, path, wanted) => lineOf(page, `nav a[href="${path}"]`, wanted);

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

async function tabUnderline({ admin: { page } }) {
	await page.goto("/certificates");
	await underline(page, "/certificates/dns-credentials", 0);
	await page.locator('nav a[href="/certificates/dns-credentials"]').hover();
	await underline(page, "/certificates/dns-credentials", 1);
	await page.locator("h1").first().hover();
	await underline(page, "/certificates/dns-credentials", 0);
	await page.goto("/certificates/dns-credentials");
	await page.locator("h1").first().hover();
	await underline(page, "/certificates/dns-credentials", 1);

	await page.goto("/nginx/proxy");
	await page.locator("main").getByRole("button", { name: "Add Proxy Host" }).first().click();
	const tabs = page.locator('[role="dialog"] [role="tab"]');
	const [open, other] = [0, 1].map((index) => `[role="dialog"] [role="tab"]:nth-of-type(${index + 1})`);
	await page.locator('[role="dialog"] h2').first().hover();
	await lineOf(page, open, 1);
	await lineOf(page, other, 0);
	await tabs.nth(1).hover();
	await lineOf(page, other, 1);
	await page.keyboard.press("Escape");
}

export const menuFlows = [
	{ name: "menu underline", run: menuUnderline },
	{ name: "tab underline", run: tabUnderline },
];
