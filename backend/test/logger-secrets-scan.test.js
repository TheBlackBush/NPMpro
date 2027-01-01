import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { SECRET_KEYS } from "../lib/logs/scrub.js";

const PASSWORD = /password/u;
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SKIP = new Set(["node_modules", "test", ".git", "coverage"]);
const CALL = /\b(?:[A-Za-z]*[Ll]ogger|log)\.(?:info|warn|error|success|start|complete|fatal|debug)\(/gu;
const KEYS = [...new Set(SECRET_KEYS.map((key) => key.toLowerCase()))];
const WORDS = new RegExp(
	`(?<![A-Za-z0-9])(?:${KEYS.map((key) => key.replaceAll("_", "_?")).join("|")})(?![A-Za-z0-9])`,
	"iu",
);

// Calls whose arguments name a secret key without logging its value.
const ALLOWED = [
	{
		file: "lib/instance-key.js",
		snippet: "The SECRET_KEY variable is set and",
		reason: "names the variable and the key file path, no key value",
	},
	{
		file: "lib/instance-key.js",
		snippet: "SECRET_KEY is set, so the invalid key file",
		reason: "names the variable and the key file path, no key value",
	},
	{
		file: "lib/instance-key.js",
		snippet: "Renamed the instance key dns-credentials.key to secret.key",
		reason: "fixed text with the two file names, no key value",
	},
	{
		file: "internal/api-token.js",
		snippet: "the last use could not be stored",
		reason: "names the API token row id and the store error, no token value",
	},
	{
		file: "internal/api-token.js",
		snippet: "expiry sweep failed",
		reason: "fixed text plus the error message, no token value",
	},
	{
		file: "internal/backup-restore.js",
		snippet: "Could not write the audit log entry of the revoked API token",
		reason: "names the token row id and the audit error, no token value",
	},
	{
		file: "internal/crowdsec-setting.js",
		snippet: "the saved API key cannot be decrypted",
		reason: "fixed text that says a key is missing, no key value",
	},
	{
		file: "lib/crowdsec/key-state.js",
		snippet: "CrowdSec refused the API key",
		reason: "fixed text with the HTTP status, no key value",
	},
	{
		file: "internal/mail-setting.js",
		snippet: "The mail password cannot be decrypted",
		reason: "fixed text that says the password cannot be read, no password value",
	},
	{
		file: "internal/password-reset.js",
		snippet: "the reset mail could not be sent",
		reason: "fixed text and an error code or name, no password or token value",
	},
	{
		file: "internal/password-reset.js",
		snippet: "the failed mail could not be audited",
		reason: "fixed text, no value",
	},
	{
		file: "internal/password-reset.js",
		snippet: "a request could not be handled",
		reason: "fixed text and an error name, no value",
	},
	{
		file: "internal/password-reset.js",
		snippet: "the audit row could not be written",
		reason: "fixed text and an error name, no value",
	},
	{
		file: "internal/password-reset.js",
		snippet: "the notice could not be queued",
		reason: "fixed text and an error name, no value",
	},
	{
		file: "setup.js",
		snippet: "The password of the first administrator is not safe",
		reason: "fixed advice text, no password value",
	},
	{
		file: "lib/api-token-auth.js",
		snippet: "expiry audit failed",
		reason: "fixed text plus the error message, no token value",
	},
	{
		file: "lib/oidc-config.js",
		snippet: "client secret cannot be decrypted",
		reason: "fixed text that says the secret cannot be read, no secret value",
	},
	{
		file: "migrations/20261117120000_api_tokens.js",
		snippet: "npmpro_api_token table created",
		reason: "migration message that names a table, no value",
	},
	{
		file: "migrations/20261117120000_api_tokens.js",
		snippet: "audit_log token columns added",
		reason: "migration message that names columns, no value",
	},
	{
		file: "migrations/20261127130000_password_tokens.js",
		snippet: "npmpro_password_token table created",
		reason: "migration message that names a table, no value",
	},
];

const jsFiles = (dir) =>
	readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
		if (item.isDirectory()) {
			return SKIP.has(item.name) ? [] : jsFiles(join(dir, item.name));
		}
		return item.name.endsWith(".js") ? [join(dir, item.name)] : [];
	});

/** The text between the call's parentheses, strings and template literals skipped over. */
const argumentText = (source, from) => {
	let depth = 1;
	let i = from;
	while (i < source.length && depth > 0) {
		const ch = source[i];
		if (ch === '"' || ch === "'" || ch === "`") {
			i += 1;
			while (i < source.length && source[i] !== ch) {
				i += source[i] === "\\" ? 2 : 1;
			}
		} else if (ch === "(") {
			depth += 1;
		} else if (ch === ")") {
			depth -= 1;
		}
		i += 1;
	}
	return source.slice(from, i - 1);
};

const findings = () => {
	const found = [];
	for (const file of jsFiles(ROOT)) {
		const source = readFileSync(file, "utf8");
		for (const match of source.matchAll(CALL)) {
			const text = argumentText(source, match.index + match[0].length);
			if (WORDS.test(text)) {
				found.push({ file: relative(ROOT, file), snippet: `${match[0]}${text})`.replace(/\s+/gu, " ") });
			}
		}
	}
	return found;
};

describe("logger calls and secrets", () => {
	it("no logger call names a secret key unless it is listed with a reason", () => {
		const unlisted = findings().filter(
			(f) => !ALLOWED.some((a) => a.file === f.file && f.snippet.includes(a.snippet)),
		);
		assert.deepEqual(unlisted, []);
	});

	it("every allowlist entry still matches a call and has a reason", () => {
		const found = findings();
		for (const entry of ALLOWED) {
			assert.ok(entry.reason.length > 10, `reason for ${entry.snippet}`);
			assert.ok(
				found.some((f) => f.file === entry.file && f.snippet.includes(entry.snippet)),
				`stale allowlist entry ${entry.file}: ${entry.snippet}`,
			);
		}
	});

	it("the scan finds a call that names a key", () => {
		const source = 'logger.info("password", x);';
		const text = argumentText(source, source.indexOf("(") + 1);
		assert.match(text, PASSWORD);
	});
});
