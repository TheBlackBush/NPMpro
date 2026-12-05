// The shadowed notes of PR 3 (item 44): on an instance where no environment variable stands over a saved value, no
// Settings card shows the note "A saved value is hidden by ..." and the Environment page's list of locked settings
// has no "saved value hidden" badge. Each page must have loaded (its heading is on screen), so a blank page cannot pass.
const NOTE = /A saved value is hidden by/u;
const SECTIONS = [
	["network", "Network"],
	["notifications", "Notifications"],
	["advanced", "Advanced"],
	["monitoring", "Logs & monitoring"],
	["crowdsec", "CrowdSec"],
	["geoip", "GeoIP"],
	["authentication", "Authentication"],
	["environment", "Environment"],
];

async function shadowedNotes({ admin }) {
	const { page } = admin;
	for (const [id, title] of SECTIONS) {
		// biome-ignore lint/performance/noAwaitInLoops: one page after the other
		await page.goto(`/settings/${id}`);
		await page.getByRole("heading", { name: title, exact: true }).first().waitFor();
		// a section draws its cards (the Environment page its list) only once its settings are read
		await page
			.locator(id === "environment" ? "tbody tr" : "[data-card-info]")
			.first()
			.waitFor();
		const notes = await page.getByText(NOTE).count();
		if (notes > 0) throw new Error(`Settings, ${id}: ${notes} shadowed note(s) on an instance with none`);
		const marked = await page.locator("[data-shadowed-note]").count();
		if (marked > 0) throw new Error(`Settings, ${id}: ${marked} shadowed note element(s) on an instance with none`);
		if (id === "environment") {
			const badges = await page.locator("[data-shadowed]").count();
			if (badges > 0) throw new Error(`the Environment list shows ${badges} "saved value hidden" badge(s)`);
			if ((await page.getByText("saved value hidden", { exact: true }).count()) > 0) {
				throw new Error('the Environment list shows "saved value hidden"');
			}
		}
	}
	console.log(
		"shadowed notes: no note on the Settings pages and no badge on the Environment page of a clean instance",
	);
}

export const shadowedFlows = [{ name: "shadowed notes", run: shadowedNotes }];
