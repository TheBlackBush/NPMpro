import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	assertServerRules,
	cleanLbFields,
	LB_DEFAULTS,
	normalizeServer,
	serversBlocked,
	upstreamBlock,
} from "../lib/upstream-servers.js";

const host = (extra = {}) => ({ forward_scheme: "http", forward_host: "a.lan", forward_port: 80, ...extra });
const stream = (extra = {}) => ({ forwarding_host: "a.lan", forwarding_port: "80", ...extra });
const srv = (h, port = 80, extra = {}) => ({ host: h, port, ...extra });
const refuses = (owner, kind, key, values) =>
	assert.throws(() => assertServerRules(owner, kind), {
		name: "ValidationError",
		message_i18n: key,
		...(values ? { message_values: values } : {}),
	});

describe("normalizeServer", () => {
	it("fills the defaults and coerces", () => {
		assert.deepEqual(normalizeServer({ host: "a" }), {
			host: "a",
			port: 0,
			weight: 1,
			max_fails: 1,
			fail_timeout: 10,
			backup: false,
			down: false,
		});
		assert.equal(normalizeServer({ host: "a", port: "8080" }).port, 8080);
		assert.equal(normalizeServer({ host: "a", backup: 1 }).backup, true);
	});
});

describe("cleanLbFields", () => {
	it("fills an empty owner with the defaults", () => {
		const owner = {};
		cleanLbFields(owner, "http");
		assert.deepEqual(owner, { ...LB_DEFAULTS, npmpro_servers: [] });
	});
	it("keeps the hash key only for hash", () => {
		const a = { npmpro_lb_method: "least_conn", npmpro_lb_hash_key: "$request_uri" };
		cleanLbFields(a, "http");
		assert.equal(a.npmpro_lb_hash_key, "");
		const b = { npmpro_lb_method: "hash", npmpro_lb_hash_key: "$request_uri" };
		cleanLbFields(b, "http");
		assert.equal(b.npmpro_lb_hash_key, "$request_uri");
	});
	it("sets the stream hash key", () => {
		const a = { npmpro_lb_method: "hash" };
		cleanLbFields(a, "stream");
		assert.equal(a.npmpro_lb_hash_key, "$remote_addr");
		const b = { npmpro_lb_method: "least_conn", npmpro_lb_hash_key: "$request_uri" };
		cleanLbFields(b, "stream");
		assert.equal(b.npmpro_lb_hash_key, "");
	});
	it("turns the first server values into numbers and booleans", () => {
		const a = { npmpro_lb_weight: "3", npmpro_lb_backup: 1 };
		cleanLbFields(a, "http");
		assert.equal(a.npmpro_lb_weight, 3);
		assert.equal(a.npmpro_lb_backup, true);
	});
});

describe("serversBlocked", () => {
	it("names the reason", () => {
		assert.equal(serversBlocked(host({ forward_scheme: "path" }), "http"), "scheme");
		assert.equal(serversBlocked(host({ forward_scheme: "empty" }), "http"), "scheme");
		assert.equal(serversBlocked(host({ forward_host: "cu_x" }), "http"), "custom");
		assert.equal(serversBlocked(stream({ forwarding_port: "$server_port" }), "stream"), "server-port");
		assert.equal(serversBlocked(stream({ forwarding_host: "cu_x" }), "stream"), "custom");
		assert.equal(serversBlocked(host({ forward_scheme: "grpcs" }), "http"), null);
		assert.equal(serversBlocked({ forward_host: "a" }, "http"), null);
	});
});

