import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { it } from "node:test";

const ROOTFS = path.join(import.meta.dirname, "../../rootfs/usr/local/nginx/conf");
const nginxConf = readFileSync(path.join(ROOTFS, "nginx.conf"), "utf8");
const proxyHeaders = readFileSync(path.join(ROOTFS, "proxy-headers.conf"), "utf8");
const grpcHeaders = readFileSync(path.join(ROOTFS, "grpc-headers.conf"), "utf8");

// the map that turns the client's Upgrade header into the one sent upstream
const UPGRADE_MAP = /^\s*map \$http_upgrade \$npmpro_upgrade \{\n(?<body>[\s\S]*?)^\s*\}/mu;
const DEFAULT_RULE = /^\s*default \$http_upgrade;$/mu;
const H2C_RULE = /^\s*"~\*(?<pattern>.+)" "";$/mu;
const SET_UPGRADE = /^proxy_set_header Upgrade \$npmpro_upgrade;$/mu;
const SET_CONNECTION = /^proxy_set_header Connection \$connection_upgrade;$/mu;
const SET_HTTP2_SETTINGS = /^proxy_set_header HTTP2-Settings "";$/mu;
const GRPC_HTTP2_SETTINGS = /^grpc_set_header HTTP2-Settings "";$/mu;
const RAW_HTTP_UPGRADE = /\$http_upgrade/u;
const upgradeMap = nginxConf.match(UPGRADE_MAP);

it("nginx.conf maps $http_upgrade to $npmpro_upgrade", () => {
	assert.ok(upgradeMap, "map found");
});

it("the map passes every upgrade through and drops h2c in any case", () => {
	const body = upgradeMap.groups.body;
	assert.match(body, DEFAULT_RULE);
	const h2c = body.match(H2C_RULE);
	assert.ok(h2c, "h2c rule maps to an empty value (case-insensitive regex)");
	// the rule as nginx reads it: the regex part of the quoted string, PCRE semantics match JavaScript's here
	const pattern = new RegExp(h2c.groups.pattern, "iu");
	for (const value of ["h2c", "H2C", "H2c", "websocket, h2c", "h2c,websocket", "websocket,H2C"]) {
		assert.equal(pattern.test(value), true, value);
	}
	for (const value of ["websocket", "xh2c", "h2cx", "h2c2"]) {
		assert.equal(pattern.test(value), false, value);
	}
});

it("proxy-headers.conf sends the mapped upgrade and no HTTP2-Settings", () => {
	assert.match(proxyHeaders, SET_UPGRADE);
	assert.match(proxyHeaders, SET_CONNECTION);
	assert.match(proxyHeaders, SET_HTTP2_SETTINGS);
	assert.doesNotMatch(proxyHeaders, RAW_HTTP_UPGRADE);
});

it("grpc-headers.conf sends no HTTP2-Settings", () => {
	assert.match(grpcHeaders, GRPC_HTTP2_SETTINGS);
});
