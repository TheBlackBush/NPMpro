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

// a part ends at anything that is not a letter (with its marks) or a digit; shorter parts would match too much
const PART_BREAK = /[^\p{L}\p{M}\p{N}]+/u;
const MIN_PART = 3;
const partsOf = (word) => word.split(PART_BREAK).filter((part) => [...part].length >= MIN_PART);

/**
 * The words a password of this account should not be built from, in the order the library ranks them. The frontend's
 * strength bar has the same rule (frontend/src/modules/PasswordStrength.js).
 *
 * @param   {{email?: string|null, username?: string|null, name?: string|null}}  account
 * @returns {string[]}
 */
const ownWords = ({ email, username, name }) => {
	const [address, user, full] = [email, username, name].map((text) => (text ?? "").trim());
	const local = localPart(address);
	const parts = [full, local, user].flatMap(partsOf);
	const unique = new Map();
	for (const word of [address, local, user, full, full.replace(/\s+/gu, ""), ...parts, "npmpro"]) {
		const key = word.toLowerCase();
		if (word && !unique.has(key)) unique.set(key, word);
	}
	return [...unique.values()];
};

/**
 * Whether the password is easy to guess (score 0 or 1 of zxcvbn). Advice only: nothing is refused for it, and when the
 * library cannot be loaded no password is weak. Loaded here so that a normal start and request never hold it.
 *
 * @param   {string}  password
 * @param   {{email?: string|null, username?: string|null, name?: string|null}}  account
 * @returns {Promise<boolean>}
 */
const isWeak = async (password, account) => {
	try {
		const [{ ZxcvbnFactory }, common] = await Promise.all([
			import("@zxcvbn-ts/core"),
			import("@zxcvbn-ts/language-common"),
		]);
		const zxcvbn = new ZxcvbnFactory({ dictionary: common.dictionary, graphs: common.adjacencyGraphs });
		return zxcvbn.check(password, ownWords(account)).score <= 1;
	} catch {
		return false;
	}
};

// for the two places that set a password whatever it is: they only say that it should be changed
const needsChange = async (password, account) => isSignInName(password, account) || (await isWeak(password, account));

export { isSignInName, isWeak, needsChange, ownWords, refuseSignInName };
