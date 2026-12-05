import { acmeEnvSet } from "./acme-server.js";

/**
 * Saved settings an environment variable hides. Pure: it reads nothing and answers key and variable names only, never a
 * value. ACME_EMAIL is copied into its row, so it is never listed here.
 */

const isEmpty = (value) => value === undefined || value === null || value === "";

// a list is compared without its order: the variables give set-like lists (editions, addresses, IP ranges)
const comparable = (value) =>
	JSON.stringify(Array.isArray(value) ? value.map((item) => JSON.stringify(item)).sort() : value);

/**
 * The saved keys of one group an environment variable hides
 *
 * @param   {Object}    args
 * @param   {Object}    args.stored      the saved values of the group, by key
 * @param   {Object}    args.envValues   the values the variables give, by key, in the same form as `stored`
 * @param   {string[]}  args.locked      the keys a variable locks
 * @param   {string[]}  [args.secretKeys] the locked keys that hold a secret: they count when a value is saved
 * @returns {string[]}  sorted keys
 */
const shadowedOf = ({ stored, envValues, locked, secretKeys = [] }) => {
	const secrets = new Set(secretKeys);
	return [...new Set(locked ?? [])]
		.filter((key) => {
			const saved = stored?.[key];
			if (isEmpty(saved)) return false;
			if (secrets.has(key)) return true;
			return comparable(saved) !== comparable(envValues?.[key]);
		})
		.sort((a, b) => a.localeCompare(b));
};

/**
 * The instance CA saved in Settings, Certificates when the user set ACME_SERVER to another one (the variable wins)
 *
 * @param   {Object}  args
 * @param   {undefined|null|string}  args.saved    the saved directory URL (null: Let's Encrypt, nothing saved)
 * @param   {Object}                 args.userEnv  process.env or a test object
 * @returns {{env: string, group: string, key: string}[]}  zero or one entry, names only
 */
const acmeServerShadowed = ({ saved, userEnv }) =>
	saved && acmeEnvSet(userEnv ?? {}).has("ACME_SERVER") && saved !== userEnv.ACME_SERVER
		? [{ env: "ACME_SERVER", group: "acme", key: "server" }]
		: [];

export { acmeServerShadowed, shadowedOf };
