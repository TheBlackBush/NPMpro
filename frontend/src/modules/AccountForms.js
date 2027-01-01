/**
 * The validate functions of the account windows (change password, set password, two-factor codes, user), for
 * React Hook Form's resolver
 */
import { fieldsValidate } from "./HookForm.js";
import { isSignInName } from "./PasswordStrength.js";
import { USERNAME_PATTERN } from "./Username.js";

const SIX_DIGITS = /^\d{6}$/u;
// a backup code: 8 of the backend's Crockford Base32 characters (it reads O as 0, I and L as 1)
const BACKUP_CODE = /^[0-9A-Z]{8}$/u;
const BACKUP_SEPARATORS = /[\s-]/gu;

/**
 * The digits of an authenticator app's code (CodeInput's boxes)
 */
export const CODE_LENGTH = 6;

/**
 * The characters of a backup code (CodeInput's boxes)
 */
export const BACKUP_CODE_LENGTH = 8;

/**
 * The starting values of a code form: the app's code, a backup code and which of the two is used
 */
export const CODE_VALUES = Object.freeze({ code: "", backupCode: "", useBackup: false });

/**
 * The value after a paste into the code input: the pasted text (without spaces and dashes) goes in at the caret or
 * over the selection. A complete code (as long as the input or longer) replaces the whole value, so pasting a code
 * over a full box works wherever the caret is.
 *
 * @param   {string} current  the value before
 * @param   {string} text     the clipboard text
 * @param   {{ start: number, end: number, length: number }} input  selectionStart, selectionEnd and the number of boxes
 * @returns {string}
 */
export const pastedCodeValue = (current, text, { start, end, length }) => {
	const cleaned = String(text ?? "").replace(BACKUP_SEPARATORS, "");
	if (cleaned.length >= length) return cleaned;
	return current.slice(0, start) + cleaned + current.slice(end);
};

/**
 * A backup code as typed (spaces, a dash, small letters) in the form the backend checks
 *
 * @param   {string} text
 * @returns {string}
 */
export const normalizeBackupCode = (text) =>
	String(text ?? "")
		.replace(BACKUP_SEPARATORS, "")
		.toUpperCase();

/**
 * The code a code form sends ({ code }): the app's six digits, or the backup code
 *
 * @param   {{ code: string, backupCode: string, useBackup: boolean }} values
 * @returns {string}
 */
export const codeOf = (values) => (values.useBackup ? normalizeBackupCode(values.backupCode) : values.code);

/**
 * Whether the code shown is complete (sign in waits for it)
 *
 * @param   {{ code: string, backupCode: string, useBackup: boolean }} values
 * @returns {boolean}
 */
export const codeComplete = (values) =>
	values.useBackup ? BACKUP_CODE.test(normalizeBackupCode(values.backupCode)) : SIX_DIGITS.test(values.code);

/**
 * The values "Use a backup code" (true) or "Use the code from the app" (false) sets: the field it shows starts
 * empty, the other one keeps its value
 *
 * @param   {boolean} useBackup
 * @returns {Object}
 */
export const codeModeChanges = (useBackup) =>
	useBackup ? { useBackup: true, backupCode: "" } : { useBackup: false, code: "" };

// a new password: 8 to 255 characters, untrimmed, and not the account's own sign-in name (no account: not known)
const passwordRule = (rules, account) => {
	const length = rules.validateString(8, 255, false);
	return (value) =>
		length(value) ?? (isSignInName(value, account) ? rules.message("error.password-is-sign-in-name") : undefined);
};

// new and repeat: 8 to 255 characters, untrimmed
const newPasswordRules = (rules, account) => ({
	new: passwordRule(rules, account),
	confirm: rules.validateString(8, 255, false),
});

// the repeat must match the new password, and that message wins over the repeat's length message
const passwordsMatch = (rules) => (values) =>
	values.confirm && values.new !== values.confirm ? { confirm: rules.message("error.passwords-must-match") } : {};

/**
 * Change password: current 1 to 255 characters, new and repeat 8 to 255, all untrimmed; the repeat must match the
 * new one, and that message wins over the repeat's length message
 *
 * @param   {Object} rules  createValidations(intl)
 * @param   {{ email?: string, username?: string|null }} [account]  the signed-in user, once loaded
 * @returns {Function}
 */
