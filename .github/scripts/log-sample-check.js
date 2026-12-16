// Part of the image smoke test (.github/workflows/docker.yml): sends real requests to a running NPMpro, once with the
// classic and once with the JSON log format, reads the lines nginx wrote and fails unless every line matches the field
// lists and the traffic parser. It also provokes a rate limit line in error.log and failed TLS handshakes in tls.log,
// which the CrowdSec parser of the hub reads. The logs settings are put back as they were found.
// Usage: CHECK_PASSWORD=... node .github/scripts/log-sample-check.js <base URL>
// Environment: CHECK_PASSWORD (admin password), CHECK_CONTAINER (container name, default npmpro), CHECK_HTTP_PORT and
// CHECK_HTTPS_PORT (the proxy ports on the host of the base URL, default 80 and 443), CHECK_SAMPLES_DIR (a folder for
// the lines and the values CrowdSec must read from them, see crowdsec-parser-check.sh), NODE_TLS_REJECT_UNAUTHORIZED=0.
// The instance must already be set up (the CSP check does that). Needs docker, and nc inside the container.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import tls from "node:tls";
import { ACCESS_FIELDS, LOG_FORMATS, STREAM_FIELDS, tokenizeClassic } from "../../backend/lib/log-format.js";
import { parseLogLine } from "../../backend/lib/traffic/parse.js";
import { fetchRetry } from "./fetch-retry.js";

const [base = "https://127.0.0.1:81"] = process.argv.slice(2);
const password = process.env.CHECK_PASSWORD;
if (!password) throw new Error("CHECK_PASSWORD is not set");
const container = process.env.CHECK_CONTAINER ?? "npmpro";
const proxyHost = new URL(base).hostname;
const httpPort = Number(process.env.CHECK_HTTP_PORT ?? 80);
const httpsPort = Number(process.env.CHECK_HTTPS_PORT ?? 443);
const LOG_DIR = "/data/nginx/logs";
const SAMPLE_HOST = "log-sample.check.example.com";
const LIMITED_HOST = "log-sample-limit.check.example.com";
// what the CrowdSec parser matches: the limit_req line of error.log and three kinds of failed handshakes in tls.log
const LIMIT_LINE = /^\S+ \S+ \[error\] \d+#\d+: \*\d+ limiting requests, excess: \d+\.\d+ by zone "[^"]*", client: (\S+), server: /;
// a TLS record with a client hello longer than allowed, and the first bytes of one, after which the client leaves
const OVERSIZED_HELLO = Buffer.from("160301000401ffffff", "hex");
const CUT_HELLO = Buffer.from("160301", "hex");
const TLS_PROBES = [
	{
		sub_type: "garbage",
		line: /^\S+ \S+ \[info\] \d+#\d+: \*\d+ client sent plain HTTP request to HTTPS port while [^,]+, client: (\S+), server: /,
		send: () => rawRequest(httpsPort, `GET / HTTP/1.1\r\nHost: ${proxyHost}\r\nConnection: close\r\n\r\n`, false),
	},
	{
		sub_type: "garbage",
		line: /^\S+ \S+ \[info\] \d+#\d+: \*\d+ SSL_do_handshake\(\) failed \(SSL: error:[0-9a-f]+:SSL routines:\w+:EXCESSIVE_MESSAGE_SIZE\) while SSL handshaking, client: (\S+), server: /,
		send: () => rawRequest(httpsPort, OVERSIZED_HELLO, false),
	},
	{
		sub_type: "closed",
		line: /^\S+ \S+ \[info\] \d+#\d+: \*\d+ peer closed connection in SSL handshake while SSL handshaking, client: (\S+), server: /,
		send: () => rawRequest(httpsPort, CUT_HELLO, false, true),
	},
];
// the stream's incoming port: below the Linux ephemeral range (32768 and up), the smoke container shares the runner's
// network (--network host), so a port in use there makes the reload fail
const STREAM_PORT_FIRST = 25000;
const STREAM_PORT_SPAN = 7000;
const STREAM_TRIES = 5;
// a save refused or not reloaded because the port is taken: another stream or NPMpro's own ports (400), or a bind that
// fails on the reload after nginx -t passed (the row is saved offline with the reload error)
const PORT_IN_USE = /in use|already uses the incoming port|NPMpro itself listens on|nginx reload failed/i;