describe("assertServerRules", () => {
	it("refuses extras where they are not allowed", () => {
		const extra = [srv("b.lan")];
		refuses(host({ forward_scheme: "path", npmpro_servers: extra }), "http", "error.upstream.not-for-scheme");
		refuses(host({ forward_host: "cu_x", npmpro_servers: extra }), "http", "error.upstream.custom-upstream");
		refuses(
			stream({ forwarding_port: "$server_port", npmpro_servers: extra }),
			"stream",
			"error.upstream.server-port-variable",
		);
	});
	it("limits the count", () => {
		const many = (n) => Array.from({ length: n }, (_, i) => srv(`h${i}.lan`));
		refuses(host({ npmpro_servers: many(32) }), "http", "error.upstream.too-many");
		assert.doesNotThrow(() => assertServerRules(host({ npmpro_servers: many(31) }), "http"));
	});
	it("checks the extra hosts", () => {
		for (const bad of ["cu_other", "a.lan/x", ""]) {
			refuses(host({ npmpro_servers: [srv(bad)] }), "http", "error.upstream.server-host");
		}
		assert.doesNotThrow(() => assertServerRules(host({ npmpro_servers: [srv("unix:/run/x.sock", 0)] }), "http"));
	});
	it("checks the numeric ranges", () => {
		for (const bad of [
			{ weight: 0 },
			{ weight: 101 },
			{ max_fails: 101 },
			{ fail_timeout: 0 },
			{ fail_timeout: 3601 },
		]) {
			refuses(host({ npmpro_servers: [srv("b.lan", 80, bad)] }), "http", "error.upstream.server-option");
		}
		assert.doesNotThrow(() =>
			assertServerRules(host({ npmpro_servers: [srv("b.lan", 80, { max_fails: 0, weight: 100 })] }), "http"),
		);
	});
	it("checks the method and the hash key", () => {
		refuses(stream({ npmpro_lb_method: "ip_hash" }), "stream", "error.upstream.method");
		refuses(host({ npmpro_lb_method: "hash" }), "http", "error.upstream.hash-key-required");
		assert.doesNotThrow(() =>
			assertServerRules(host({ npmpro_lb_method: "hash", npmpro_lb_hash_key: "$http_host" }), "http"),
		);
	});
	it("refuses backup with the methods that cannot", () => {
		refuses(
			host({ npmpro_lb_method: "ip_hash", npmpro_servers: [srv("b.lan", 80, { backup: true })] }),
			"http",
			"error.upstream.backup-method",
		);
		refuses(
			host({ npmpro_lb_method: "random_two", npmpro_lb_backup: true, npmpro_servers: [srv("b.lan")] }),
			"http",
			"error.upstream.backup-method",
		);
	});
	it("needs one active server", () => {
		refuses(host({ npmpro_lb_down: true }), "http", "error.upstream.no-active-server");
		refuses(
			host({ npmpro_lb_down: true, npmpro_servers: [srv("b.lan", 80, { backup: true })] }),
			"http",
			"error.upstream.no-active-server",
		);
	});
	it("refuses two servers with the same host and port", () => {
		refuses(host({ npmpro_servers: [srv("A.lan", 80)] }), "http", "error.upstream.duplicate-server", {
			server: "A.lan:80",
		});
		assert.doesNotThrow(() => assertServerRules(host({ npmpro_servers: [srv("a.lan", 81)] }), "http"));
		assert.doesNotThrow(() =>
			assertServerRules(host({ forward_port: 0, npmpro_servers: [srv("a.lan", 80)] }), "http"),
		);
		refuses(
			host({ forward_port: 0, npmpro_servers: [srv("a.lan", 0)] }),
			"http",
			"error.upstream.duplicate-server",
			{
				server: "a.lan",
			},
		);
	});
});

describe("upstreamBlock", () => {
	const ip = host({ forward_host: "10.0.0.1" });
	it("is null for a default owner", () => {
		assert.equal(upstreamBlock(host(), "http"), null);
		assert.equal(upstreamBlock(host({ npmpro_lb_hash_key: "$request_uri" }), "http"), null);
	});
	it("renders a method alone", () => {
		assert.deepEqual(upstreamBlock({ ...ip, npmpro_lb_method: "least_conn" }, "http"), {
			zone: "128k",
			method: "least_conn;",
			servers: ["10.0.0.1:80 resolve"],
		});
	});
	it("renders several servers", () => {
		const owner = host({
			forward_host: "10.0.0.1",
			npmpro_servers: [
				srv("b.lan", 8080, { weight: 3, max_fails: 2, fail_timeout: 30 }),
				srv("c.lan", 0, { down: true }),
			],
		});
		assert.deepEqual(upstreamBlock(owner, "http"), {
			zone: "192k",
			method: "",
			servers: [
				"10.0.0.1:80 resolve",
				"b.lan:8080 weight=3 max_fails=2 fail_timeout=30s resolve",
				"c.lan down resolve",
			],
		});
	});
	it("renders the method lines", () => {
		assert.equal(
			upstreamBlock({ ...ip, npmpro_lb_method: "hash", npmpro_lb_hash_key: "$request_uri" }, "http").method,
			"hash $request_uri consistent;",
		);
		assert.equal(upstreamBlock({ ...ip, npmpro_lb_method: "random_two" }, "http").method, "random two least_conn;");
		assert.equal(
			upstreamBlock({ ...ip, npmpro_lb_method: "ip_hash", npmpro_servers: [srv("b", 1)] }, "http").method,
			"ip_hash;",
		);
	});
	it("leaves resolve off a unix socket and counts IP literals apart", () => {
		const unix = upstreamBlock(host({ npmpro_servers: [srv("unix:/run/a.sock", 0)] }), "http");
		assert.deepEqual(unix.servers, ["a.lan:80 resolve", "unix:/run/a.sock"]);
		assert.equal(unix.zone, "128k");
		const v6 = upstreamBlock(host({ forward_host: "[fd00::1]", npmpro_servers: [srv("b.lan")] }), "http");
		assert.equal(v6.zone, "128k");
		assert.equal(v6.servers[0], "[fd00::1]:80 resolve");
	});
	it("renders a stream", () => {
		const block = upstreamBlock(
			{
				forwarding_host: "a.lan",
				forwarding_port: "",
				npmpro_lb_method: "hash",
				npmpro_servers: [srv("b.lan", 53)],
			},
			"stream",
		);
		assert.equal(block.method, "hash $remote_addr consistent;");
		assert.deepEqual(block.servers, ["a.lan resolve", "b.lan:53 resolve"]);
		assert.equal(block.zone, "192k");
	});
});
