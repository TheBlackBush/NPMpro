import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test as it } from "node:test";
import { networkError } from "./ApiError.js";
import { handlePreloadError } from "./ChunkReload.js";
import {
	answerLost,
	asksForDatabase,
	canRetryWithoutCustom,
	findLostMove,
	isExpired,
	KINDS,
	keyed,
	lostMoveAnswer,
	needsServerGuide,
	offersUsernames,
	openMigration,
	PROJECTS,
	reasonText,
	resultKinds,
	splitNotes,
	stepsFor,
	takenKinds,
	takeoverError,
	unlisted,
} from "./Migration.js";

const WIKI = /^https:\/\/github\.com\/TheBlackBush\/NPMpro\/wiki\/\w/u;
const failure = (id) => ({ payload: { error: { message_i18n: id } } });
const counts = Object.fromEntries(KINDS.map(([key]) => [key, 1]));
const preview = { counts: { ...counts, streams: 0 }, items: { proxyHosts: ["a.example.com"] } };

it("only an instance on its own SQLite file is asked for a database", () => {
	assert.equal(asksForDatabase({ source: "default" }), true);
	for (const source of ["env", "file"]) {
		assert.equal(asksForDatabase({ source }), false);
		assert.deepEqual(stepsFor({ source }), ["source", "preview", "result"]);
	}
	assert.equal(asksForDatabase(undefined), false);
});

it("the list follows the two switches and leaves empty kinds out", () => {
	const keys = (choices) => takenKinds(preview, choices).map(({ key }) => key);
	assert.equal(keys({ users: true, customNginx: true }).length, KINDS.length - 1);
	assert.deepEqual(
		["users", "customNginx", "streams"].filter((key) => keys({ users: false, customNginx: false }).includes(key)),
		[],
	);
	assert.deepEqual(takenKinds(preview, { users: true, customNginx: true })[0].names, ["a.example.com"]);
});

it("the default site has no names: its items are setting values", () => {
	const withSite = {
		counts: { ...counts, settingsDefaultSite: 1 },
		items: { settingsDefaultSite: ["404", "redirect"] },
	};
	const [site] = takenKinds(withSite, { users: false, customNginx: false }).filter(
		({ key }) => key === "settingsDefaultSite",
	);
	assert.equal(site.count, 1);
	assert.deepEqual(site.names, []);
});

it("notes that need something from the user are apart, an unknown one too", () => {
	const { changed, attention } = splitNotes([
		{ code: "cache-assets" },
		{ code: "provider-missing" },
		{ code: "new" },
	]);
	assert.deepEqual(
		changed.map(({ code }) => code),
		["cache-assets"],
	);
	assert.deepEqual(
		attention.map(({ code }) => code),
		["provider-missing", "new"],
	);
});

it("a retry without the custom files needs custom files and an nginx error", () => {
	const nginx = failure("backup.error.nginx-failed");
	assert.equal(canRetryWithoutCustom(nginx, { customNginx: true }, preview), true);
	assert.equal(canRetryWithoutCustom(nginx, { customNginx: false }, preview), false);
	assert.equal(canRetryWithoutCustom(failure("backup.error.busy"), { customNginx: true }, preview), false);
	assert.equal(isExpired(failure("backup.error.token-expired")), true);
	assert.equal(isExpired(failure("migration.error.session-expired")), true);
	assert.equal(isExpired(new Error("network")), false);
});

it("the reasons are joined by their labels", () => {
	assert.equal(
		reasonText(["streams", "users"], (id) => id.toUpperCase()),
		"STREAMS, USERS",
	);
});

it("the commands stop the container, read it read-only and keep the file private", () => {
	for (const { command, file } of Object.values(PROJECTS)) {
		assert.ok(command.startsWith("docker stop "));
		assert.ok(command.includes(":ro ") && command.includes("umask 077") && command.endsWith(`> ${file})`));
	}
});

it("names that repeat get keys of their own", () => {
	const keys = keyed(["a", "b", "a"]).map(({ key }) => key);
	assert.equal(new Set(keys).size, 3);
	assert.deepEqual(
		keyed([{ email: "x" }], (user) => user.email),
		[{ key: "0:x", item: { email: "x" } }],
	);
});

