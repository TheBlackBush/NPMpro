import assert from "node:assert/strict";
import { it } from "node:test";
import { navItemForPath, pageTitle } from "./PageTitle.js";

it("a page name is followed by the product name", () => {
	assert.equal(pageTitle("Proxy Hosts"), "Proxy Hosts | NPMpro");
});

it("a translated name is used as given", () => {
	assert.equal(pageTitle("Proxy-Hosts"), "Proxy-Hosts | NPMpro");
});

it("a route without a name is the product name alone", () => {
	assert.equal(pageTitle(undefined), "NPMpro");
	assert.equal(pageTitle(""), "NPMpro");
});

it("the nav item of a path matches by prefix, the dashboard only exactly", () => {
	assert.equal(navItemForPath("/")?.id, "dashboard");
	assert.equal(navItemForPath("/nginx/proxy")?.id, "proxy-hosts");
	assert.equal(navItemForPath("/certificates/dns-credentials")?.id, "certificates");
	assert.equal(navItemForPath("/settings/users")?.id, "settings");
	assert.equal(navItemForPath("/nope"), undefined);
});
