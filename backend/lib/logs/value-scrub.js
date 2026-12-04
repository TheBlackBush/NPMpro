// Replaces the secret values of the process environment in a finished log text. The key-name scrub of the ring
// (scrub.js) only sees keys; this one sees the value wherever it ends up, in a message, a JSON dump or a stack.
import { inspect } from "node:util";
import { secretEnvNames } from "../value-registry.js";

const MIN_LENGTH = 8;
const HIDDEN = "[hidden]";

// A value of fewer than 8 characters is ignored (too short to be a secret, and it would hide ordinary words). Each value
// is hidden as it is, as JSON escapes it and as util.inspect escapes it (objects and arrays printed by format), longest
// form first. The returned function has `active`: false when nothing is to be hidden (the identity).
const forms = (value) => [value, JSON.stringify(value).slice(1, -1), inspect(value).slice(1, -1)];

const createValueScrub = (values) => {
	const wanted = [
		...new Set(values.filter((value) => typeof value === "string" && value.length >= MIN_LENGTH).flatMap(forms)),
	].sort((a, b) => b.length - a.length);
	if (wanted.length === 0) return Object.assign((text) => text, { active: false });
	return Object.assign(
		(text) => {
			let result = text;
			for (const value of wanted) result = result.split(value).join(HIDDEN);
			return result;
		},
		{ active: true },
	);
};

// The values of the secret variables that are set (PR 4 adds the instance key in base64).
const secretEnvValues = (env) => secretEnvNames().map((name) => env[name]);

export { createValueScrub, HIDDEN, MIN_LENGTH, secretEnvValues };
