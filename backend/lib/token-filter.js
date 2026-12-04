import { envEntry, isTokenHidden, TOKEN_ANSWERS } from "./value-registry.js";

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
	const hidden = paths.filter((path) => nullAt(copy, path.split("."))).sort();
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
			return { name: entry.name, default: null, is_default: !entry.set, secret: true, set: entry.set };
		}),
	}));
	return { ...answer, groups, token_hidden: names.sort() };
};

export { forReader, forReaderEnvironment, forReaderRows, nullPaths };
