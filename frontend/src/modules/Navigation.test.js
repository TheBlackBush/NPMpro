import assert from "node:assert/strict";
import { it } from "node:test";
import { monitoringLanding, visibleNavItems } from "./Navigation.js";

const admin = { roles: ["admin"], permissions: {}, monitoring: true, goaccess: true };
const ids = (user) => visibleNavItems(user).map((item) => item.id);

it("an admin sees every link in order", () => {
	assert.deepEqual(ids(admin), [
		"dashboard",
		"proxy-hosts",
		"redirection-hosts",
		"dead-hosts",
		"streams",
		"certificates",
		"access-lists",
		"monitoring",
		"settings",
	]);
});

it("a user with view on proxy hosts only sees the dashboard and proxy hosts", () => {
	const user = { roles: [], permissions: { proxyHosts: "view", streams: "hidden" }, monitoring: true };
	assert.deepEqual(ids(user), ["dashboard", "proxy-hosts"]);
});

it("no Monitoring link when monitoring and the live log are off", () => {
	assert.ok(!ids({ ...admin, monitoring: false, liveLog: false, goaccess: false }).includes("monitoring"));
});

it("live log alone keeps the Monitoring link, pointing at the page", () => {
	const item = visibleNavItems({ ...admin, monitoring: false, liveLog: true }).find((i) => i.id === "monitoring");
	assert.deepEqual([item.to, item.external], ["/monitoring", false]);
});

it("GoAccess without the live log flag gets no Monitoring link", () => {
	assert.ok(!ids({ ...admin, monitoring: false, liveLog: false, goaccess: true }).includes("monitoring"));
});

it("a non-admin never sees the Monitoring link", () => {
	const user = { roles: [], permissions: {}, monitoring: true, liveLog: true, goaccess: true };
	assert.ok(!ids(user).includes("monitoring"));
});

it("the landing is Traffic with monitoring on, else the Live log", () => {
	assert.equal(monitoringLanding({ monitoring: true, liveLog: true }), "/monitoring/traffic");
	assert.equal(monitoringLanding({ monitoring: false, liveLog: true }), "/monitoring/live");
	assert.equal(monitoringLanding({ monitoring: true }), "/monitoring/traffic");
});

it("monitoring on with GoAccess on: the Monitoring link opens the page, not GoAccess", () => {
	const item = visibleNavItems({ ...admin, monitoring: true, goaccess: true }).find((i) => i.id === "monitoring");
	assert.deepEqual([item.to, item.external], ["/monitoring", false]);
});

it("no user yet (loading) shows only the dashboard", () => {
	assert.deepEqual(ids(undefined), ["dashboard"]);
});
