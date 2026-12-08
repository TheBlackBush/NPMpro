// Settings navigation and the OIDC hints. Moving between sections must not leave the user in the middle of the next
// one: after scrolling down and clicking the Users link, the section heading is on screen below the sticky header.
// The Authentication section names what OIDC still needs and shows the callback URL of a typed Redirect domain before
// anything is saved. Nothing is saved: the typed domain is cleared again.
const HEADER_PX = 56;
const CALLBACK = "https://flow-oidc.example.com:8443/api/oidc/callback";

async function sectionJump({ admin }) {
	const { page } = admin;
	await page.goto("/settings/environment");
	await page.locator("[data-settings-content] h2").first().waitFor();
	// a long section, so there is something to scroll
	await page.locator("tbody tr").first().waitFor();
	await page.evaluate(() => window.scrollTo(0, 800));
	const before = await page.evaluate(() => window.scrollY);
	if (before < 300) throw new Error(`the Environment page did not scroll (scrollY ${before})`);
	// the desktop nav is sticky: its Users link is reachable without scrolling back
	const link = page.locator("nav a[href='/settings/users']");
	const linkTop = (await link.boundingBox()).y;
	if (linkTop < 0) throw new Error(`the Users link is off screen after scrolling (top ${linkTop})`);
	await link.click();
	const heading = page.locator("[data-settings-content] h2").filter({ hasText: /^Users$/u });
	await heading.first().waitFor();
	await page.locator("tbody tr").first().waitFor();
	const { top, bottom, height } = await heading.first().evaluate((el) => {
		const rect = el.getBoundingClientRect();
		return { top: rect.top, bottom: rect.bottom, height: window.innerHeight };
	});
	if (top < HEADER_PX || bottom > height) {
		throw new Error(`the Users heading is not on screen below the header (top ${top}, bottom ${bottom})`);
	}
	console.log(`settings jump: the Users heading is on screen at ${Math.round(top)}px after scrolling ${before}px`);
}

async function oidcHints({ admin }) {
	const { page } = admin;
	await page.goto("/settings/authentication");
	const domain = page.locator("#oidc-redirectDomain");
	await domain.waitFor();
	if ((await domain.inputValue()) !== "") throw new Error("the instance has a saved Redirect domain");
	const status = page.getByRole("status").filter({ hasText: "OIDC is not configured" });
	await status.first().waitFor();
	if (!(await status.first().innerText()).includes("Redirect domain")) {
		throw new Error(`the status line does not name the Redirect domain: ${await status.first().innerText()}`);
	}
	if ((await domain.getAttribute("placeholder")) !== "npm.example.com")
		throw new Error("no placeholder on the domain");
	const callback = page.locator("#oidc-callbackUrl");
	if ((await callback.inputValue()) !== "") throw new Error("the Callback URL is not empty");
	if (!(await callback.getAttribute("placeholder"))?.includes("Redirect domain")) {
		throw new Error("the empty Callback URL has no placeholder naming the Redirect domain");
	}
	await domain.fill("flow-oidc.example.com:8443");
	await page.waitForFunction((expected) => document.querySelector("#oidc-callbackUrl").value === expected, CALLBACK);
	// back to the saved value, so no unsaved-changes question stays open
	await domain.fill("");
	await page.waitForFunction(() => document.querySelector("#oidc-callbackUrl").value === "");
	console.log("oidc hints: the status line names the Redirect domain, the Callback URL follows what is typed");
}

export const settingsJumpFlows = [
	{ name: "settings section jump", run: sectionJump },
	{ name: "oidc hints", run: oidcHints },
];
