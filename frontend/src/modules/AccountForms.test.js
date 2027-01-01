import assert from "node:assert/strict";
import { it } from "node:test";
import { createIntl } from "react-intl";
import cases from "../../../backend/test/fixtures/username-cases.json" with { type: "json" };
import en from "../../translations/ui/en.json" with { type: "json" };
import {
	CODE_VALUES,
	changePasswordValidate,
	codeComplete,
	codeModeChanges,
	codeOf,
	mfaCodeValidate,
	normalizeBackupCode,
	pastedCodeValue,
	resetPasswordValidate,
	setPasswordValidate,
	setupRequest,
	setupValidate,
	signInNameValidate,
	userMatches,
	userValidate,
} from "./AccountForms.js";
import { createValidations } from "./ValidationRules.js";

const rules = createValidations(createIntl({ locale: "en", messages: en }));

it("change password: the same errors as the Formik fields and validate", () => {
	const validate = changePasswordValidate(rules);
	assert.deepEqual(validate({ current: "", new: "", confirm: "" }), {
		current: "This is required",
		new: "This is required",
		confirm: "This is required",
	});
	assert.deepEqual(validate({ current: "x", new: "short", confirm: "short" }), {
		new: "Minimum length is 8 characters",
		confirm: "Minimum length is 8 characters",
	});
	// the form's own rule wins over the repeat's length rule
	assert.deepEqual(validate({ current: "x", new: "long enough", confirm: "abc" }), {
		confirm: "Passwords must match",
	});
	assert.deepEqual(validate({ current: "x", new: "long enough", confirm: "long enough" }), {});
	// untrimmed: eight spaces are a valid password
	assert.deepEqual(validate({ current: " ", new: "        ", confirm: "        " }), {});
});

it("reset password: the rules of change password without the current password", () => {
	const validate = resetPasswordValidate(rules);
	assert.deepEqual(validate({ new: "", confirm: "" }), { new: "This is required", confirm: "This is required" });
	assert.deepEqual(validate({ new: "short", confirm: "short" }), {
		new: "Minimum length is 8 characters",
		confirm: "Minimum length is 8 characters",
	});
	assert.deepEqual(validate({ new: "long enough", confirm: "abc" }), { confirm: "Passwords must match" });
	assert.deepEqual(validate({ new: "        ", confirm: "        " }), {});
});

it("set password: eight characters or more", () => {
	const validate = setPasswordValidate(rules);
	assert.deepEqual(validate({ new: "" }), { new: "This is required" });
	assert.deepEqual(validate({ new: "1234567" }), { new: "Minimum length is 8 characters" });
	assert.deepEqual(validate({ new: "12345678" }), {});
});

it("two-factor codes: the six digits of the app; turning it off also takes a backup code", () => {
	for (const step of ["setup", "verify", "disable"]) {
		const validate = mfaCodeValidate(rules, step);
		assert.deepEqual(validate({ ...CODE_VALUES }), { code: "This is required" });
		assert.deepEqual(validate({ ...CODE_VALUES, code: "12345" }), { code: "Enter the 6-digit code" });
		assert.deepEqual(validate({ ...CODE_VALUES, code: "12a456" }), { code: "Enter the 6-digit code" });
		assert.deepEqual(validate({ ...CODE_VALUES, code: "123456" }), {});
	}
	const disable = mfaCodeValidate(rules, "disable");
	const backup = (backupCode) => disable({ ...CODE_VALUES, useBackup: true, backupCode });
	assert.deepEqual(backup(""), { backupCode: "This is required" });
	assert.deepEqual(backup("ABCD123"), { backupCode: "Enter the 8 letters and digits of a backup code" });
	assert.deepEqual(backup("ABCD12345"), { backupCode: "Enter the 8 letters and digits of a backup code" });
	assert.deepEqual(backup("abcd-1234"), {});
	assert.deepEqual(backup(" 7k3m 9q2z "), {});
	// setup and renewal take no backup code, whatever the switch says
	assert.deepEqual(mfaCodeValidate(rules, "verify")({ ...CODE_VALUES, useBackup: true, backupCode: "ABCD1234" }), {
		code: "This is required",
	});
});

it("two-factor codes: the code sent, when it is complete, and the switch to a backup code", () => {
	assert.equal(normalizeBackupCode(" ab cd-12 34 "), "ABCD1234");
	assert.equal(normalizeBackupCode(undefined), "");
	assert.equal(codeOf({ ...CODE_VALUES, code: "123456" }), "123456");
	assert.equal(codeOf({ code: "123456", backupCode: "abcd-1234", useBackup: true }), "ABCD1234");
	assert.equal(codeComplete({ ...CODE_VALUES, code: "12345" }), false);
	assert.equal(codeComplete({ ...CODE_VALUES, code: "123456" }), true);
	assert.equal(codeComplete({ code: "123456", backupCode: "abcd123", useBackup: true }), false);
	assert.equal(codeComplete({ code: "", backupCode: "abcd 1234", useBackup: true }), true);
	assert.equal(codeComplete({ code: "", backupCode: "abcd1234", useBackup: true }), true);
	// the field the switch shows starts empty; the other keeps its value until the switch comes back
	assert.deepEqual(codeModeChanges(true), { useBackup: true, backupCode: "" });
	assert.deepEqual(codeModeChanges(false), { useBackup: false, code: "" });
});

