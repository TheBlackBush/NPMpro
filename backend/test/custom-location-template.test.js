import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { it } from "node:test";
import { quoteLocation, quoteNginxString } from "../lib/nginx-quote.js";
import utils from "../lib/utils.js";

const PHP_AUTH_STRIPPED =
	/set \$path_info \$fastcgi_path_info;\s+try_files \$fastcgi_script_name =404;\s+include fastcgi\.conf;\s+fastcgi_param PATH_INFO \$path_info;\s+(?:#[^\n]*\s+)?fastcgi_param HTTP_X_NPMPRO_REQUEST_ID "" if_not_empty;\s+fastcgi_param HTTP_AUTHORIZATION "";\s+(?:#[^\n]*\s+)?include \/data\/custom_nginx\/php\.conf;\s+fastcgi_pass unix:\/run\/php1\.sock;/u;

const render = async (location) => {
	const template = await readFile(
		path.join(import.meta.dirname, "../templates/_proxy_host_custom_location.conf"),
		"utf8",
	);
	return utils.getRenderEngine().parseAndRender(template, { ...location, ...quoteLocation(location) });
};

const firstLine = (text) => text.split("\n").find((line) => line.startsWith("location"));

it("quotes strings so nginx reads back the original value", () => {
	assert.equal(quoteNginxString("\\d{3}"), '"\\\\d{3}"');
	assert.equal(quoteNginxString('a"b'), '"a\\"b"');
	// a trailing backslash cannot escape the closing quote
	assert.equal(quoteNginxString("a\\"), '"a\\\\"');
	assert.equal(quoteNginxString('a\\";x'), '"a\\\\\\";x"');
});

it("custom location paths are quoted for every location type", async () => {
	const base = { forward_scheme: "http", forward_host: "a", forward_upstream_name: "u", access_list: {} };
	assert.equal(
		firstLine(await render({ ...base, location_type: "~ ", path: "^/api/\\d{3}$" })),
		'location ~ "^/api/\\\\d{3}$" {',
	);
	assert.equal(
		firstLine(await render({ ...base, location_type: "~* ", path: "\\.php$" })),
		'location ~* "\\\\.php$" {',
	);
	assert.equal(firstLine(await render({ ...base, location_type: "", path: "/app" })), 'location "/app" {');
	assert.equal(firstLine(await render({ ...base, location_type: "= ", path: "/x" })), 'location = "/x" {');
	assert.equal(firstLine(await render({ ...base, location_type: "^~ ", path: "/s/" })), 'location ^~ "/s/" {');
	assert.equal(firstLine(await render({ ...base, location_type: "@", path: "named" })), 'location "@named" {');
});

it("a breakout attempt stays inside the quoted path", async () => {
	const base = { forward_scheme: "http", forward_host: "a", forward_upstream_name: "u", access_list: {} };
	const out = await render({
		...base,
		location_type: "~ ",
		path: '/a"{proxy_pass~http://127.0.0.1:80;}location=/injected{return~418;',
	});
	assert.equal(firstLine(out), 'location ~ "/a\\"{proxy_pass~http://127.0.0.1:80;}location=/injected{return~418;" {');
	assert.equal(out.split("\n").filter((line) => line.trimStart().startsWith("location")).length, 1);
});

it("basic auth without pass_auth strips the credentials for grpc and PHP custom locations", async () => {
	const access_list = { items: [{ username: "u" }], clients: [], pass_auth: false };
	const grpc = await render({
		location_type: "",
		path: "/g",
		forward_scheme: "grpc",
		forward_host: "a",
		forward_upstream_name: "u",
		access_list,
		filename: "/data/x",
	});
	assert.ok(grpc.includes('proxy_set_header Authorization "";'));
	assert.ok(grpc.includes('grpc_set_header Authorization "";'));

	const php = await render({
		location_type: "",
		path: "/p",
		forward_scheme: "path",
		forward_host: "/var/www/",
		forward_port: 1,
		access_list,
		filename: "/data/x",
	});
	assert.match(php, PHP_AUTH_STRIPPED);

	const passed = await render({
		location_type: "",
		path: "/p",
		forward_scheme: "path",
		forward_host: "/var/www/",
		forward_port: 1,
		access_list: { ...access_list, pass_auth: true },
		filename: "/data/x",
	});
	assert.ok(!passed.includes("HTTP_AUTHORIZATION"));
	assert.ok(!passed.includes("grpc_set_header Authorization"));
	// PATH_INFO is kept before try_files clears it, with or without an access list
	assert.ok(passed.includes("set $path_info $fastcgi_path_info;"));
	assert.ok(passed.includes("fastcgi_param PATH_INFO $path_info;"));
});

it("a path the user quoted by hand keeps its meaning", () => {
	assert.equal(quoteLocation({ location_type: "~ ", path: '"^/api/\\d{3}$"' }).path, '"^/api/\\\\d{3}$"');
	assert.equal(quoteLocation({ location_type: "~* ", path: "'^/v\\d{2}/'" }).path, '"^/v\\\\d{2}/"');
	assert.equal(quoteLocation({ location_type: "", path: '"/quoted/"' }).path, '"/quoted/"');
	assert.equal(quoteLocation({ location_type: "@", path: '"named"' }).path, '"@named"');
	// only one matching pair is removed
	assert.equal(quoteLocation({ location_type: "", path: "\"/a'" }).path, '"\\"/a\'"');
	assert.equal(quoteLocation({ location_type: "", path: '"' }).path, '"\\""');
});

const GEO_LINE = /npmpro_geo/u;
const gateLines = (text) =>
	text
		.split("\n")
		.filter((line) => line.includes("$npmpro_geo_"))
		.map((line) => line.trim());

it("renders the country gates of the access list before the authorization block", async () => {
	const access_list = {
		items: [{ username: "u" }],
		clients: [],
		pass_auth: true,
		geo_gates: [
			{ id: 4, drop: false },
			{ id: 9, drop: true },
		],
	};
	const base = {
		forward_scheme: "http",
		forward_host: "a",
		forward_upstream_name: "u",
		location_type: "",
		path: "/g",
	};
	const out = await render({ ...base, access_list, npmpro_pages: { geo_denied: "denied-2" } });
	assert.deepEqual(gateLines(out), [
		"if ($npmpro_geo_4 = 0) { rewrite ^ /.npmpro-geo/denied-2? last; }",
		"if ($npmpro_geo_9 = 0) { return 444; }",
	]);
	assert.ok(out.indexOf("npmpro_geo_9") < out.indexOf("auth_basic"));
	// without a denied page the gate rewrites to the bare target (nginx's own 403)
	assert.equal(
		gateLines(await render({ ...base, access_list }))[0],
		"if ($npmpro_geo_4 = 0) { rewrite ^ /.npmpro-geo/? last; }",
	);
	assert.doesNotMatch(await render({ ...base, access_list: { ...access_list, geo_gates: [] } }), GEO_LINE);
});

it("repeats the country gates in the built-in PHP location (rewrite rules are not inherited)", async () => {
	const out = await render({
		forward_scheme: "path",
		forward_host: "/var/www/",
		forward_port: 1,
		location_type: "",
		path: "/p",
		access_list: { items: [], clients: [], geo_gates: [{ id: 4, drop: false }] },
		npmpro_pages: { geo_denied: "denied-1" },
	});
	const php = out.slice(out.indexOf("location ~* [^/]\\.php"));
	assert.deepEqual(gateLines(out.slice(0, out.indexOf("location ~* [^/]\\.php"))), [
		"if ($npmpro_geo_4 = 0) { rewrite ^ /.npmpro-geo/denied-1? last; }",
	]);
	assert.deepEqual(gateLines(php.slice(0, php.indexOf("fastcgi_pass"))), [
		"if ($npmpro_geo_4 = 0) { rewrite ^ /.npmpro-geo/denied-1? last; }",
	]);
});

it("gives each 403 target of the country gates one named location, and none to nginx's own 403", async () => {
	const template = await readFile(path.join(import.meta.dirname, "../templates/_npmpro_pages.conf"), "utf8");
	const text = await utils
		.getRenderEngine()
		.parseAndRender(template, { npmpro_page_locations: [], npmpro_geo_targets: ["denied-1", "denied-2", ""] });
	for (const target of ["denied-1", "denied-2"]) {
		assert.ok(text.includes(`error_page 403 @npmpro_geo_${target};`), target);
		assert.ok(text.includes(`location @npmpro_geo_${target} {\n    rewrite ^ /.npmpro-page/${target}? last;\n  }`));
	}
	const own = text.slice(text.indexOf("location = /.npmpro-geo/ {"));
	assert.ok(own.startsWith("location = /.npmpro-geo/ {\n    internal;\n    \n    return 403;\n  }"), own);
	assert.equal(text.includes("@npmpro_geo_ "), false);
	assert.equal(text.includes("@npmpro_geo_;"), false);
	assert.equal(text.split("location @npmpro_geo_").length, 3);
});
