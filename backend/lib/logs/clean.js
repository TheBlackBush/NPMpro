// ANSI escape sequences (CSI and two-character forms)
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are stripped on purpose
const ANSI = /\u001b\[[0-?]*[ -/]*[@-~]|\u001b[@-_]/gu;
// C0 controls except tab, and DEL
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are stripped on purpose
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f]/gu;
export const LINE_MAX = 16384;
const MARK = " [cut]";

/** Text only: no escape sequences, no control characters (tab stays), cut at LINE_MAX with a marker. */
export const cleanLine = (text) => {
	const plain = text.replace(ANSI, "").replace(CONTROL, "");
	if (plain.length <= LINE_MAX) {
		return plain;
	}
	let end = LINE_MAX;
	const code = plain.charCodeAt(end - 1);
	if (code >= 0xd800 && code <= 0xdbff) {
		end -= 1;
	}
	return `${plain.slice(0, end)}${MARK}`;
};