it("sign-in name: an email address or a username", () => {
	const validate = signInNameValidate(rules);
	const invalid = "Invalid email address or username";
	const usernames = cases.names.filter(([name]) => typeof name === "string" && name.trim() && !name.includes("@"));
	for (const [name, stored] of usernames) {
		assert.equal(validate(name), stored === null ? invalid : undefined, JSON.stringify(name));
	}
	assert.equal(validate("  "), "This is required");
	assert.equal(validate(" jane@example.com "), undefined);
	for (const name of ["@", "jane@", "@example.com", "ja ne@example.com", `${"x".repeat(255)}@example.com`]) {
		assert.equal(validate(name), invalid, name);
	}
});

it("user: a name and an email address", () => {
	const validate = userValidate(rules);
	assert.deepEqual(validate({ name: " ", email: "" }), { name: "This is required", email: "This is required" });
	assert.deepEqual(validate({ name: "Ann", email: "ab" }), { email: "Invalid email address" });
	assert.deepEqual(validate({ name: "Ann", email: "a@b" }), {});
	assert.deepEqual(validate({ name: "x".repeat(256), email: "a@b" }), { name: "Maximum length is 255 characters" });
});

it("setup: a name, an email address and a password of eight characters or more", () => {
	const validate = setupValidate(rules);
	assert.deepEqual(validate({ name: "", email: "", password: "" }), {
		name: "This is required",
		email: "This is required",
		password: "This is required",
	});
	assert.deepEqual(validate({ name: " ", email: "ab", password: "1234567" }), {
		name: "This is required",
		email: "Invalid email address",
		password: "Minimum length is 8 characters",
	});
	assert.deepEqual(validate({ name: "Ann", email: "a@b", password: "        " }), {});
	assert.deepEqual(validate({ name: "Ann", email: "a@b", password: "x".repeat(256) }), {
		password: "Maximum length is 255 characters",
	});
});

it("user and setup: the optional username follows the shared rule, empty is allowed", () => {
	const message =
		"This username is not valid. Use 2 to 32 letters (a to z), digits, dots, dashes or underscores, and start and end with a letter or digit.";
	const user = { name: "Ann", email: "a@b" };
	for (const [validate, values] of [
		[userValidate(rules), user],
		[setupValidate(rules), { ...user, password: "12345678" }],
	]) {
		for (const [name, stored] of cases.names.filter(([text]) => typeof text === "string")) {
			const accepted = name.trim() === "" || stored !== null;
			const expected = accepted ? {} : { npmproUsername: message };
			assert.deepEqual(validate({ ...values, npmproUsername: name }), expected, JSON.stringify(name));
		}
		assert.deepEqual(validate({ ...values, npmproUsername: null }), {});
	}
});

it("filters users by name, email address or username", () => {
	const users = [
		{ id: 1, name: "Ann", email: "a@example.com", npmproUsername: "boss" },
		{ id: 2, name: "Bob", email: "bob@example.com", npmproUsername: null },
	];
	const ids = (query) => users.filter((user) => userMatches(user, query)).map((user) => user.id);
	assert.deepEqual(ids(""), [1, 2]);
	assert.deepEqual(ids(" BOSS "), [1]);
	assert.deepEqual(ids("bob@"), [2]);
	assert.deepEqual(ids("ann"), [1]);
	assert.deepEqual(ids("null"), []);
});

it("pastedCodeValue puts a partial paste at the caret and a complete code over the whole value", () => {
	assert.equal(pastedCodeValue("12", "34", { start: 2, end: 2, length: 6 }), "1234");
	assert.equal(pastedCodeValue("1234", "98", { start: 1, end: 3, length: 6 }), "1984");
	assert.equal(pastedCodeValue("123456", "654 321", { start: 3, end: 3, length: 6 }), "654321");
	assert.equal(pastedCodeValue("abcd1234", "WXYZ-9876", { start: 8, end: 8, length: 8 }), "WXYZ9876");
	assert.equal(pastedCodeValue("", "98 76-54", { start: 0, end: 0, length: 6 }), "987654");
});

it("the setup request holds the new user only: the takeover switch stays in the page", () => {
	const values = { name: "A", email: "a@example.com", npmproUsername: "", password: "long enough", takeOver: true };
	assert.deepEqual(setupRequest(values), {
		takeOver: true,
		password: "long enough",
		user: {
			name: "A",
			email: "a@example.com",
			npmproUsername: "",
			auth: { type: "password", secret: "long enough" },
		},
	});
});

it("a password that is the sign-in name is refused at the password field", () => {
	const refused = "The password cannot be the email address, the part before the @ or the username";
	const account = { email: "jane.doe@example.com", username: "operator-7" };
	const change = (password, who) =>
		changePasswordValidate(rules, who)({ current: "x", new: password, confirm: password });
	assert.deepEqual(change("Jane.Doe", account), { new: refused });
	assert.deepEqual(change("jane.doe2027", account), {});
	// not loaded yet: the server refuses
	assert.deepEqual(change("jane.doe", undefined), {});
	assert.deepEqual(setPasswordValidate(rules, account)({ new: "operator-7" }), { new: refused });
	// the length message comes first
	assert.deepEqual(setPasswordValidate(rules, { username: "bob" })({ new: "bob" }), {
		new: "Minimum length is 8 characters",
	});
	const setup = { name: "Jane", email: "jane.doe@example.com", npmproUsername: " operator-7 " };
	assert.deepEqual(setupValidate(rules)({ ...setup, password: "jane.doe@example.com" }), { password: refused });
	assert.deepEqual(setupValidate(rules)({ ...setup, password: "OPERATOR-7" }), { password: refused });
	assert.deepEqual(setupValidate(rules)({ ...setup, password: "long enough" }), {});
});
