import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { HTTPS_REDIRECT_CONF, redirectsAllHttp, renderHttpsRedirect } from "../lib/https-redirect.js";

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const NGINX_INCLUDE = /^ {2}include \/data\/npmpro\/nginx\/https-redirect\.conf;$/mu;

it("defines the variable in both states: the answer of $npmpro_https_redirect, or never", () => {
	assert.equal(
		renderHttpsRedirect(true),
		"# redirect all HTTP to HTTPS (Settings, Network): on\nmap $npmpro_https_redirect $npmpro_https_redirect_all {\n  default 0;\n  1 1;\n}\n",
	);
	assert.equal(
		renderHttpsRedirect(false),
		"# redirect all HTTP to HTTPS (Settings, Network): off\nmap $npmpro_https_redirect $npmpro_https_redirect_all {\n  default 0;\n}\n",
	);
	assert.equal(HTTPS_REDIRECT_CONF, "/data/npmpro/nginx/https-redirect.conf");
});

it("nginx.conf includes the file in its http block, data-setup.sh writes the off form when it is missing or empty", () => {
	const conf = read("rootfs/usr/local/nginx/conf/nginx.conf");
	assert.match(conf, NGINX_INCLUDE);
	assert.ok(conf.search(NGINX_INCLUDE) < conf.indexOf("\nstream {"));
	assert.ok(
		read("rootfs/usr/local/bin/data-setup.sh").includes(
			`if [ ! -s ${HTTPS_REDIRECT_CONF} ]; then\n    cat > ${HTTPS_REDIRECT_CONF} <<'EOF'\n${renderHttpsRedirect(false)}EOF\nfi\n`,
		),
	);
});

it("redirects only while the setting is on and nginx listens on HTTP", () => {
	assert.equal(redirectsAllHttp({ REDIRECT_HTTP_TO_HTTPS: "true", DISABLE_HTTP: "false" }), true);
	assert.equal(redirectsAllHttp({ REDIRECT_HTTP_TO_HTTPS: "true" }), true);
	assert.equal(redirectsAllHttp({ REDIRECT_HTTP_TO_HTTPS: "true", DISABLE_HTTP: "true" }), false);
	assert.equal(redirectsAllHttp({ REDIRECT_HTTP_TO_HTTPS: "false", DISABLE_HTTP: "false" }), false);
	assert.equal(redirectsAllHttp({}), false);
});
