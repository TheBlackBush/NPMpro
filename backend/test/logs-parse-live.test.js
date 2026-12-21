import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fieldsOf } from "../lib/logs/parse-live.js";

const TIME = "01/Dec/2026:12:04:30 +0000";
const MS = Date.UTC(2026, 11, 1, 12, 4, 30);

const ACCESS = {
	time_local: TIME,
	host: "app.example.com",
	remote_addr: "203.0.113.7",
	request_time: "0.012",
	request: "GET /a?[hidden] HTTP/2.0",
	status: "200",
	bytes_sent: "512",
	http_referer: "[hidden]",
	http_user_agent: "curl/8",
	remote_user: "bob",
	sent_http_content_type: "text/html",
	ssl_protocol: "TLSv1.3",
	ssl_cipher: "TLS_AES_128_GCM_SHA256",
	ssl_curve: "X25519",
	upstream_cache_status: "-",
	server_port: "443",
	server_name: "app.example.com",
	host_id: "proxy-7",
	request_id: "abc",
	connection: "9",
	upstream_status: "200",
	upstream_response_time: "0.010",
};

const STREAM = {
	time_local: TIME,
	server_port: "3306",
	remote_addr: "203.0.113.9",
	protocol: "TCP",
	ssl_preread_protocol: "TLSv1.3",
	status: "200",
	bytes_sent: "100",
	bytes_received: "200",
	session_time: "1.500",
	stream_id: "stream-3",
};

const classic = (data, count) => {
	const quoted = new Set([
		"request",
		"http_referer",
		"http_user_agent",
		"remote_user",
		"sent_http_content_type",
		"server_name",
		"upstream_status",
		"upstream_response_time",
	]);
	return Object.entries(data)
		.slice(0, count)
		.map(([key, value]) => {
			if (key === "time_local") {
				return `[${value}]`;
			}
			return quoted.has(key) ? `"${value}"` : value;
		})
		.join(" ");
};

const EXPECTED_ACCESS = {
	time: MS,
	host: "app.example.com",
	hostId: "proxy-7",
	ip: "203.0.113.7",
	method: "GET",
	target: "/a?[hidden]",
	status: 200,
	bytes: 512,
	requestTime: 0.012,
	userAgent: "curl/8",
	remoteUser: "bob",
};

describe("access", () => {
	it("classic line with the host id", () => {
		assert.deepEqual(fieldsOf("access", classic(ACCESS, 22)), EXPECTED_ACCESS);
	});

	it("classic line from before the host id was added", () => {
		const out = fieldsOf("access", classic(ACCESS, 16));
		assert.equal(out.hostId, undefined);
		assert.deepEqual({ ...out, hostId: "proxy-7" }, EXPECTED_ACCESS);
	});

	it("older classic line that ends after the cache status", () => {
		const out = fieldsOf("access", classic(ACCESS, 15));
		assert.equal(out.hostId, undefined);
		assert.deepEqual({ ...out, hostId: "proxy-7" }, EXPECTED_ACCESS);
	});

	it("IPv6 client, classic and JSON", () => {
		const data = { ...ACCESS, remote_addr: "2001:db8::1" };
		assert.equal(fieldsOf("access", classic(data, 22)).ip, "2001:db8::1");
		assert.equal(fieldsOf("access", JSON.stringify(data)).ip, "2001:db8::1");
	});

	it("a host with a port is kept as written", () => {
		const data = { ...ACCESS, host: "app.example.com:8443" };
		assert.equal(fieldsOf("access", classic(data, 22)).host, "app.example.com:8443");
		assert.equal(fieldsOf("access", JSON.stringify(data)).host, "app.example.com:8443");
	});

	it("escaped quotes in the user agent stay as nginx wrote them", () => {
		const hex = fieldsOf("access", classic({ ...ACCESS, http_user_agent: String.raw`a\x22b` }, 22));
		assert.equal(hex.userAgent, String.raw`a\x22b`);
		const slash = fieldsOf("access", classic({ ...ACCESS, http_user_agent: String.raw`a\"b` }, 22));
		assert.equal(slash.userAgent, String.raw`a\"b`);
	});

	it("JSON line", () => {
		assert.deepEqual(fieldsOf("access", JSON.stringify(ACCESS)), EXPECTED_ACCESS);
	});

	it("empty values: '-' agent and user, '-' request time", () => {
		const out = fieldsOf(
			"access",
			classic({ ...ACCESS, http_user_agent: "-", remote_user: "-", request_time: "-", host_id: "-" }, 22),
		);
		assert.equal(out.userAgent, "");
		assert.equal(out.remoteUser, "");
		assert.equal(out.requestTime, null);
		assert.equal(out.hostId, "");
	});

	it("a request that is not a request line has no method", () => {
		const out = fieldsOf("access", classic({ ...ACCESS, request: "-" }, 22));
		assert.equal(out.method, "");
		assert.equal(out.target, "");
	});

	it("userinfo of an absolute target is removed and the target is cut", () => {
		const out = fieldsOf("access", classic({ ...ACCESS, request: "GET http://bob:pw@x.example/a HTTP/1.1" }, 22));
		assert.equal(out.target, "http://x.example/a");
		const long = fieldsOf("access", classic({ ...ACCESS, request: `GET /${"a".repeat(3000)} HTTP/1.1` }, 22));
		assert.equal(long.target.length, 2000);
	});
});

describe("stream", () => {
	const EXPECTED = {
		time: MS,
		streamId: "stream-3",
		port: 3306,
		ip: "203.0.113.9",
		protocol: "TLSv1.3",
		status: 200,
		sent: 100,
		received: 200,
		duration: 1.5,
	};
	const slog = (data) =>
		Object.entries(data)
			.map(([k, v]) => (k === "time_local" ? `[${v}]` : v))
			.join(" ");

	it("slog line", () => {
		assert.deepEqual(fieldsOf("stream", slog(STREAM)), EXPECTED);
	});

	it("sjson line", () => {
		assert.deepEqual(fieldsOf("stream", JSON.stringify(STREAM)), EXPECTED);
	});

	it("empty preread protocol", () => {
		const out = fieldsOf("stream", slog({ ...STREAM, ssl_preread_protocol: "" }));
		assert.equal(out.protocol, "");
		assert.equal(out.status, 200);
		assert.equal(fieldsOf("stream", JSON.stringify({ ...STREAM, ssl_preread_protocol: "" })).protocol, "");
	});

	it("an empty port is null", () => {
		assert.equal(fieldsOf("stream", slog({ ...STREAM, server_port: "" })).port, null);
	});
});

describe("not parsed", () => {
	it("garbage", () => {
		assert.equal(fieldsOf("access", "hello world"), undefined);
		assert.equal(fieldsOf("access", "{not json"), undefined);
		assert.equal(fieldsOf("stream", "hello world"), undefined);
		assert.equal(fieldsOf("access", "{}"), undefined);
	});

	it("an access line is not a stream line and the other way round", () => {
		assert.equal(fieldsOf("stream", classic(ACCESS, 22)), undefined);
		assert.equal(fieldsOf("stream", JSON.stringify(ACCESS)), undefined);
		assert.equal(fieldsOf("access", classic(STREAM, 10)), undefined);
		assert.equal(fieldsOf("access", JSON.stringify(STREAM)), undefined);
	});

	it("other sources", () => {
		assert.equal(fieldsOf("error", classic(ACCESS, 22)), undefined);
		assert.equal(fieldsOf("tls", classic(ACCESS, 22)), undefined);
	});
});
