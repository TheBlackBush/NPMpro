// The advice under a new password, in the signed-in user's Account window (never saved: the admin keeps the password)
// and in Set password for a user the flow creates: no bar for an empty field, one at the first character, weak to
// strong with a tip that goes, the sign-in name refused at the field, a weak password accepted.
import { cleanUp, PASSWORD_EMAIL, rowAction, rowShows, windowClosed, withToast } from "./lib.js";

const REFUSED = "The password cannot be the email address, the part before the @ or the username";
const NAME = "Flow Password";
const WEAK = "password";
const STRONG = "Blue-tractor-orbits-42-quietly!";
const COMMON_TIP = "This is a common password.";

// the bar of the field, and its word and tip (the screen reader region repeats them later)
async function strengthIs(dialog, strength, word, tip) {
	const bar = dialog.locator(`[data-testid="password-strength"][data-strength="${strength}"]`);
	await bar.getByText(`Password strength: ${word}`, { exact: true }).waitFor();
	if (tip) await bar.getByText(tip, { exact: true }).waitFor();
	else if ((await bar.locator("p").count()) !== 1) throw new Error(`a tip shows for a ${strength} password`);
}

async function typeAndJudge(dialog, field) {
	const bar = dialog.getByTestId("password-strength");
	if ((await bar.count()) > 0) throw new Error("a bar shows for an empty field");
	await field.pressSequentially("p");
	await bar.waitFor();
	await field.fill(WEAK);
	await strengthIs(dialog, "weak", "Weak", COMMON_TIP);
	await field.fill(STRONG);
	await strengthIs(dialog, "strong", "Strong", null);
	await field.fill("");
	await bar.waitFor({ state: "detached" });
}

async function ownPassword({ page }) {
	const sent = [];
	const listen = (request) => {
		if (request.method() === "PUT" && request.url().endsWith("/auth")) sent.push(request.url());
	};
	page.on("request", listen);
	try {
		await page.goto("/");
		await page
			.locator("header")
			.getByRole("button", { name: "Open user menu" })
			.locator("visible=true")
			.first()
			.click();
		await page.getByRole("menuitem", { name: "Account", exact: true }).click();
		const dialog = page.getByRole("dialog");
		await dialog.locator("[data-account-tab=password]").click();
		const part = dialog.locator("[data-account-part=password]");
		const field = part.locator('input[name="new"]');
		await typeAndJudge(part, field);
		// the current password stays empty, so nothing can be saved
		await field.fill("ADMIN@example.com");
		await part.getByRole("button", { name: "Change Password", exact: true }).click();
		await part.getByText(REFUSED, { exact: true }).waitFor();
		await field.fill("");
		await page.keyboard.press("Escape");
		await windowClosed(page);
		if (sent.length > 0) throw new Error("the Account window sent a password");
	} finally {
		page.off("request", listen);
	}
}

async function setPassword({ page, api }) {
	await api("POST", "/users", { name: NAME, email: PASSWORD_EMAIL, roles: [], is_disabled: false });
	await page.goto("/settings/users");
	await rowShows(page, NAME, PASSWORD_EMAIL);
	await rowAction(page, NAME, "Set Password");
	const dialog = page.getByRole("dialog");
	const field = dialog.locator('input[name="new"]');
	const save = dialog.getByRole("button", { name: "Save", exact: true });
	await typeAndJudge(dialog, field);
	// the part of the user's address before the @, in capitals
	await field.fill(PASSWORD_EMAIL.split("@")[0].toUpperCase());
	await save.click();
	await dialog.getByText(REFUSED, { exact: true }).waitFor();
	await field.fill(WEAK);
	await strengthIs(dialog, "weak", "Weak", COMMON_TIP);
	await dialog.getByText(REFUSED, { exact: true }).waitFor({ state: "detached" });
	await withToast(page, "User has been updated", () => save.click());
	await windowClosed(page);
}

async function passwordStrength({ admin }) {
	await cleanUp(admin.api);
	try {
		await ownPassword(admin);
		await setPassword(admin);
	} finally {
		await cleanUp(admin.api);
	}
}

export const passwordFlows = [{ name: "password strength", run: passwordStrength }];
