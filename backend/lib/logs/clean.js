// ANSI escape sequences (CSI and two-character forms)
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are stripped on purpose
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b[@-_]/gu;
// C0 controls except tab, and DEL
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are stripped on purpose
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f]/gu;
const LINE_MAX = 16384;
const MARK = " [cut]";

/** No escape sequences; line breaks and other control characters stay. */
const stripAnsi = (text) => text.replace(ANSI, "");

/** No escape sequences, no control characters (tab stays); stripping a stripped text changes nothing. */
const stripControls = (text) => stripAnsi(text).replace(CONTROL, "");

/**
 * The part of a line that is kept (at most LINE_MAX characters, never ending inside a surrogate pair) and whether it
 * was cut. A line that a cut already produced (the marker after at most LINE_MAX characters) gives the same part
 * again, so cutting is the same whether it runs on the raw line or on the line the ring keeps.
 *
 * @param   {string}  text
 * @returns {{body: string, cut: boolean}}
 */
const cutParts = (text) => {
	if (text.length <= LINE_MAX) {
		return { body: text, cut: false };
	}
	if (text.length <= LINE_MAX + MARK.length && text.endsWith(MARK)) {
		return { body: text.slice(0, -MARK.length), cut: true };
	}
	let end = LINE_MAX;
	const code = text.charCodeAt(end - 1);
	if (code >= 0xd800 && code <= 0xdbff) {
		end -= 1;
	}
	return { body: text.slice(0, end), cut: true };
};

/** At most LINE_MAX characters and a marker when cut; cutting a cut line returns it unchanged. */
const cutLine = (text) => {
	const { body, cut } = cutParts(text);
	return cut ? `${body}${MARK}` : body;
};

/** Text only: no escape sequences, no control characters (tab stays), cut at LINE_MAX with a marker. */
const cleanLine = (text) => cutLine(stripControls(text));

export { cleanLine, cutLine, cutParts, LINE_MAX, MARK, stripAnsi, stripControls };
