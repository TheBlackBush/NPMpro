/**
 * The advice under a new password, and the one refusal: a password that is the account's own sign-in name. Pure; the
 * scoring library is in PasswordChecker.js, loaded at the first character.
 */

const STRENGTHS = [
	{ strength: "weak", bars: 1, labelId: "password-strength.weak" },
	{ strength: "fair", bars: 2, labelId: "password-strength.fair" },
	{ strength: "good", bars: 3, labelId: "password-strength.good" },
	{ strength: "strong", bars: 4, labelId: "password-strength.strong" },
];
// the library's score for the second of them
const FAIR = 2;

const COMMON = "password-strength.tip.common";
const PERSONAL = "password-strength.tip.personal";
const KEYS = "password-strength.tip.keys";
const REPEAT = "password-strength.tip.repeat";
const DATE = "password-strength.tip.date";
const LONGER = "password-strength.tip.longer";

// the library's warning and suggestion keys
const WARNING_TIPS = {
	topTen: COMMON,
	topHundred: COMMON,
	common: COMMON,
	similarToCommon: COMMON,
	userInputs: PERSONAL,
	straightRow: KEYS,
	keyPattern: KEYS,
	sequences: KEYS,
	simpleRepeat: REPEAT,
	extendedRepeat: REPEAT,
	dates: DATE,
	recentYears: DATE,
};
const SUGGESTION_TIPS = {
	longerKeyboardPattern: KEYS,
	sequences: KEYS,
	repeated: REPEAT,
	dates: DATE,
	recentYears: DATE,
	associatedYears: DATE,
};

/**
 * Whether the whole password is the email address, the part of it before the @ or the username, in any case. The rule
 * is the backend's (backend/lib/password-rules.js); both tests run backend/test/fixtures/sign-in-name-cases.json.
 *
 * @param   {string} password
 * @param   {{ email?: string|null, username?: string|null }} [account]
 * @returns {boolean}
 */
export const isSignInName = (password, { email, username } = {}) => {
	const typed = String(password ?? "").toLowerCase();
	if (!typed) return false;
	const address = (email ?? "").toLowerCase();
	const at = address.lastIndexOf("@");
	return [address, address.slice(0, Math.max(at, 0)), (username ?? "").toLowerCase()].includes(typed);
};

// a part ends at anything that is not a letter (with its marks) or a digit; shorter parts would match too much
const PART_BREAK = /[^\p{L}\p{M}\p{N}]+/u;
const MIN_PART = 3;
const partsOf = (word) => word.split(PART_BREAK).filter((part) => [...part].length >= MIN_PART);

/**
 * The words a password of this account should not be built from: the email address, the part before the @, the
 * username and the name; the name without its spaces; the parts of the name, of the part before the @ and of the
 * username; the product. Each once, in any case, in this order (the library ranks them by it). The backend has the
 * same rule for its warnings.
 *
 * @param   {{ email?: string|null, username?: string|null, name?: string|null }} [account]
 * @returns {string[]}
 */
export const ownWords = ({ email, username, name } = {}) => {
	const address = (email ?? "").trim();
	const local = address.slice(0, Math.max(address.lastIndexOf("@"), 0));
	const user = (username ?? "").trim();
	const full = (name ?? "").trim();
	const words = [
		address,
		local,
		user,
		full,
		full.replace(/\s+/gu, ""),
		...partsOf(full),
		...partsOf(local),
		...partsOf(user),
		"npmpro",
	];
	const unique = new Map();
	for (const word of words) {
		const key = word.toLowerCase();
		if (word && !unique.has(key)) unique.set(key, word);
	}
	return [...unique.values()];
};

/**
 * The one tip for a weak or fair password: the library's warning decides, else its suggestions
 *
 * @param   {number} score  0 to 4
 * @param   {{ warning: string|null, suggestions: string[] }} feedback
 * @returns {string|null}  a translation id, null for a good or strong password
 */
export const tipOf = (score, { warning, suggestions }) => {
	if (score >= 3) return null;
	const suggested = suggestions.find((key) => SUGGESTION_TIPS[key]);
	return WARNING_TIPS[warning] ?? SUGGESTION_TIPS[suggested] ?? LONGER;
};

// the library still rates such a password by its length; a word under 3 characters can be there by chance
const hasOwnWord = (sequence) =>
	sequence.some(({ dictionaryName, token }) => dictionaryName === "userInputs" && [...token].length >= MIN_PART);

/**
 * The word, the bars and the tip. A password with one of the account's own words in it is fair at most.
 *
 * @param   {{ score: number, feedback: Object, sequence?: Object[] }} checked  the library's answer
 * @returns {{ strength: string, bars: number, labelId: string, tipId: string|null }}
 */
export const describeStrength = ({ score, feedback, sequence = [] }) =>
	score >= FAIR && hasOwnWord(sequence)
		? { ...STRENGTHS[FAIR - 1], tipId: PERSONAL }
		: { ...STRENGTHS[Math.max(score - 1, 0)], tipId: tipOf(score, feedback) };

/**
 * Measures one field's password as it is typed. The checker is loaded at the first character; an answer for text that
 * has changed since is dropped, and a checker that does not load or fails shows nothing.
 *
 * @param   {() => Promise<{ check: Function }>} load
 * @returns {(password: string, words: string[], show: (result: Object|null) => void) => void}
 */
export const createStrengthMeter = (load) => {
	let checker;
	let latest = 0;
	return (password, words, show) => {
		latest += 1;
		const mine = latest;
		if (!password) {
			show(null);
			return;
		}
		checker ??= load();
		checker
			.then(({ check }) => describeStrength(check(password, words)))
			.catch(() => null)
			.then((result) => {
				if (mine === latest) show(result);
			});
	};
};
