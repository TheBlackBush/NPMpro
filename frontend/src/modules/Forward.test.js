import assert from "node:assert/strict";
import it from "node:test";
import { forwardSummary, moreServersLabel } from "./Forward.js";

it("forwardSummary joins the scheme, host, port and path", () => {
	assert.equal(
		forwardSummary({ forwardScheme: "http", forwardHost: "app.local/api", forwardPort: 8080 }),
		"http://app.local:8080/api",
	);
});

it("forwardSummary keeps a path destination as it is", () => {
	assert.equal(forwardSummary({ forwardScheme: "path", forwardHost: "/var/www/site" }), "/var/www/site");
});

it("forwardSummary is empty without a host or with the empty scheme", () => {
	assert.equal(forwardSummary({ forwardScheme: "http", forwardHost: "" }), "");
	assert.equal(forwardSummary({ forwardScheme: "empty", forwardHost: "app.local" }), "");
});

it("moreServersLabel is null without extra servers", () => {
	assert.equal(moreServersLabel({ npmproServers: [] }), null);
	assert.equal(moreServersLabel({}), null);
});

it("moreServersLabel counts the extra servers", () => {
	assert.deepEqual(moreServersLabel({ npmproServers: [{ host: "b" }, { host: "c" }] }), { text: "+2", count: 2 });
});
