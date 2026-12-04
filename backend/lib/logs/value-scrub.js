// Replaces the secret values of the process environment in a finished log text. The key-name scrub of the ring
// (scrub.js) only sees keys; this one sees the value wherever it ends up, in a message, a JSON dump or a stack.
import { secretEnvNames } from "../value-registry.js";

const MIN_LENGTH = 8;
const HIDDEN = "[hidden]";

// A value of fewer than 8 characters is ignored (too short to be a secret, and it would hide ordinary words).
const createValueScrub = (values) => {
	const wanted = [...new Set(values.filter((value) => typeof value === "string" && value.length >= MIN_LENGTH))].sort(
		(a, b) => b.length - a.length,
	);
	if (wanted.length === 0) return (text) => text;
	return (text) => {
		let result = text;
		for (const value of wanted) result = result.split(value).join(HIDDEN);
		return result;
	};
};

// The values of the secret variables that are set (PR 4 adds the instance key in base64).
const secretEnvValues = (env) => secretEnvNames().map((name) => env[name]);

export { createValueScrub, HIDDEN, MIN_LENGTH, secretEnvValues };
