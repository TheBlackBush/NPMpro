import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

// The Force HTTPS redirect of _common.conf and default.conf asks nginx.conf's $npmpro_https_redirect: plain http goes to
// https except the ACME HTTP-01 challenge path ($uri, nginx's normalised path). This reads the map from nginx.conf and
// looks keys up the way nginx does (exact strings first, then the regexes in order, else the default).
const NGINX_CONF = readFileSync(new URL("../../rootfs/usr/local/nginx/conf/nginx.conf", import.meta.url), "utf8");
const MAP_HEAD = 'map "$npmpro_forwarded_proto:$uri" $npmpro_https_redirect {';
const ENTRY = /^(?<key>"[^"]*"|\S+)\s+(?<value>\S+);$/u;

const entries = () => {
	const start = NGINX_CONF.indexOf(MAP_HEAD);
	if (start < 0) throw new Error("no $npmpro_https_redirect map in nginx.conf");
	const body = NGINX_CONF.slice(start + MAP_HEAD.length, NGINX_CONF.indexOf("}", start));
	return body
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "" && line !== "volatile;" && !line.startsWith("#"))
		.map((line) => {
			const match = ENTRY.exec(line);
			if (!match) throw new Error(`map line: ${line}`);
			return [match.groups.key.replace(/^"|"$/gu, ""), match.groups.value];
		});
};

const lookup = (key) => {
	const list = entries();
	const exact = list.find(([pattern]) => pattern !== "default" && !pattern.startsWith("~") && pattern === key);
	if (exact) return exact[1];
	const regex = list.find(([pattern]) => pattern.startsWith("~") && new RegExp(pattern.slice(1), "u").test(key));
	if (regex) return regex[1];
	return list.find(([pattern]) => pattern === "default")?.[1];
};

it("nginx.conf defines $npmpro_https_redirect once, in the http block, next to $npmpro_forwarded_proto", () => {
	assert.equal(NGINX_CONF.split(MAP_HEAD).length - 1, 1);
	const forwarded = NGINX_CONF.indexOf(
		'map "$npmpro_trusted_proxy:$http_x_forwarded_proto" $npmpro_forwarded_proto {',
	);
	assert.ok(forwarded >= 0 && forwarded < NGINX_CONF.indexOf(MAP_HEAD));
	assert.ok(NGINX_CONF.indexOf(MAP_HEAD) < NGINX_CONF.indexOf("\nstream {"));
});

it("redirects plain http except the ACME HTTP-01 challenge path", () => {
	for (const key of ["http:/.well-known/acme-challenge/token", "http:/.well-known/acme-challenge/"]) {
		assert.equal(lookup(key), "0", key);
	}
	for (const key of [
		"http:/",
		"http:/app",
		"http:/.well-known/acme-challenge",
		"http:/.well-known/acme-challengex/a",
		"http:/.well-known/x",
		"http:/app/.well-known/acme-challenge/token",
	]) {
		assert.equal(lookup(key), "1", key);
	}
});

it("never redirects https", () => {
	for (const key of ["https:/", "https:/.well-known/acme-challenge/token", "https:/app"]) {
		assert.equal(lookup(key), "0", key);
	}
});

it("lets the internal landing page fetch of an error_page through on plain http, nothing else", () => {
	for (const key of ["http:/.npmpro-page/denied-1", "http:/.npmpro-page/not-found", "https:/.npmpro-page/x"]) {
		assert.equal(lookup(key), "0", key);
	}
	for (const key of ["http:/.npmpro-geo/x", "http:/x/.npmpro-page/x", "http:/.npmpro-pagex/a", "http:/app"]) {
		assert.equal(lookup(key), "1", key);
	}
	assert.equal(lookup("https:/.npmpro-geo/x"), "0");
});

it("marks the redirect map volatile: the internal fetch of a landing page reads its own $uri", () => {
	assert.ok(NGINX_CONF.includes(`${MAP_HEAD}\n    volatile;\n`));
});
