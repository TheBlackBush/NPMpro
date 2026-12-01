// Part of the image smoke test (.github/workflows/docker.yml): opens the live log stream through nginx and fails unless
// the open comment and the live event arrive within 2 seconds (a buffering proxy holds them back) and the same URL
// without a cookie answers 401. The Write log files setting is put back as it was found.
// Usage: CHECK_PASSWORD=... node .github/scripts/live-log-check.js <base URL>
// Environment: CHECK_PASSWORD (admin password), NODE_TLS_REJECT_UNAUTHORIZED=0.
// The instance must already be set up (the CSP check does that).
import process from "node:process";

const [base = "https://127.0.0.1:81"] = process.argv.slice(2);
const password = process.env.CHECK_PASSWORD;
if (!password) throw new Error("CHECK_PASSWORD is not set");
const STREAM_URL = `${base}/api/monitoring/logs/stream?source=error&history=1`;
const DEADLINE_MS = 2000;

// an answer with a JSON object or list, the other answers are kept as text
const JSON_TEXT = /^[[{]/u;

let cookie = "";

async function call(method, path, body) {
	const headers = { cookie, connection: "close" };
	if (body !== undefined) headers["content-type"] = "application/json";
	const answer = await fetch(`${base}/api${path}`, {
		method,
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const text = await answer.text();
	return { status: answer.status, text, json: JSON_TEXT.test(text) ? JSON.parse(text) : null, answer };
}

async function must(method, path, body) {
	const done = await call(method, path, body);
	if (done.status < 200 || done.status >= 300) throw new Error(`${method} ${path}: ${done.status} ${done.text}`);
	return done.json;
}

async function login() {
	const done = await call("POST", "/tokens", { identity: "admin@example.com", secret: password });
	if (done.status !== 200) throw new Error(`login: ${done.status} ${done.text}`);
	cookie = done.answer.headers
		.getSetCookie()
		.map((line) => line.split(";")[0])
		.join("; ");
	if (!cookie) throw new Error("login: no cookie");
}

// Opens the stream and reads until both marks have arrived or the deadline has passed. Returns the elapsed time of
// each mark in milliseconds, null for one that did not arrive.
async function openStream() {
	const controller = new AbortController();
	const started = performance.now();
	const timer = setTimeout(() => controller.abort(), DEADLINE_MS);
	const marks = { open: null, live: null };
	let text = "";
	try {
		const answer = await fetch(STREAM_URL, { headers: { cookie }, signal: controller.signal });
		if (answer.status !== 200) throw new Error(`stream: ${answer.status} ${await answer.text()}`);
		const reader = answer.body.getReader();
		const decoder = new TextDecoder();
		while (marks.open === null || marks.live === null) {
			const { done, value } = await reader.read();
			if (done) break;
			text += decoder.decode(value, { stream: true });
			const elapsed = Math.round(performance.now() - started);
			if (marks.open === null && text.includes(": open")) marks.open = elapsed;
			if (marks.live === null && text.includes("event: live")) marks.live = elapsed;
		}
	} catch (error) {
		if (error.name !== "AbortError") throw error;
	} finally {
		clearTimeout(timer);
		controller.abort();
	}
	return marks;
}

await login();
const saved = await must("GET", "/settings/runtime/logs");
const failures = [];
try {
	if (!saved.write_log_files) await must("PUT", "/settings/runtime/logs", { write_log_files: true });
	const marks = await openStream();
	console.log(`stream: open after ${marks.open ?? "never"} ms, live event after ${marks.live ?? "never"} ms`);
	if (marks.open === null)
		failures.push(`no ": open" comment within ${DEADLINE_MS} ms (the proxy buffers the stream?)`);
	if (marks.live === null) failures.push(`no "event: live" within ${DEADLINE_MS} ms (the proxy buffers the stream?)`);
	const anonymous = await fetch(STREAM_URL, { headers: { connection: "close" } });
	await anonymous.body?.cancel();
	console.log(`stream without a cookie: ${anonymous.status}`);
	if (anonymous.status !== 401) failures.push(`the stream without a cookie answered ${anonymous.status}, not 401`);
} catch (error) {
	failures.push(String(error));
} finally {
	// a failed restore is reported with the failures before it, not instead of them
	try {
		if (!saved.write_log_files) await must("PUT", "/settings/runtime/logs", { write_log_files: false });
	} catch (err) {
		failures.push(`could not restore the logs settings: ${err.message}`);
	}
}

if (failures.length > 0) {
	console.error(failures.join("\n"));
	process.exit(1);
}
console.log("the live log stream reaches the client at once and needs a sign-in");
