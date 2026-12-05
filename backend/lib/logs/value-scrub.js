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

// lib/instance-key.js registers a function that returns the instance key once it has resolved (null before, or when
// there is none). It is set from there, not imported here, because the logger imports this file and instance-key.js
// imports the logger.
let keySource = null;
const setInstanceKeySource = (source) => {
	keySource = source;
};
const instanceKeyText = () => {
	try {
		return keySource?.()?.toString("base64");
	} catch {}
};

// The values of the secret variables that are set, and the base64 of the resolved instance key (the key from the file
// is no variable, and the variable holds the same text).
const secretEnvValues = (env) => [...secretEnvNames().map((name) => env[name]), instanceKeyText()];

// A scrub over the secret variables that also follows the instance key: it is rebuilt when the key text changes (the
// key resolves after the logger loads). `active` and the call itself read the current state.
const createLiveScrub = (env) => {
	let text = null;
	let scrub = null;
	const current = () => {
		const now = instanceKeyText() ?? "";
		if (scrub === null || now !== text) {
			text = now;
			scrub = createValueScrub(secretEnvValues(env));
		}
		return scrub;
	};
	const hide = (value) => current()(value);
	Object.defineProperty(hide, "active", { get: () => current().active });
	return hide;
};

export { createLiveScrub, createValueScrub, HIDDEN, MIN_LENGTH, secretEnvValues, setInstanceKeySource };
