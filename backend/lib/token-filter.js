import { envEntry, isTokenHidden, STORED_VALUES, TOKEN_ANSWERS } from "./value-registry.js";

const byText = (a, b) => a.localeCompare(b);

// Walks one path ("key", "a.b", "list[].key") of a copy and sets the last key to null wherever it exists. Returns
// whether it changed anything.
const nullAt = (node, segments) => {
	const [head, ...rest] = segments;
	const isList = head.endsWith("[]");
	const key = isList ? head.slice(0, -2) : head;
	if (node === null || typeof node !== "object" || !(key in node)) return false;
	if (rest.length === 0 && !isList) {
		node[key] = null;
		return true;
	}
	const child = node[key];
	if (isList) {
		if (!Array.isArray(child)) return false;
		let hidden = false;
		for (const element of child) hidden = nullAt(element, rest) || hidden;
		return hidden;
	}
	return nullAt(child, rest);
};

/**
 * Nulls the given paths of a deep copy of a value and lists the paths that were present (sorted)
 *
 * @param   {Object}    value
 * @param   {string[]}  paths  "key", "a.b" or "list[].key"
 * @returns {{copy: Object, hidden: string[]}}
 */
const nullPaths = (value, paths) => {
	const copy = structuredClone(value);
	const hidden = paths.filter((path) => nullAt(copy, path.split("."))).sort(byText);
	return { copy, hidden };
};

/**
 * The answer as the caller may read it: unchanged for a session, for an API token a deep copy where each token hidden
 * path of the answer (TOKEN_ANSWERS) is null and `token_hidden` lists the paths that were present. An answer without
 * paths is returned as it is.
 *
 * @param   {Access}  access
 * @param   {string}  answerId  a key of TOKEN_ANSWERS
 * @param   {Object}  answer
 * @returns {Object}
 */
const forReader = (access, answerId, answer) => {
	if (!access.apiToken) return answer;
	const paths = TOKEN_ANSWERS[answerId];
	if (!paths) return answer;
	const { copy, hidden } = nullPaths(answer, paths);
	return { ...copy, token_hidden: hidden };
};

/**
 * The rows of GET /settings: each row with token hidden meta values is filtered on its own (settings-row:<id>), a row
 * without any is returned as it is
 *
 * @param   {Access}    access
 * @param   {Object[]}  rows
 * @returns {Object[]}
 */
const forReaderRows = (access, rows) => {
	if (!access.apiToken) return rows;
	return rows.map((row) => {
		const filtered = forReader(access, `settings-row:${row.id}`, row);
		return filtered.token_hidden?.length ? filtered : row;
	});
};

/**
 * The Environment page for a token: an item whose variable the registry hides from tokens loses its value and is
 * shown as set or not set only, and the answer lists the names (`token_hidden`)
 *
 * @param   {Access}    access
 * @param   {Object}    answer  the answer of environmentInfo
 * @param   {Function}  [lookup]  name to registry entry
 * @returns {Object}
 */
const forReaderEnvironment = (access, answer, lookup = envEntry) => {
	if (!access.apiToken) return answer;
	const names = [];
	const groups = answer.groups.map((group) => ({
		...group,
		items: group.items.map((entry) => {
			const registered = lookup(entry.name);
			if (entry.secret || !registered || !isTokenHidden(registered)) return entry;
			names.push(entry.name);
			const hidden = { name: entry.name, default: null, is_default: !entry.set, secret: true, set: entry.set };
			return entry.first_start_only ? { ...hidden, first_start_only: true } : hidden;
		}),
	}));
	return { ...answer, groups, token_hidden: names.sort(byText) };
};

// The keys of an audit meta an API token reads as null: every personal or login half stored value of the registry and
// `identity`, the login name of a failed sign-in
const AUDIT_PERSONAL_KEYS = Object.freeze(
	[...new Set([...STORED_VALUES.filter(isTokenHidden).map((entry) => entry.key), "identity"])].sort(byText),
);
const USER_PERSONAL_KEYS = Object.freeze(["email", "name", "nickname"]);

// Nulls every personal key at any depth of a copy and adds the dotted paths to `hidden` ("list[]" for an array)
const nullPersonal = (node, prefix, hidden) => {
	if (Array.isArray(node)) {
		for (const element of node) nullPersonal(element, `${prefix}[]`, hidden);
		return;
	}
	if (node === null || typeof node !== "object") return;
	for (const key of Object.keys(node)) {
		const path = prefix === "" ? key : `${prefix}.${key}`;
		if (AUDIT_PERSONAL_KEYS.includes(key)) {
			node[key] = null;
			if (!hidden.includes(path)) hidden.push(path);
		} else nullPersonal(node[key], path, hidden);
	}
};

/**
 * One audit row as the caller may read it: unchanged for a session, for an API token a copy where every personal key
 * of `meta` (any depth) is null, the expanded user keeps its id only, and `token_hidden` lists the dotted paths nulled
 *
 * @param   {Access}  access
 * @param   {Object}  row  an audit row, with or without `user`
 * @returns {Object}
 */
const forReaderAudit = (access, row) => {
	if (!access.apiToken) return row;
	const copy = structuredClone(typeof row.toJSON === "function" ? row.toJSON() : row);
	const hidden = [];
	if (copy.meta) nullPersonal(copy.meta, "meta", hidden);
	if (copy.user) {
		for (const key of USER_PERSONAL_KEYS) {
			if (key in copy.user) {
				copy.user[key] = null;
				hidden.push(`user.${key}`);
			}
		}
	}
	return { ...copy, token_hidden: hidden.sort(byText) };
};

export { AUDIT_PERSONAL_KEYS, forReader, forReaderAudit, forReaderEnvironment, forReaderRows, nullPaths };
