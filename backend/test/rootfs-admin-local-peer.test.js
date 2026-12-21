import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const CONF = path.join(import.meta.dirname, "../../rootfs/usr/local/nginx/conf");
const nginxConf = readFileSync(path.join(CONF, "nginx.conf"), "utf8");
const adminConf = readFileSync(path.join(CONF, "conf.d/npmpro.conf"), "utf8");

// the quoted regex keys of the map `name { ... }` as RegExp objects (nginx's PCRE and JS agree on these forms)
const KEY_LINE = /^\s*"~(?<re>.*)" 1;$/gmu;
const mapRegexes = (name) => {
	const match = nginxConf.match(new RegExp(`map "[^"]*" \\$${name} \\{([^}]*)\\}`, "u"));
	if (!match) throw new Error(`map ${name} not found`);
	return [...match[1].matchAll(KEY_LINE)].map((m) => new RegExp(m.groups.re, "u"));
};

const hit = (name, key) => (mapRegexes(name).some((re) => re.test(key)) ? "1" : "0");

const peerIsLocal = ({ conn, client, server }) =>
	`${hit("npmpro_admin_conn_local", `${conn} ${server}`)}${hit("npmpro_admin_client_local", `${client} ${server}`)}` ===
	"11";

describe("the admin server skips the bouncer for local callers", () => {
	it("pins the three maps and the admin server line", () => {
		assert.ok(nginxConf.includes('map "$realip_remote_addr $server_addr" $npmpro_admin_conn_local {'));
		assert.ok(nginxConf.includes('map "$remote_addr $server_addr" $npmpro_admin_client_local {'));
		assert.ok(
			nginxConf.includes(
				'map "$npmpro_admin_conn_local$npmpro_admin_client_local" $npmpro_admin_local_peer {\n    default 0;\n    "11" 1;\n  }',
			),
		);
		const include = adminConf.indexOf("include /data/npmpro/nginx/crowdsec-admin.conf;");
		const line = adminConf.indexOf("if ($npmpro_admin_local_peer) {\n    set $npmpro_crowdsec_skip 1;\n  }");
		assert.ok(include !== -1 && line > include);
		// the line is in npmpro.conf itself, not in the written include, so Settings, CrowdSec cannot drop it
		assert.equal(adminConf.split("if ($npmpro_admin_local_peer)").length - 1, 1);
	});

	it("skips a loopback caller with no forwarded header", () => {
		assert.equal(peerIsLocal({ conn: "127.0.0.1", client: "127.0.0.1", server: "127.0.0.1" }), true);
		assert.equal(peerIsLocal({ conn: "127.0.0.1", client: "127.0.0.1", server: "10.0.0.5" }), true);
		assert.equal(peerIsLocal({ conn: "::1", client: "::1", server: "::1" }), true);
	});

	it("skips a caller from the server's own address", () => {
		assert.equal(peerIsLocal({ conn: "10.0.0.5", client: "10.0.0.5", server: "10.0.0.5" }), true);
		assert.equal(peerIsLocal({ conn: "fd00::5", client: "fd00::5", server: "fd00::5" }), true);
	});

	it("checks a loopback connection that forwards a public client", () => {
		assert.equal(peerIsLocal({ conn: "127.0.0.1", client: "203.0.113.9", server: "10.0.0.5" }), false);
		assert.equal(peerIsLocal({ conn: "::1", client: "2001:db8::9", server: "::1" }), false);
	});

	it("checks an outside client", () => {
		assert.equal(peerIsLocal({ conn: "203.0.113.9", client: "203.0.113.9", server: "10.0.0.5" }), false);
		assert.equal(peerIsLocal({ conn: "10.0.0.7", client: "10.0.0.7", server: "10.0.0.5" }), false);
		assert.equal(peerIsLocal({ conn: "203.0.113.9", client: "127.0.0.1", server: "10.0.0.5" }), false);
	});
});
