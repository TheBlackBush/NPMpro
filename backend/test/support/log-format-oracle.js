// The text of the nginx log_format lines, written the other way round from the shipped include files so a test can
// compare the two.
const WRAP = {
	bracket: (text) => `[${text}]`,
	plain: (text) => text,
	quoted: (text) => `"${text}"`,
};

export const renderClassic = (fields) => fields.map((item) => WRAP[item.classic](item.variable)).join(" ");

// every value quoted: nginx writes a variable that is not found as an empty string, so the line is always valid JSON
export const renderJson = (fields) => `{${fields.map((item) => `"${item.name}":"${item.variable}"`).join(",")}}`;
