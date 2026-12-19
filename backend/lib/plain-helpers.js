import { readFile } from "node:fs/promises";

// Small helpers shared by several files. A leaf: it imports no app module, so any file can use it without an import cycle.

/** A string is parsed as JSON; a string that is not JSON and every other value come back as they are. */
export const parseJson = (value) => {
	if (typeof value !== "string") return value;
	try {
		return JSON.parse(value);
	} catch {
		return value;
	}
};

/** The first 200 characters of an error's message, or of the thrown value. */
export const safeText = (error) => String(error?.message ?? error).slice(0, 200);

/** The text of a file, or null when it cannot be read for any reason. */
export const readTextOrNull = (file) => readFile(file, "utf8").catch(() => null);

/** The text of a file through the given fs promises object; null when it does not exist, any other error is thrown. */
export const readOrNull = async (fs, file) => {
	try {
		return await fs.readFile(file, "utf8");
	} catch (err) {
		if (err.code === "ENOENT") return null;
		throw err;
	}
};

/** An object that is not null and not an array (a class instance counts). */
export const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** A number or string as text of at least two characters, padded with zeros on the left. */
export const pad = (value) => String(value).padStart(2, "0");
