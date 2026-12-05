import { format } from "node:util";
import { backendRing } from "./lib/logs/backend-ring.js";
import { createValueScrub, secretEnvValues } from "./lib/logs/value-scrub.js";

// The set secret variables, read once (envs.sh has already turned NAME_FILE into NAME). When none is long enough to be
// scrubbed, hideValues is the identity and a log call takes the plain path below.
const hideValues = createValueScrub(secretEnvValues(process.env));
const hasSecrets = hideValues.active;

const createLogger = (scope) => {
	const name = scope.trim();
	return Object.fromEntries(
		["info", "warn", "error", "success", "start", "complete", "fatal", "debug"].map((type) => [
			type,
			(...args) => {
				const prefix = `[${scope}] › ${type.padEnd(9)}`;
				// stdout: what console.log(prefix, ...args) prints, so the first argument stays literal, with the secret
				// values hidden. The ring gets the formatted arguments and runs its key-name scrub on top.
				const text = hasSecrets ? hideValues(format(...args)) : undefined;
				if (text === undefined) console.log(prefix, ...args);
				else console.log(hideValues(format(prefix, ...args)));
				try {
					backendRing.push({ time: Date.now(), scope: name, type, args: text === undefined ? args : [text] });
				} catch {
					// the ring is a copy for the live log: a failure there never breaks logging
				}
			},
		]),
	);
};

const global = createLogger("Global        ");
const migrate = createLogger("Migrate       ");
const express = createLogger("Express       ");
const access = createLogger("Access        ");
const nginx = createLogger("Nginx         ");
const ssl = createLogger("TLS           ");
const certbot = createLogger("Certbot       ");
const setup = createLogger("Setup         ");
const ipRanges = createLogger("IP Ranges     ");
const remoteVersion = createLogger("Remote Version");
const gravatar = createLogger("Gravatar      ");
const oidc = createLogger("OIDC          ");

export { access, certbot, express, global, gravatar, ipRanges, migrate, nginx, oidc, remoteVersion, setup, ssl };
