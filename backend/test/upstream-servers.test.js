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
// the error an owner must be refused with
const refusal = (key, values) => ({
	name: "ValidationError",
	message_i18n: key,
	...(values ? { message_values: values } : {}),
});
const rules = (owner, kind) => () => assertServerRules(owner, kind);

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
		assert.equal(serversBlocked(host({ forward_host: "$up" }), "http"), "variable");
		assert.equal(serversBlocked(stream({ forwarding_host: "$up" }), "stream"), "variable");
		assert.equal(serversBlocked(host({ forward_scheme: "grpcs" }), "http"), null);
		assert.equal(serversBlocked({ forward_host: "a" }, "http"), null);
	});
});

describe("assertServerRules", () => {
	it("refuses extras where they are not allowed", () => {
		const extra = [srv("b.lan")];
		assert.throws(
			rules(host({ forward_scheme: "path", npmpro_servers: extra }), "http"),
			refusal("error.upstream.not-for-scheme"),
		);
		assert.throws(
			rules(host({ forward_host: "cu_x", npmpro_servers: extra }), "http"),
			refusal("error.upstream.custom-upstream"),
		);
		assert.throws(
			rules(stream({ forwarding_port: "$server_port", npmpro_servers: extra }), "stream"),
			refusal("error.upstream.server-port-variable"),
		);
	});
	it("refuses extra servers and options for a first host with a variable", () => {
		for (const [owner, kind] of [
			[host({ forward_host: "$up", npmpro_servers: [srv("b.lan")] }), "http"],
			[host({ forward_host: "$up", npmpro_lb_method: "least_conn" }), "http"],
			[host({ forward_host: "a$up", npmpro_lb_weight: 2 }), "http"],
			[stream({ forwarding_host: "$up", npmpro_servers: [srv("b.lan")] }), "stream"],
		]) {
			assert.throws(rules(owner, kind), refusal("error.upstream.variable-host"));
		}
		assert.doesNotThrow(rules(host({ forward_host: "$up" }), "http"));
		assert.equal(upstreamBlock(host({ forward_host: "$up" }), "http"), null);
	});
	it("refuses a group option for an owner that cannot take one", () => {
		assert.throws(
			rules(host({ forward_scheme: "path", npmpro_lb_method: "least_conn" }), "http"),
			refusal("error.upstream.not-for-scheme"),
		);
		assert.throws(
			rules(host({ forward_host: "cu_x", npmpro_lb_weight: 2 }), "http"),
			refusal("error.upstream.custom-upstream"),
		);
		assert.throws(
			rules(stream({ forwarding_port: "$server_port", npmpro_lb_down: true }), "stream"),
			refusal("error.upstream.server-port-variable"),
		);
		assert.doesNotThrow(rules(host({ forward_scheme: "path" }), "http"));
	});
	it("limits the count", () => {
		const many = (n) => Array.from({ length: n }, (_, i) => srv(`h${i}.lan`));
		assert.throws(rules(host({ npmpro_servers: many(32) }), "http"), refusal("error.upstream.too-many"));
		assert.doesNotThrow(rules(host({ npmpro_servers: many(31) }), "http"));
	});
	it("refuses an extra host that is not a plain name, address or socket", () => {
		const bad = [
			"cu_other",
			"a.lan/x",
			"",
			"a.lan; } server x {",
			"a.lan#x",
			"a b",
			"a\nb",
			" a.lan",
			"fd00::1",
			"app.lan:80",
			"[fd00::zz]",
			"unix:/run/a b.sock",
			"unix:/run/a;b",
			"unix:relative",
		];
		for (const value of bad) {
			assert.throws(
				rules(host({ npmpro_servers: [srv(value, 0)] }), "http"),
				refusal("error.upstream.server-host"),
				value,
			);
		}
		assert.throws(
			rules(host({ npmpro_servers: [srv("unix:/run/a.sock", 80)] }), "http"),
			refusal("error.upstream.server-host"),
		);
	});
	it("refuses a $ in an extra server host for everyone", () => {
		for (const value of ["$backend", "a$b.lan", "$", "unix:/run/$x.sock"]) {
			assert.throws(
				rules(host({ npmpro_servers: [srv(value, 0)] }), "http"),
				refusal("error.upstream.server-host"),
				value,
			);
		}
	});
	it("accepts names, addresses and sockets", () => {
		for (const value of ["b.lan", "10.0.0.2", "my_host-1.lan", "[fd00::1]", "unix:/run/x.sock"]) {
			const port = value.startsWith("unix:") ? 0 : 80;
			assert.doesNotThrow(rules(host({ npmpro_servers: [srv(value, port)] }), "http"), value);
		}
	});
	it("checks the numeric ranges and integers", () => {
		const bad = [
			{ weight: 0 },
			{ weight: 101 },
			{ weight: 2.5 },
			{ max_fails: 101 },
			{ max_fails: 0.5 },
			{ fail_timeout: 0 },
			{ fail_timeout: 3601 },
		];
		for (const option of bad) {
			assert.throws(
				rules(host({ npmpro_servers: [srv("b.lan", 80, option)] }), "http"),
				refusal("error.upstream.server-option"),
			);
		}
		assert.doesNotThrow(rules(host({ npmpro_servers: [srv("b.lan", 80, { max_fails: 0, weight: 100 })] }), "http"));
	});
	it("checks the options of the first server", () => {
		for (const owner of [
			host({ npmpro_lb_weight: 0 }),
			host({ npmpro_lb_max_fails: 101 }),
			host({ npmpro_lb_fail_timeout: 3601 }),
			host({ npmpro_lb_weight: 1.5 }),
		]) {
			assert.throws(rules(owner, "http"), refusal("error.upstream.server-option"));
		}
	});
	it("checks the port of an extra server", () => {
		for (const port of [70000, -1, 80.5]) {
			assert.throws(
				rules(host({ npmpro_servers: [{ ...srv("b.lan"), port }] }), "http"),
				refusal("error.upstream.server-host"),
			);
		}
	});
	it("needs a port on every stream server of a group that is not a socket (HTTP keeps 0 for none)", () => {
		for (const port of [0, undefined]) {
			assert.throws(
				rules(stream({ npmpro_servers: [{ host: "b.lan", port }] }), "stream"),
				refusal("error.upstream.stream-port"),
			);
		}
		for (const owner of [
			stream({ forwarding_port: "", npmpro_servers: [srv("b.lan", 81)] }),
			stream({ forwarding_port: "", npmpro_lb_method: "least_conn" }),
			stream({ forwarding_port: "", npmpro_lb_weight: 2 }),
		]) {
			assert.throws(rules(owner, "stream"), refusal("error.upstream.stream-port"));
		}
		assert.doesNotThrow(rules(stream({ forwarding_port: "" }), "stream"));
		assert.doesNotThrow(rules(stream({ npmpro_servers: [srv("unix:/run/b.sock", 0)] }), "stream"));
		assert.doesNotThrow(
			rules(
				stream({
					forwarding_host: "unix:/run/a.sock",
					forwarding_port: "",
					npmpro_servers: [srv("b.lan", 81)],
				}),
				"stream",
			),
		);
		assert.doesNotThrow(rules(host({ forward_port: 0, npmpro_servers: [srv("b.lan", 0)] }), "http"));
	});
	it("checks the method and the hash key", () => {
		assert.throws(rules(stream({ npmpro_lb_method: "ip_hash" }), "stream"), refusal("error.upstream.method"));
		assert.throws(rules(host({ npmpro_lb_method: "hash" }), "http"), refusal("error.upstream.hash-key-required"));
		assert.doesNotThrow(rules(host({ npmpro_lb_method: "hash", npmpro_lb_hash_key: "$http_host" }), "http"));
	});
	it("refuses backup with the methods that cannot", () => {
		assert.throws(
			rules(host({ npmpro_lb_method: "ip_hash", npmpro_servers: [srv("b.lan", 80, { backup: true })] }), "http"),
			refusal("error.upstream.backup-method"),
		);
		assert.throws(
			rules(
				host({ npmpro_lb_method: "random_two", npmpro_lb_backup: true, npmpro_servers: [srv("b.lan")] }),
				"http",
			),
			refusal("error.upstream.backup-method"),
		);
	});
	it("needs one active server", () => {
		assert.throws(rules(host({ npmpro_lb_down: true }), "http"), refusal("error.upstream.no-active-server"));
		assert.throws(
			rules(host({ npmpro_lb_down: true, npmpro_servers: [srv("b.lan", 80, { backup: true })] }), "http"),
			refusal("error.upstream.no-active-server"),
		);
	});
	it("refuses two servers with the same host and port", () => {
		assert.throws(
			rules(host({ npmpro_servers: [srv("A.lan", 80)] }), "http"),
			refusal("error.upstream.duplicate-server", { server: "A.lan:80" }),
		);
		assert.doesNotThrow(rules(host({ npmpro_servers: [srv("a.lan", 81)] }), "http"));
		assert.doesNotThrow(rules(host({ forward_port: 0, npmpro_servers: [srv("a.lan", 80)] }), "http"));
		assert.throws(
			rules(host({ forward_port: 0, npmpro_servers: [srv("a.lan", 0)] }), "http"),
			refusal("error.upstream.duplicate-server", { server: "a.lan" }),
		);
	});
	it("compares a first host with a path on its host part", () => {
		assert.throws(
			rules(
				host({ forward_host: "App.lan/api", forward_port: 8080, npmpro_servers: [srv("app.lan", 8080)] }),
				"http",
			),
			refusal("error.upstream.duplicate-server", { server: "app.lan:8080" }),
		);
		assert.doesNotThrow(
			rules(
				host({ forward_host: "app.lan/api", forward_port: 8080, npmpro_servers: [srv("app.lan", 8081)] }),
				"http",
			),
		);
		// a socket keeps its slashes; port 0 and the port the scheme implies stay different (R15)
		assert.doesNotThrow(
			rules(
				host({
					forward_host: "unix:/run/a.sock",
					forward_port: 0,
					npmpro_servers: [srv("unix:/run/b.sock", 0)],
				}),
				"http",
			),
		);
		assert.doesNotThrow(rules(host({ forward_port: 0, npmpro_servers: [srv("a.lan", 80)] }), "http"));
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
	it("renders the single server for an owner that cannot take a group", () => {
		assert.equal(upstreamBlock(host({ forward_scheme: "path", npmpro_lb_method: "least_conn" }), "http"), null);
		assert.equal(upstreamBlock(host({ forward_host: "cu_x", npmpro_lb_weight: 3 }), "http"), null);
		assert.equal(upstreamBlock(stream({ forwarding_port: "$server_port", npmpro_lb_down: true }), "stream"), null);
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
