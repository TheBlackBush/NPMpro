import assert from "node:assert/strict";
import { it } from "node:test";
import cases from "../../../backend/test/fixtures/sign-in-name-cases.json" with { type: "json" };
import en from "../../translations/ui/en.json" with { type: "json" };
import * as checker from "./PasswordChecker.js";
import { createStrengthMeter, describeStrength, isSignInName, ownWords, tipOf } from "./PasswordStrength.js";

const feedback = (warning, ...suggestions) => ({ warning, suggestions });
const tip = (name) => `password-strength.tip.${name}`;

it("sign-in name: the shared cases", () => {
	for (const { name, password, email, username, refused } of cases) {
		assert.equal(isSignInName(password, { email, username }), refused, name);
	}
	assert.equal(isSignInName("password", {}), false);
	assert.equal(isSignInName("password"), false);
	assert.equal(isSignInName(undefined, { email: "a@example.com" }), false);
});

it("score to word and bars", () => {
	const of = (score) => {
		const { strength, bars, labelId } = describeStrength({ score, feedback: feedback(null) });
		return [strength, bars, en[labelId]];
	};
	assert.deepEqual([0, 1, 2, 3, 4].map(of), [
		["weak", 1, "Weak"],
		["weak", 1, "Weak"],
		["fair", 2, "Fair"],
		["good", 3, "Good"],
		["strong", 4, "Strong"],
	]);
});

it("one tip from the warning, then from the suggestions, otherwise longer", () => {
	const groups = {
		common: ["topTen", "topHundred", "common", "similarToCommon"],
		personal: ["userInputs"],
		keys: ["straightRow", "keyPattern", "sequences"],
		repeat: ["simpleRepeat", "extendedRepeat"],
		date: ["dates", "recentYears"],
		longer: ["wordByItself", "namesByThemselves", "commonNames", "somethingNew", null],
	};
	for (const [name, warnings] of Object.entries(groups)) {
		for (const warning of warnings) {
			assert.equal(tipOf(1, feedback(warning, "anotherWord")), tip(name), String(warning));
		}
		assert.ok(en[tip(name)], `a text for ${name}`);
	}
	const suggested = {
		longerKeyboardPattern: "keys",
		sequences: "keys",
		repeated: "repeat",
		dates: "date",
		recentYears: "date",
		associatedYears: "date",
		useWords: "longer",
	};
	for (const [suggestion, name] of Object.entries(suggested)) {
		assert.equal(tipOf(2, feedback(null, "anotherWord", suggestion)), tip(name), suggestion);
	}
	assert.equal(tipOf(3, feedback("common", "dates")), null);
	assert.equal(tipOf(4, feedback(null)), null);
});

it("own words: whole and in parts, the name without spaces and the product, each once", () => {
	assert.deepEqual(ownWords({ email: " jane.doe@example.com ", username: "operator-7", name: "Jane Doe" }), [
		"jane.doe@example.com",
		"jane.doe",
		"operator-7",
		"Jane Doe",
		"JaneDoe",
		"Jane",
		"Doe",
		"operator",
		"npmpro",
	]);
	// parts under 3 characters are left out; letters of any script, with their marks, stay together
	assert.deepEqual(ownWords({ name: "Bo de Łukasz-Жанна Zoe\u0301" }), [
		"Bo de Łukasz-Жанна Zoe\u0301",
		"Bode\u0141ukasz-ЖаннаZoe\u0301",
		"Łukasz",
		"Жанна",
		"Zoe\u0301",
		"npmpro",
	]);
	assert.deepEqual(ownWords(), ["npmpro"]);
	assert.deepEqual(ownWords({ email: "jane", username: null, name: "" }), ["jane", "npmpro"]);
});

