import errs from "./error.js";

const localPart = (address) => address.slice(0, Math.max(address.lastIndexOf("@"), 0));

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
	return [address, localPart(address), (username ?? "").toLowerCase()].includes(typed);
};

const refuseSignInName = (password, account) => {
	if (isSignInName(password, account)) {
		throw new errs.ValidationError(
			"The password cannot be the email address, the part before the @ or the username",
			"error.password-is-sign-in-name",
		);
	}
};

/**
 * Whether the password is easy to guess (score 0 or 1 of zxcvbn). Advice only: nothing is refused for it, and when the
 * library cannot be loaded no password is weak. Loaded here so that a normal start and request never hold it.
 *
 * @param   {string}  password
 * @param   {{email?: string|null, username?: string|null, name?: string|null}}  account
 * @returns {Promise<boolean>}
 */
const isWeak = async (password, { email, username, name }) => {
	try {
		const [{ ZxcvbnFactory }, common] = await Promise.all([
			import("@zxcvbn-ts/core"),
			import("@zxcvbn-ts/language-common"),
		]);
		const zxcvbn = new ZxcvbnFactory({ dictionary: common.dictionary, graphs: common.adjacencyGraphs });
		const words = [email, localPart(email ?? ""), username, name, "npmpro"].filter(Boolean);
		return zxcvbn.check(password, words).score <= 1;
	} catch {
		return false;
	}
};

// for the two places that set a password whatever it is: they only say that it should be changed
const needsChange = async (password, account) => isSignInName(password, account) || (await isWeak(password, account));

export { isSignInName, isWeak, needsChange, refuseSignInName };