export const changePasswordValidate = (rules, account) =>
	fieldsValidate(
		{
			current: rules.validateString(1, 255, false),
			...newPasswordRules(rules, account),
		},
		passwordsMatch(rules),
	);

/**
 * The reset by mail (the page of the link): the new password and its repeat with the rules of change password
 *
 * @param   {Object} rules  createValidations(intl)
 * @returns {Function}
 */
export const resetPasswordValidate = (rules) => fieldsValidate(newPasswordRules(rules), passwordsMatch(rules));

/**
 * Set password (an admin for another user): the new password, 8 to 255 characters, untrimmed, not that user's sign-in
 * name
 */
export const setPasswordValidate = (rules, account) => fieldsValidate({ new: passwordRule(rules, account) });

/**
 * The code of a two-factor step: the app's six digits; turning it off ("disable") also takes a backup code once
 * "Use a backup code" was chosen. Turning it on and making new backup codes ("setup", "verify") take no backup code.
 *
 * @param   {Object} rules
 * @param   {"setup"|"verify"|"disable"} step
 * @returns {Function}
 */
export const mfaCodeValidate = (rules, step) =>
	fieldsValidate((values) =>
		step === "disable" && values.useBackup
			? {
					backupCode: (value) =>
						rules.validateText({ required: true, pattern: BACKUP_CODE, messageId: "error.backup-code" })(
							normalizeBackupCode(value),
						),
				}
			: { code: rules.validateText({ required: true, pattern: SIX_DIGITS, messageId: "error.code-six-digits" }) },
	);

/**
 * The sign-in name: with an @ an email address, anything else a username, as the backend reads it
 *
 * @param   {Object} rules  createValidations(intl)
 * @returns {Function}  (value) => the message of a name that cannot sign in, or undefined
 */
export const signInNameValidate = (rules) => {
	const username = rules.validateText({
		required: true,
		pattern: USERNAME_PATTERN,
		messageId: "error.invalid-identity",
	});
	const email = rules.validateEmail();
	return (value) => {
		const name = value.trim();
		if (!name.includes("@")) return username(name);
		return email(name) ? rules.message("error.invalid-identity") : undefined;
	};
};

// the optional username: empty means none
const optionalUsername = (rules) =>
	rules.validateText({ pattern: USERNAME_PATTERN, messageId: "error.invalid-username" });

/**
 * The user window: full name 1 to 255 characters (trimmed), an email address and an optional username
 */
export const userValidate = (rules) =>
	fieldsValidate({
		name: rules.validateString(1, 255),
		email: rules.validateEmail(),
		npmproUsername: optionalUsername(rules),
	});

/**
 * Whether a user of the Users list matches the search: a part of the name, the email address or the username
 *
 * @param   {{ name: string, email: string, npmproUsername: string|null }} user
 * @param   {string} query
 * @returns {boolean}
 */
export const userMatches = (user, query) => {
	const needle = query.trim().toLowerCase();
	return [user.name, user.email, user.npmproUsername ?? ""].some((text) => text.toLowerCase().includes(needle));
};

/**
 * Setup, the first user: full name 1 to 255 characters (trimmed), an email address, an optional username and a
 * password of 8 to 255 characters (untrimmed) that is not the email address or username of the form
 */
export const setupValidate = (rules) =>
	fieldsValidate((values) => ({
		name: rules.validateString(1, 255),
		email: rules.validateEmail(),
		npmproUsername: optionalUsername(rules),
		// the username trimmed, as the server stores it
		password: passwordRule(rules, { email: values.email, username: values.npmproUsername?.trim() }),
	}));

/**
 * What the setup form sends, and what stays in the page: the takeover switch is no field of the new user
 *
 * @param   {Object} values  of the setup form
 * @returns {{ takeOver: boolean, password: string, user: Object }}  user is the body of the setup request
 */
export const setupRequest = ({ takeOver, password, ...values }) => ({
	takeOver,
	password,
	user: { ...values, auth: { type: "password", secret: password } },
});
