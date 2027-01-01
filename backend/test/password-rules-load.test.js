import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { it } from "node:test";

// The strength library is loaded only when a password is judged, and a load that fails stops nothing.

const asked = [];
registerHooks({
	resolve: (specifier, context, nextResolve) => {
		if (specifier.startsWith("@zxcvbn-ts/")) {
			asked.push(specifier);
			throw new Error("not installed");
		}
		return nextResolve(specifier, context);
	},
});

// imported only now: a static import would load the module, and any library it imports itself, before the hook is on
const { isSignInName, isWeak, needsChange } = await import("../lib/password-rules.js");

it("the sign-in name rule does not load the library", () => {
	assert.equal(isSignInName("password", { email: "jane.doe@example.com" }), false);
	assert.deepEqual(asked, []);
});

it("without the library nothing is weak, and a sign-in name still needs a change", async () => {
	assert.equal(await isWeak("password", {}), false);
	assert.notDeepEqual(asked, []);
	assert.equal(await needsChange("password", {}), false);
	assert.equal(await needsChange("jane.doe", { email: "jane.doe@example.com" }), true);
});
