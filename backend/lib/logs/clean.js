// ANSI escape sequences (CSI and two-character forms)
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are stripped on purpose
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b[@-_]/gu;
// C0 controls except tab, and DEL
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are stripped on purpose
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f]/gu;
const LINE_MAX = 16384;
const MARK = " [cut]";

/** At most LINE_MAX characters (never inside a surrogate pair) and a marker when cut; cutting a cut line is a no-op. */
const cutLine = (text) => {
	if (text.length <= LINE_MAX) {
		return text;
	}
	let end = LINE_MAX;
	const code = text.charCodeAt(end - 1);
	if (code >= 0xd800 && code <= 0xdbff) {
		end -= 1;
	}
	return `${text.slice(0, end)}${MARK}`;
};

/** Text only: no escape sequences, no control characters (tab stays), cut at LINE_MAX with a marker. */
const cleanLine = (text) => cutLine(text.replace(ANSI, "").replace(CONTROL, ""));

export { cleanLine, cutLine, LINE_MAX };