it("the checker: a password built from the account's words is weak or fair, with the personal tip", () => {
	const built = [
		[{ name: "Jane Doe" }, "janedoe1990"],
		[{ name: "Jonathan Blackwood" }, "blackwood1"],
		[{ email: "m.vandenberg@example.com" }, "Vandenberg!1"],
		[{ username: "harbor_ops" }, "harbor2024"],
		[{}, "npmpro123"],
	];
	for (const [account, password] of built) {
		const { strength, tipId } = describeStrength(checker.check(password, ownWords(account)));
		assert.ok(["weak", "fair"].includes(strength), `${password}: ${strength}`);
		assert.equal(tipId, tip("personal"), password);
	}
});

it("the checker: a password with one of the account's words is fair at most, with the personal tip", () => {
	const account = { email: "jane.doe@example.com", username: "operator-7", name: "Jane Doe" };
	const of = (password, who = account) => describeStrength(checker.check(password, ownWords(who)));
	const passwords = ["npmpro-admin-2027", "janedoe-admin", "J4ne-orbits-tractor-42", "Blue-tractor-operator-42!"];
	for (const password of passwords) {
		assert.ok(checker.check(password, ownWords(account)).score >= 3, password);
		const { strength, bars, tipId } = of(password);
		assert.deepEqual([strength, bars, tipId], ["fair", 2, tip("personal")], password);
	}
	// a weak one stays weak
	assert.equal(of("npmpro123").strength, "weak");
	// inside another word, or too short to tell
	assert.equal(of("blue-channel-orbits-42", { name: "Ann Li" }).strength, "strong");
	assert.equal(of("Blue-tractor-orbits-42-quietly!", { username: "or" }).strength, "strong");
});

it("the checker: the account's words leave an unrelated good password its score", () => {
	const account = { email: "jane.doe@example.com", username: "operator-7", name: "Jane Doe" };
	for (const password of ["correct horse battery staple", "vT9#qL2m!xR4", "marble-otter-lantern"]) {
		assert.equal(checker.check(password, ownWords(account)).score, checker.check(password, []).score, password);
	}
});

it("the checker: advice from the library, long input included", () => {
	const words = ownWords({ email: "jane.doe@example.com" });
	const of = (password) => describeStrength(checker.check(password, words));
	assert.equal(of("password").strength, "weak");
	assert.equal(of("password").tipId, tip("common"));
	assert.equal(of("jane.doe2027").tipId, tip("personal"));
	assert.equal(of("correct horse battery staple").strength, "strong");
	assert.equal(of("aB3$".repeat(64)).strength, "weak");
});

// a load that is answered by hand
const deferred = () => {
	let resolve;
	let reject;
	const promise = new Promise((ok, fail) => {
		resolve = ok;
		reject = fail;
	});
	return { promise, resolve, reject };
};
const settle = () => new Promise((done) => setImmediate(done));
const scored = (password) => ({ score: password.length > 8 ? 4 : 0, feedback: feedback(null) });

it("the meter: loads at the first character and drops the result for older text", async () => {
	const library = deferred();
	let loads = 0;
	const measure = createStrengthMeter(() => {
		loads += 1;
		return library.promise;
	});
	const shown = [];
	const show = (result) => shown.push(result?.strength ?? null);
	measure("", [], show);
	assert.equal(loads, 0);
	measure("a", [], show);
	measure("a long password", [], show);
	library.resolve({ check: scored });
	await settle();
	assert.equal(loads, 1);
	assert.deepEqual(shown, [null, "strong"]);
	// emptied before the answer: nothing comes back for the old text
	measure("b", [], show);
	measure("", [], show);
	await settle();
	assert.deepEqual(shown, [null, "strong", null]);
});

it("the meter: a library that does not load or throws shows nothing", async () => {
	const shown = [];
	const show = (result) => shown.push(result);
	createStrengthMeter(() => Promise.reject(new Error("offline")))("a", [], show);
	createStrengthMeter(() =>
		Promise.resolve({
			check: () => {
				throw new Error("broken");
			},
		}),
	)("a", [], show);
	await settle();
	assert.deepEqual(shown, [null, null]);
});
