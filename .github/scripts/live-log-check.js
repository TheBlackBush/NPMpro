// Part of the image smoke test (.github/workflows/docker.yml): opens the live log stream through nginx and fails unless
// the open comment and the live event arrive within 2 seconds (a buffering proxy holds them back), for the error log
// and for the backend log, and the same URL without a cookie answers 401. The Write log files setting is put back as
// it was found.
// Usage: CHECK_PASSWORD=... node .github/scripts/live-log-check.js <base URL>
// Environment: CHECK_PASSWORD (admin password), NODE_TLS_REJECT_UNAUTHORIZED=0.
// The instance must already be set up (the CSP check does that).
import process from "node:process";
import { fetchRetry } from "./fetch-retry.js";

const [base = "https://127.0.0.1:81"] = process.argv.slice(2);
const password = process.env.CHECK_PASSWORD;
if (!password) throw new Error("CHECK_PASSWORD is not set");
const STREAM_URL = `${base}/api/monitoring/logs/stream?source=error&history=1`;
const DEADLINE_MS = 2000;
const BACKEND_URL = `${base}/api/monitoring/logs/stream?source=backend&history=1`;
// the longest any request may take before the check fails instead of hanging
const REQUEST_MS = 10000;
const STREAM_MS = 5000;

// an answer with a JSON object or list, the other answers are kept as text
const JSON_TEXT = /^[[{]/u;

let cookie = "";

async function call(method, path, body) {
	const headers = { cookie };
	if (body !== undefined) headers["content-type"] = "application/json";
	const answer = await fetchRetry(`${base}/api${path}`, {
		method,
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: AbortSignal.timeout(REQUEST_MS),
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

// Opens the stream and reads until both marks have arrived. The deadline of DEADLINE_MS runs from the response
// headers, the whole request ends after STREAM_MS. Returns the time of each mark in milliseconds since the headers,
// null for one that did not arrive, and whether the stream ended before both arrived.
async function openStream(url = STREAM_URL) {
	const controller = new AbortController();
	const overall = setTimeout(() => controller.abort(), STREAM_MS);
	const marks = { open: null, live: null, ended: false };
	let deadline;
	let text = "";
	try {
		const answer = await fetchRetry(url, { headers: { cookie }, signal: controller.signal });
		if (answer.status !== 200) throw new Error(`stream: ${answer.status} ${await answer.text()}`);
		const started = performance.now();
		deadline = setTimeout(() => controller.abort(), DEADLINE_MS);
		const reader = answer.body.getReader();
		const decoder = new TextDecoder();
		while (marks.open === null || marks.live === null) {
			const { done, value } = await reader.read();
			if (done) {
				marks.ended = true;
				break;
			}
			text += decoder.decode(value, { stream: true });
			const elapsed = Math.round(performance.now() - started);
			if (marks.open === null && text.includes(": open")) marks.open = elapsed;
			if (marks.live === null && text.includes("event: live")) marks.live = elapsed;
		}
	} catch (error) {
		if (error.name !== "AbortError") throw error;
	} finally {
		clearTimeout(overall);
		clearTimeout(deadline);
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
	const missing = [marks.open === null && '": open"', marks.live === null && '"event: live"'].filter(Boolean);
	if (missing.length > 0) {
		failures.push(
			marks.ended
				? `the stream ended before ${missing.join(" and ")} arrived`
				: `no ${missing.join(" and ")} within ${DEADLINE_MS} ms of the response headers (the proxy buffers the stream?)`,
		);
	}
	// the backend source needs no setting: it is available whatever the logs settings are
	const backend = await openStream(BACKEND_URL);
	console.log(
		`backend stream: open after ${backend.open ?? "never"} ms, live event after ${backend.live ?? "never"} ms`,
	);
	if (backend.open === null || backend.live === null) {
		failures.push(`the backend stream did not send its open comment and live event within ${DEADLINE_MS} ms`);
	}
	const anonymous = await fetchRetry(STREAM_URL, {
		signal: AbortSignal.timeout(REQUEST_MS),
	});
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