// an answer with a JSON object or list (a stream list), the other answers are kept as text
const JSON_TEXT = /^[[{]/;

let cookie = "";

// the lines for the CrowdSec job: { file, line, want }, want holds the meta fields its parser must set
const samples = [];

async function call(method, path, body) {
	const headers = { cookie };
	if (body !== undefined) headers["content-type"] = "application/json";
	const answer = await fetchRetry(`${base}/api${path}`, {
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

const inContainer = (...command) => execFileSync("docker", ["exec", container, ...command], { encoding: "utf8" });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// the number of lines a log file has now, 0 before it exists
const lineCount = (file) => Number(inContainer("sh", "-c", `wc -l < ${file} 2>/dev/null || echo 0`).trim());
const linesAfter = (file, count) =>
	inContainer("sh", "-c", `tail -n +${count + 1} ${file} 2>/dev/null || true`)
		.split("\n")
		.filter((line) => line !== "");

// one raw request over a plain or TLS socket, the answer is not read; nginx may close or reset the connection (a
// request it answers with 444, or cannot read) and that is the answer. leave: close our side after the text
function rawRequest(port, text, secure, leave = false) {
	return new Promise((resolve) => {
		const socket = secure
			? tls.connect({ host: proxyHost, port, rejectUnauthorized: false })
			: net.connect({ host: proxyHost, port });
		socket.setTimeout(5000, () => socket.destroy());
		socket.on("error", resolve);
		socket.on("close", resolve);
		socket.on(secure ? "secureConnect" : "connect", () => (leave ? socket.end(text) : socket.write(text)));
		socket.on("data", () => {});
	});
}

// Sends until the log file has a new line that matches, and returns it: a save answers before the reload is over, so
// the first requests may still reach the old workers.
async function waitForLine(file, send, matches) {
	const before = lineCount(`${LOG_DIR}/${file}`);
	for (let attempt = 0; attempt < 30; attempt += 1) {
		await send();
		await pause(500);
		const line = linesAfter(`${LOG_DIR}/${file}`, before).find(matches);
		if (line !== undefined) return line;
	}
	throw new Error(`${file}: no expected line after 30 tries, the last ones: ${linesAfter(`${LOG_DIR}/${file}`, before).slice(-3).join("\n")}`);
}

const requestHost = (host) => () =>
	rawRequest(httpPort, `GET /log-sample HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`, false);

async function sendRequests() {
	await fetchRetry(`${base}/api`);
	await rawRequest(httpsPort, `GET / HTTP/1.1\r\nHost: ${proxyHost}\r\nConnection: close\r\n\r\n`, true);
	await rawRequest(httpPort, "GARBAGE\r\n\r\n", false);
	await rawRequest(httpPort, "GET / HTTP/1.0\r\n\r\n", false);
}

// true when nothing on this machine listens on the port (the default host listens on both IPv4 and IPv6)
function portFree(port) {
	return new Promise((resolve) => {
		const server = net.createServer();
		server.once("error", () => resolve(false));
		server.listen(port, () => server.close(() => resolve(true)));
	});
}

// Saves a TCP stream on a free port, another port when the save fails because the port is in use (STREAM_TRIES
// tries). A stream saved without a reload is deleted before the next try. Returns the saved row, which may be offline
// for another reason (an nginx -t error): the caller reports that.
async function createStream() {
	const taken = new Set((await must("GET", "/nginx/streams")).map((row) => Number(row.incoming_port)));
	const tried = [];
	for (let attempt = 0; attempt < STREAM_TRIES; attempt += 1) {
		const port = STREAM_PORT_FIRST + Math.floor(Math.random() * STREAM_PORT_SPAN);
		if (taken.has(port) || !(await portFree(port))) {
			tried.push(`${port}: in use on the runner or by a stream`);
			continue;
		}
		const done = await call("POST", "/nginx/streams", {
			incoming_port: String(port),
			forwarding_host: "127.0.0.1",
			forwarding_port: "9",
			tcp_forwarding: true,
			udp_forwarding: false,
		});
		const saved = done.status >= 200 && done.status < 300;
		if (saved && !(done.json.npmpro_nginx_online === false && PORT_IN_USE.test(done.json.npmpro_nginx_err))) {
			return done.json;
		}
		const message = saved ? done.json.npmpro_nginx_err : (done.json?.error?.message ?? done.text);
		const savedId = saved ? done.json.id : done.json?.error?.saved_id;
		if (savedId !== undefined) await must("DELETE", `/nginx/streams/${savedId}`);
		if (!PORT_IN_USE.test(message)) throw new Error(`POST /nginx/streams on ${port}: ${done.status} ${message}`);
		tried.push(`${port}: ${message}`);
	}
	throw new Error(`no free stream port after ${STREAM_TRIES} tries: ${tried.join("; ")}`);
}

async function streamRequest(failures) {
	const stream = await createStream();
	try {
		if (stream.npmpro_nginx_online === false)
			failures.push(`stream on ${stream.incoming_port}: ${stream.npmpro_nginx_err}`);
		inContainer("sh", "-c", `echo hello | nc -w 1 127.0.0.1 ${Number(stream.incoming_port)} > /dev/null || true`);
	} finally {
		await must("DELETE", `/nginx/streams/${stream.id}`);
	}
	return stream;
}

// the field values of a line, or null when it does not have the fields of its format
function fieldsOf(format, line, fields) {
	if (format === "classic") return tokenizeClassic(line, fields);
	try {
		const parsed = JSON.parse(line);
		const names = fields.map((item) => item.name);
		return JSON.stringify(Object.keys(parsed)) === JSON.stringify(names) ? parsed : null;
	} catch {
		return null;
	}
}

// A request without a Host header has no host to count, so the traffic parser reads no record from it
const hasRecord = (fields) => fields.host !== "";

function checkLines(format, kind, lines, fields, failures) {
	for (const line of lines) {
		const values = fieldsOf(format, line, fields);
		if (values === null) {
			failures.push(`${format} ${kind} line without its fields: ${line}`);
		} else if (kind === "access" && hasRecord(values) && parseLogLine(line) === null) {
			failures.push(`${format} access line the parser cannot read: ${line}`);
		}
	}
	if (lines.length === 0) failures.push(`${format} ${kind} log: no new line`);
}

// Waits until nginx writes the format: the reload of the setting may finish after the answer, and a request sent
// meanwhile is logged in the old format. A malformed request is the probe.
async function waitForFormat(format) {
	const isJson = (line) => line.startsWith("{");
	for (let attempt = 0; attempt < 30; attempt += 1) {
		const before = lineCount(`${LOG_DIR}/access.log`);
		await rawRequest(httpPort, "GARBAGE\r\n\r\n", false);
		await pause(500);
		const [last] = linesAfter(`${LOG_DIR}/access.log`, before).slice(-1);
		if (last !== undefined && isJson(last) === (format === "json")) return;
	}
	throw new Error(`nginx still writes the other format than ${format} after 15 seconds`);
}

// A request to a 404 host and a malformed one, and the stream line: what CrowdSec must read from them. The values come
// from what was sent, not from the line; only the client address is the one nginx logged.
async function sampleFormat(format, host, stream, streamLines) {
	const client = (line, fields) => {
		const address = fieldsOf(format, line, fields)?.remote_addr;
		if (!address) throw new Error(`${format}: no client address in: ${line}`);
		return address;
	};
	const line = await waitForLine("access.log", requestHost(SAMPLE_HOST), (text) => text.includes("GET /log-sample HTTP/1.1"));
	samples.push({
		file: "access.log",
		line,
		want: {
			log_type: "http_access-log",
			source_ip: client(line, ACCESS_FIELDS),
			http_status: "404",
			target_fqdn: SAMPLE_HOST,
			host_id: `dead-${host.id}`,
		},
	});
	const garbage = await waitForLine(
		"access.log",
		() => rawRequest(httpPort, "GARBAGE\r\n\r\n", false),
		(text) => text.includes("GARBAGE"),
	);
	samples.push({
		file: "access.log",
		line: garbage,
		want: { log_type: "http_access-log", source_ip: client(garbage, ACCESS_FIELDS), http_status: "400" },
	});
	const streamLine = streamLines.find((text) => text.includes(`stream-${stream.id}`));
	if (streamLine === undefined) throw new Error(`${format} stream log: no line of stream-${stream.id}`);
	samples.push({
		file: "stream.log",
		line: streamLine,
		want: {
			log_type: "npmpro_stream-log",
			source_ip: client(streamLine, STREAM_FIELDS),
			stream_id: `stream-${stream.id}`,
			target_port: String(stream.incoming_port),
		},
	});
}

// 127.0.0.1 is limited only with npmpro_rate_limit_private; one request a minute and no burst, so the second is refused
async function sampleRateLimit() {
	const host = await must("POST", "/nginx/dead-hosts", {
		domain_names: [LIMITED_HOST],
		npmpro_rate_limit_enabled: true,
		npmpro_rate_limit_rate: 1,
		npmpro_rate_limit_unit: "m",
		npmpro_rate_limit_burst: 0,
		npmpro_rate_limit_private: true,
	});
	try {
		const line = await waitForLine(
			"error.log",
			requestHost(LIMITED_HOST),
			(text) => LIMIT_LINE.test(text) && text.includes(`host: "${LIMITED_HOST}"`),
		);
		samples.push({
			file: "error.log",
			line,
			want: {
				log_type: "http_error-log",
				sub_type: "req_limit_exceeded",
				source_ip: LIMIT_LINE.exec(line)[1],
				target_fqdn: LIMITED_HOST,
			},
		});
		console.log(`rate limit: ${line}`);
	} finally {
		// a failed delete is reported with the failures, it must not replace the error of the try block
		try {
			await must("DELETE", `/nginx/dead-hosts/${host.id}`);
		} catch (err) {
			failures.push(`could not delete the rate limit host: ${err.message}`);
		}
	}
}

async function sampleHandshakes() {
	await must("PUT", "/settings/runtime/logs", { tls_handshake_log: true });
	for (const probe of TLS_PROBES) {
		const line = await waitForLine("tls.log", probe.send, (text) => probe.line.test(text));
		samples.push({
			file: "tls.log",
			line,
			want: {
				log_type: "npmpro_tls-handshake",
				sub_type: probe.sub_type,
				source_ip: probe.line.exec(line)[1],
				tls_transport: "tcp",
			},
		});
		console.log(`TLS handshake: ${line}`);
	}
}

// the lines per log file, as CrowdSec reads them, and samples.json for crowdsec-explain-check.js
function writeSamples(folder) {
	mkdirSync(folder, { recursive: true });
	for (const file of new Set(samples.map((sample) => sample.file))) {
		const lines = samples.filter((sample) => sample.file === file).map((sample) => sample.line);
		writeFileSync(path.join(folder, file), `${lines.join("\n")}\n`);
	}
	writeFileSync(path.join(folder, "samples.json"), JSON.stringify(samples, null, "\t"));
}

async function checkFormat(format, host, failures) {
	await must("PUT", "/settings/runtime/logs", { log_format: format });
	await waitForFormat(format);
	const accessBefore = lineCount(`${LOG_DIR}/access.log`);
	const streamBefore = lineCount(`${LOG_DIR}/stream.log`);
	await sendRequests();
	const sent = await streamRequest(failures);
	await pause(1000);
	const access = linesAfter(`${LOG_DIR}/access.log`, accessBefore);
	const stream = linesAfter(`${LOG_DIR}/stream.log`, streamBefore);
	checkLines(format, "access", access, ACCESS_FIELDS, failures);
	checkLines(format, "stream", stream, STREAM_FIELDS, failures);
	console.log(`${format}: ${access.length} access lines, ${stream.length} stream lines`);
	// the request to the admin UI and the one by IP to the HTTPS port are the first two lines
	console.log(`${format} access: ${access.find((line) => line.includes("GARBAGE")) ?? access[0]}`);
	console.log(`${format} stream: ${stream[0]}`);
	await sampleFormat(format, host, sent, stream);
}

await login();
const saved = await must("GET", "/settings/runtime/logs");
const failures = [];
let sampleHost = null;
try {
	await must("PUT", "/settings/runtime/logs", { write_log_files: true });
	sampleHost = await must("POST", "/nginx/dead-hosts", { domain_names: [SAMPLE_HOST] });
	await pause(1000);
	for (const format of LOG_FORMATS) await checkFormat(format, sampleHost, failures);
	await sampleRateLimit();
	await sampleHandshakes();
	if (process.env.CHECK_SAMPLES_DIR) writeSamples(process.env.CHECK_SAMPLES_DIR);
} catch (error) {
	failures.push(String(error));
} finally {
	// a failed restore is reported with the failures before it, not instead of them
	try {
		if (sampleHost) await must("DELETE", `/nginx/dead-hosts/${sampleHost.id}`);
	} catch (err) {
		failures.push(`could not delete the sample host: ${err.message}`);
	}
	try {
		await must("PUT", "/settings/runtime/logs", {
			log_format: saved.log_format,
			tls_handshake_log: saved.tls_handshake_log,
			write_log_files: saved.write_log_files,
		});
	} catch (err) {
		failures.push(`could not restore the logs settings: ${err.message}`);
	}
}

if (failures.length > 0) {
	console.error(failures.join("\n"));
	process.exit(1);
}
console.log("the real log lines of both formats match the field lists and the parser, and the rate limit and TLS lines came");
