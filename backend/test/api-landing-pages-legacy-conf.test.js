import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

let api;
let admin;
const MY_BAN = "<html>my own ban page</html>";

before(async () => {
	// an install from before Settings, CrowdSec: no settings rows, the old crowdsec.conf points the ban page elsewhere
	api = await startApi({
		files: {
			"/etc/ban.html.original": "<html>stock ban page</html>",
			"/etc/captcha.html.original": "<html>stock captcha</html>",
			"/data/crowdsec/crowdsec.conf": "ENABLED=false\nBAN_TEMPLATE_PATH=/data/crowdsec/mine/ban.html\n",
			"/data/crowdsec/mine/ban.html": MY_BAN,
		},
	});
	admin = await api.admin();
});
after(() => api?.stop());

it("without settings rows the ban page path of the old crowdsec.conf is imported as the custom page", async () => {
	const res = await admin.get("/settings/landing-pages");
	assert.equal(res.status, 200);
	assert.deepEqual(res.body.pages.ban, { choice: "custom", html: MY_BAN });
	assert.equal(await api.read("/data/public/pages/global/ban.html"), MY_BAN);
});
