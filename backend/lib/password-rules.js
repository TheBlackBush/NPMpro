import errs from "./error.js";

/**
 * Whether the whole password is the email address, the part of it before the @ or the username, in any case
 *
 * @param   {string}  password
 * @param   {{email?: string|null, username?: string|null}}  account
 * @returns {boolean}
 */
const isSignInName = (password, { email, username }) => {
	const typed = password.toLowerCase();
	if (!typed) return false;
	const address = (email ?? "").toLowerCase();
	const at = address.lastIndexOf("@");
	return [address, address.slice(0, Math.max(at, 0)), (username ?? "").toLowerCase()].includes(typed);
};

const refuseSignInName = (password, account) => {
	if (isSignInName(password, account)) {
		throw new errs.ValidationError(
			"The password cannot be the email address, the part before the @ or the username",
			"error.password-is-sign-in-name",
		);
	}
};

export { isSignInName, refuseSignInName };