it("a cut list says how many are not shown, a kind without a list nothing", () => {
	assert.equal(unlisted(["a", "b"], 5), 3);
	assert.equal(unlisted(["a"], 1), 0);
	assert.equal(unlisted([], 1), 0);
});

it("every error and note of the backend has a text, and every such text a code", () => {
	const backend = new URL("../../../backend/", import.meta.url);
	const folder = new URL("lib/migration/", backend);
	const sources = [new URL("internal/migration.js", backend), ...readdirSync(folder).map((f) => new URL(f, folder))]
		.map((file) => readFileSync(file, "utf8"))
		.join("\n");
	const texts = Object.keys(JSON.parse(readFileSync(new URL("../../translations/ui/en.json", import.meta.url))));
	const textsOf = (prefix) => texts.filter((id) => id.startsWith(prefix)).map((id) => id.slice(prefix.length));
	const codesOf = (pattern) => [...new Set([...sources.matchAll(pattern)].map((match) => match.groups.code))];
	const inOrder = (list) => list.sort((one, other) => one.localeCompare(other));
	const errors = codesOf(/new MigrationError\(\s*"(?<code>[a-z-]+)"/gu);
	const notes = codesOf(/\bcode: "(?<code>[a-z-]+)"/gu);
	assert.deepEqual(inOrder(textsOf("migration.error.")), inOrder(errors));
	assert.deepEqual(inOrder(textsOf("migration.note.")), inOrder(notes));
});

it("an apply without an answer of the backend leaves the outcome open", () => {
	// fetch without an answer, the upload path's own error, and the 502 or 504 page of nginx (base.js, readPayload)
	for (const error of [new TypeError("Failed to fetch"), networkError(), { payload: {}, status: 504 }]) {
		assert.equal(answerLost(error), true);
	}
	assert.equal(answerLost(failure("backup.error.nginx-failed")), false);
	assert.equal(answerLost({ payload: { error: { message: "Internal Error" } } }), false);
});

it("a move request without an answer: follows the running move, else says done or that it cannot tell", () => {
	const move = { id: "m1", state: "running", target: { engine: "postgres" } };
	assert.deepEqual(lostMoveAnswer({ engine: "sqlite", move }, "postgres"), { moveId: "m1" });
	assert.deepEqual(lostMoveAnswer({ engine: "postgres", move: null }, "postgres"), { result: "restarted" });
	// no move yet, another engine's move, a failed one: nothing to go by
	for (const database of [
		null,
		{ engine: "sqlite", move: null },
		{ engine: "sqlite", move: { ...move, target: { engine: "mysql" } } },
		{ engine: "sqlite", move: { ...move, state: "failed" } },
	]) {
		assert.deepEqual(lostMoveAnswer(database, "postgres"), { result: "unknown" });
	}
});

// answers one read after another; the pause between them is over at once, the limit only when the test says so
const lostRead = (script) => {
	const calls = { reads: 0, pauses: [] };
	let expire;
	return {
		calls,
		expire: () => expire(),
		options: {
			engine: "postgres",
			read: () => {
				const answer = script[Math.min(calls.reads, script.length - 1)];
				calls.reads += 1;
				return answer();
			},
			wait: (ms) => {
				if (ms === 30_000) {
					return new Promise((resolve) => {
						expire = resolve;
					});
				}
				calls.pauses.push(ms);
				return new Promise((resolve) => setImmediate(resolve));
			},
			stopped: () => false,
		},
	};
};
const running = { id: "m1", state: "running", target: { engine: "postgres" } };
const answers = (database) => () => Promise.resolve(database);
const down = () => Promise.reject(networkError());

it("asks again until the lost move shows up: a failed read and no move yet prove nothing", async () => {
	const database = { engine: "sqlite", move: running };
	const lost = lostRead([down, answers({ engine: "sqlite", move: null }), answers(database)]);
	assert.deepEqual(await findLostMove(lost.options), { moveId: "m1", database });
	assert.deepEqual(lost.calls, { reads: 3, pauses: [1000, 1000] });
	const done = lostRead([down, answers({ engine: "postgres", move: null })]);
	assert.equal((await findLostMove(done.options)).result, "restarted");
	assert.equal(done.calls.reads, 2);
});

it("gives a lost move up after 30 seconds, also while a read hangs, and asks no more", async () => {
	for (const answer of [answers({ engine: "sqlite", move: null }), down, () => new Promise(() => undefined)]) {
		const lost = lostRead([answer]);
		const found = findLostMove(lost.options);
		// biome-ignore lint/performance/noAwaitInLoops: one case after another
		await new Promise((resolve) => setTimeout(resolve, 5));
		lost.expire();
		assert.deepEqual(await found, { result: "unknown" });
		const { reads } = lost.calls;
		await new Promise((resolve) => setTimeout(resolve, 5));
		assert.equal(lost.calls.reads, reads);
	}
});

it("stops asking once the window is gone", async () => {
	const lost = lostRead([down]);
	let gone = false;
	const found = findLostMove({ ...lost.options, stopped: () => gone });
	await new Promise((resolve) => setTimeout(resolve, 5));
	gone = true;
	assert.equal(await found, null);
	const { reads } = lost.calls;
	await new Promise((resolve) => setTimeout(resolve, 5));
	assert.equal(lost.calls.reads, reads);
});

it("usernames are offered once no move can change the database any more", () => {
	assert.equal(offersUsernames(null, false), true);
	assert.equal(offersUsernames({ result: "restarted" }, false), true);
	// a move runs, or is about to
	assert.equal(offersUsernames(null, true), false);
	assert.equal(offersUsernames({ result: "failed" }, true), false);
	// it can be tried again, or may still run: a name saved now could stay in the database that is left
	for (const result of ["failed", "timeout", "unknown"]) {
		assert.equal(offersUsernames({ result }, false), false, result);
	}
});

it("the result counts the custom files too: the answer of the takeover has no rows for them", () => {
	const taken = { counts: { proxyHosts: 2, users: 0 } };
	const found = (customNginx) =>
		resultKinds(taken, { counts: { customNginx: 3 } }, { customNginx }).map(({ key, count }) => [key, count]);
	assert.deepEqual(found(true), [
		["proxyHosts", 2],
		["customNginx", 3],
	]);
	assert.deepEqual(found(false), [["proxyHosts", 2]]);
});

it("words the errors of a restore as those of a takeover", () => {
	const idOf = (error) => takeoverError(error)?.payload?.error?.message_i18n;
	for (const [from, to] of [
		["backup.error.token-expired", "migration.error.session-expired"],
		["backup.error.nginx-failed", "migration.failed.nginx"],
		["backup.error.restore-failed", "migration.failed.restore"],
		["backup.error.rollback-failed", "migration.failed.rollback"],
		["backup.error.busy", "migration.failed.busy"],
		["migration.error.not-empty", "migration.error.not-empty"],
	]) {
		assert.equal(idOf(failure(from)), to);
	}
	const own = new Error("migration.error.too-large");
	assert.equal(takeoverError(own), own);
	assert.equal(takeoverError(null), null);
});

it("a window that cannot be loaded does not reload the page, the caller says so", async () => {
	// node cannot resolve the window: the load fails here as a missing chunk does
	const opening = openMigration();
	const reloads = [];
	const storage = { getItem: () => null, setItem: () => undefined };
	assert.equal(
		handlePreloadError(storage, () => reloads.push(1)),
		false,
	);
	await assert.rejects(opening);
	assert.deepEqual(reloads, []);
});

it("only an installation without SQLite is sent to the guide of its project", () => {
	assert.equal(needsServerGuide(failure("migration.error.no-sqlite")), true);
	assert.equal(needsServerGuide(failure("migration.error.nothing-found")), false);
	assert.equal(needsServerGuide(null), false);
	for (const { guide } of Object.values(PROJECTS)) assert.match(guide, WIKI);
});
