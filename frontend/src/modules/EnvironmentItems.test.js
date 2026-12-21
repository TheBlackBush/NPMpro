import assert from "node:assert/strict";
import { it } from "node:test";
import { environmentCell } from "./EnvironmentItems.js";

it("shows a secret as set or not set, never its value", () => {
	assert.deepEqual(environmentCell({ name: "COOKIE_SECRET", secret: true, set: true }), {
		kind: "secret",
		textId: "settings.environment.secret.set",
		firstStartOnly: false,
	});
	assert.deepEqual(environmentCell({ name: "COOKIE_SECRET", secret: true, set: false, value: "x" }), {
		kind: "secret",
		textId: "settings.environment.secret.unset",
		firstStartOnly: false,
	});
});

it("shows a value, or empty when there is none", () => {
	assert.deepEqual(environmentCell({ name: "TZ", value: "UTC" }), {
		kind: "value",
		value: "UTC",
		firstStartOnly: false,
	});
	assert.deepEqual(environmentCell({ name: "TZ", value: "" }), {
		kind: "empty",
		textId: "settings.environment.empty",
		firstStartOnly: false,
	});
	assert.equal(environmentCell({ name: "INITIAL_ADMIN_EMAIL" }).kind, "empty");
});

it("flags an item used on the first start only, for every kind", () => {
	assert.equal(environmentCell({ value: "a@b.c", firstStartOnly: true }).firstStartOnly, true);
	assert.equal(environmentCell({ secret: true, set: true, firstStartOnly: true }).firstStartOnly, true);
	assert.equal(environmentCell({ value: "", firstStartOnly: true }).firstStartOnly, true);
	assert.equal(environmentCell({ value: "x", firstStartOnly: false }).firstStartOnly, false);
});
