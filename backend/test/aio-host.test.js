import assert from "node:assert/strict";
import { it } from "node:test";
import { aioHost } from "../lib/aio-host.js";

it("creates the Nextcloud AIO host with RAM only (forced) response buffering and its other options", () => {
	assert.deepEqual(aioHost("cloud.example.com"), {
		domain_names: ["cloud.example.com"],
		forward_scheme: "http",
		forward_host: "127.0.0.1",
		forward_port: 11000,
		npmpro_crowdsec_appsec: true,
		npmpro_proxy_request_buffering: true,
		npmpro_proxy_response_buffering: "ram_only_forced",
		npmpro_upstream_compression: true,
		certificate_id: "new",
		ssl_forced: true,
		hsts_enabled: true,
		hsts_subdomains: true,
		npmpro_http3_support: true,
	});
});
