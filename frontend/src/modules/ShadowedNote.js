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

export { shadowedNames };
