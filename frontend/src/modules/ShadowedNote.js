const camel = (s) => s.replaceAll(/_(?<c>[a-z])/gu, (...m) => m.at(-1).c.toUpperCase());

/**
 * The names of the environment variables that hide a saved value in one card: the shadowed keys of the settings
 * answer (API `shadowed`, snake_case entries) mapped through `locked_by` (camelCase keys, variable names as values),
 * limited to the keys of the card when it names them. Sorted, each name once; a key without a variable name is left out.
 *
 * @param   {string[]}  shadowed  the saved keys a variable hides
 * @param   {Object}    lockedBy  key to the variable that locks it
 * @param   {string[]}  [keys]    the card's keys (camelCase); every shadowed key when omitted
 * @returns {string[]}
 */
const shadowedNames = (shadowed, lockedBy, keys) => {
	const inCard = keys ? new Set(keys) : null;
	const names = (shadowed ?? [])
		.map(camel)
		.filter((key) => !inCard || inCard.has(key))
		.map((key) => lockedBy?.[key])
		.filter(Boolean);
	return [...new Set(names)].sort((a, b) => a.localeCompare(b));
};

// the sign-in rules card holds the OIDC rules and the password reset switch, which the email answer carries
const RULE_KEYS = ["requireVerifiedEmail", "skipMfa", "disablePassword"];
const RESET_KEY = "allowPasswordReset";
const RESET_ENV = "PASSWORD_RESET";

/**
 * The variables hiding a saved value in the sign-in rules card: the OIDC answer's rule keys and the email answer's
 * allow_password_reset only (named PASSWORD_RESET when locked_by does not carry it), sorted, each name once
 *
 * @param   {Object}            oidc   GET /settings/oidc (shadowed, lockedBy)
 * @param   {Object|undefined}  email  GET /settings/email
 * @returns {string[]}
 */
const ruleShadowedNames = (oidc, email) => {
	const own = shadowedNames(oidc?.shadowed, oidc?.lockedBy, RULE_KEYS);
	const reset = shadowedNames(email?.shadowed, { [RESET_KEY]: RESET_ENV, ...email?.lockedBy }, [RESET_KEY]);
	return [...new Set([...own, ...reset])].sort((a, b) => a.localeCompare(b));
};

export { ruleShadowedNames, shadowedNames };
