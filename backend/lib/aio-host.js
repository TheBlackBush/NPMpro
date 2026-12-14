/**
 * The proxy host a Nextcloud All-in-One setup gets (NC_AIO, NC_DOMAIN). Nextcloud sends X-Accel-Buffering: no for
 * downloads only to keep them off the disk: RAM only (forced) keeps the buffering and never writes the disk.
 *
 * @param   {string}  domain
 * @returns {Object}  the create payload
 */
const aioHost = (domain) => ({
	domain_names: [domain],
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

export { aioHost };
