const NAME = /[A-Za-z_][\w.-]*/u;
const KIND = /^\s*[\w.-]+\s*,\s*(?:plural|selectordinal|select)\s*,/u;
const QUOTED = /'[{}][^']*'/gu;
const byName = (a, b) => a.localeCompare(b);

/**
 * Argument names of an ICU message: `{name}`, `{name, number}`, `{n, plural, one {...} other {...}}` and select,
 * with the arguments nested in their branches. `#` in a plural and quoted text are not arguments.
 *
 * @param   {string} message
 * @returns {{ all: string[], shown: string[] }} the sorted names; `shown` leaves out a name used only to pick a
 *                                               plural or select branch
 */
export function icuArguments(message) {
	const all = new Set();
	const shown = new Set();
	const text = message.replaceAll("''", "").replace(QUOTED, "");
	const walk = (start, end) => {
		let at = start;
		while (at < end) {
			const open = text.indexOf("{", at);
			if (open === -1 || open >= end) return;
			const close = matching(text, open);
			const inner = text.slice(open + 1, close);
			const head = NAME.exec(inner.trimStart());
			if (head && head.index === 0) {
				all.add(head[0]);
				const kind = KIND.exec(inner);
				if (kind) branches(open + 1 + kind[0].length, close);
				else shown.add(head[0]);
			}
			at = close + 1;
		}
	};
	// `selector {message}` pairs: the selectors are not arguments, the messages are walked
	const branches = (start, end) => {
		let at = start;
		while (at < end) {
			const open = text.indexOf("{", at);
			if (open === -1 || open >= end) return;
			const close = matching(text, open);
			walk(open + 1, close);
			at = close + 1;
		}
	};
	walk(0, text.length);
	return { all: [...all].sort(byName), shown: [...shown].sort(byName) };
}

function matching(text, open) {
	let depth = 0;
	for (let at = open; at < text.length; at += 1) {
		if (text[at] === "{") depth += 1;
		if (text[at] === "}") {
			depth -= 1;
			if (depth === 0) return at;
		}
	}
	return text.length;
}

/**
 * The keys of a language whose argument names differ from English: a name English does not have, or a name the text
 * of English shows that this text lacks (a language without plurals may drop the count of a plural)
 *
 * @param   {Record<string, string>} english
 * @param   {Record<string, string>} other
 * @returns {{ key: string, expected: string[], found: string[] }[]}
 */
export function argumentMismatches(english, other) {
	const out = [];
	for (const [key, text] of Object.entries(other)) {
		if (typeof english[key] === "string" && typeof text === "string") {
			const expected = icuArguments(english[key]);
			const found = icuArguments(text);
			const unknown = found.all.filter((name) => !expected.all.includes(name));
			const lacking = expected.shown.filter((name) => !found.all.includes(name));
			if (unknown.length > 0 || lacking.length > 0) out.push({ key, expected: expected.all, found: found.all });
		}
	}
	return out;
}
