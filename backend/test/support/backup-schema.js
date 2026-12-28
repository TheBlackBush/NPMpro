import { up as createScheduleTable } from "../../migrations/20261028120000_backup_schedules.js";
import { up as createAcmeAccountTable } from "../../migrations/20261119120000_acme_accounts.js";
import { up as createDnsDomainTable } from "../../migrations/20261123120000_dns_domains.js";
import { up as createDdnsTables } from "../../migrations/20261124120000_ddns_records.js";
import { up as addDdnsHostColumns } from "../../migrations/20261125120000_ddns_host_records.js";
import { up as addCertificateValidFrom } from "../../migrations/20261126110000_certificate_valid_from.js";
import { up as createNotificationTables } from "../../migrations/20261126120000_notification_tables.js";
import { up as createPasswordTokens } from "../../migrations/20261127130000_password_tokens.js";
import { up as createWebhooks } from "../../migrations/20261128120000_webhooks.js";
import { up as addAccessListCountries } from "../../migrations/20261129120000_access_list_countries.js";
import { up as addLoadBalancing } from "../../migrations/20261130120000_load_balancing.js";
import { up as addStreamLoadBalancing } from "../../migrations/20261201120000_stream_load_balancing.js";
import { up as addRateLimit } from "../../migrations/20261203120000_rate_limit.js";
import { up as addStreamRateLimit } from "../../migrations/20261204120000_stream_rate_limit.js";
import { up as addBotDetectionOff } from "../../migrations/20261228120000_crowdsec_bot_detection_off.js";

export const createSchema = async (knex) => {
	const hostTable = (name, extra = () => {}) =>
		knex.schema.createTable(name, (t) => {
			t.increments("id");
			t.integer("owner_user_id").notNull().defaultTo(1);
			t.json("domain_names").notNull().defaultTo("[]");
			t.integer("enabled").notNull().defaultTo(1);
			t.integer("certificate_id").notNull().defaultTo(0);
			t.json("meta").notNull().defaultTo("{}");
			t.integer("npmpro_nginx_online").notNull().defaultTo(1);
			t.text("npmpro_nginx_err").notNull().defaultTo("");
			t.string("npmpro_description", 255).notNull().defaultTo("");
			t.json("npmpro_tags").notNull().defaultTo("[]");
			t.dateTime("created_on").nullable();
			t.dateTime("modified_on").nullable();
			extra(t);
		});
	await knex.schema.createTable("user", (t) => {
		t.increments("id");
		t.string("email").notNull();
		t.string("name").notNull();
		t.json("roles").notNull();
		t.string("avatar").notNull().defaultTo("");
		t.integer("npmpro_token_valid_after").notNull().defaultTo(0);
		t.integer("is_disabled").notNull().defaultTo(0);
		t.string("npmpro_username", 32).nullable().unique();
	});
	await knex.schema.createTable("auth", (t) => {
		t.increments("id");
		t.integer("user_id").notNull();
		t.string("type").notNull();
		t.string("secret").notNull();
		t.json("meta").notNull();
	});
	await knex.schema.createTable("user_permission", (t) => {
		t.increments("id");
		t.integer("user_id").notNull();
		t.string("visibility").notNull();
		t.json("meta");
	});
	await knex.schema.createTable("npmpro_api_token", (t) => {
		t.increments("id");
		t.integer("user_id").notNull();
		t.string("name").notNull().defaultTo("");
	});
	await hostTable("proxy_host", (t) => {
		t.integer("npmpro_mtls_certificate_id").notNull().defaultTo(0);
		t.integer("access_list_id").notNull().defaultTo(0);
		t.string("forward_scheme").notNull().defaultTo("http");
		t.string("forward_host").notNull().defaultTo("");
		t.integer("forward_port").notNull().defaultTo(80);
		t.text("advanced_config").notNull().defaultTo("");
		t.string("npmpro_proxy_response_buffering").notNull().defaultTo("on_auto");
	});
	await hostTable("redirection_host", (t) => t.text("advanced_config").notNull().defaultTo(""));
	await hostTable("dead_host", (t) => t.text("advanced_config").notNull().defaultTo(""));
	await knex.schema.createTable("stream", (t) => {
		t.increments("id");
		t.integer("owner_user_id").notNull().defaultTo(1);
		t.string("incoming_port").notNull().defaultTo("");
		t.integer("enabled").notNull().defaultTo(1);
		t.integer("npmpro_nginx_online").notNull().defaultTo(1);
		t.text("npmpro_nginx_err").notNull().defaultTo("");
		t.string("npmpro_description", 255).notNull().defaultTo("");
		t.json("npmpro_tags").notNull().defaultTo("[]");
		t.integer("certificate_id").notNull().defaultTo(0);
		t.json("meta").notNull().defaultTo("{}");
		t.integer("tcp_forwarding").notNull().defaultTo(1);
		t.integer("udp_forwarding").notNull().defaultTo(0);
		t.string("forwarding_host").notNull().defaultTo("");
		t.text("npmpro_advanced_config").notNull().defaultTo("");
	});
	await knex.schema.createTable("npmpro_location", (t) => {
		t.increments("id");
		t.integer("proxy_host_id").notNull();
		t.text("path").notNull();
		t.string("npmpro_proxy_response_buffering").notNull().defaultTo("on_auto");
	});
	await knex.schema.createTable("npmpro_proxy_host_access_list", (t) => {
		t.integer("proxy_host_id").notNull();
		t.integer("location_id").notNull().defaultTo(0);
		t.integer("access_list_id").notNull();
		t.primary(["proxy_host_id", "location_id", "access_list_id"]);
	});
	await knex.schema.createTable("certificate", (t) => {
		t.increments("id");
		t.integer("owner_user_id").notNull().defaultTo(1);
		t.string("provider").notNull();
		t.string("nice_name").notNull().defaultTo("");
		t.json("domain_names").notNull().defaultTo("[]");
		t.json("meta").notNull().defaultTo("{}");
		t.integer("npmpro_dns_credential_id").nullable();
		t.integer("npmpro_dns_challenge").notNull().defaultTo(0);
	});
	await createAcmeAccountTable(knex);
	await knex.schema.createTable("access_list", (t) => {
		t.increments("id");
		t.integer("owner_user_id").notNull().defaultTo(1);
		t.string("name").notNull();
		t.json("meta").notNull().defaultTo("{}");
	});
	for (const table of ["access_list_auth", "access_list_client"]) {
		await knex.schema.createTable(table, (t) => {
			t.increments("id");
			t.integer("access_list_id").notNull();
			t.string("value").notNull().defaultTo("");
			t.string("username").notNull().defaultTo("");
			t.string("password").notNull().defaultTo("");
			t.string("address").notNull().defaultTo("");
			t.string("directive").notNull().defaultTo("allow");
			t.json("meta").notNull().defaultTo("{}");
		});
	}
	await knex.schema.createTable("npmpro_dns_credential", (t) => {
		t.increments("id");
		t.integer("owner_user_id").notNull().defaultTo(1);
		t.string("name").notNull();
		t.string("provider").notNull().defaultTo("cloudflare");
		t.text("values").notNull();
	});
	await createDnsDomainTable(knex);
	await createDdnsTables(knex);
	await addDdnsHostColumns(knex);
	await addCertificateValidFrom(knex);
	await createNotificationTables(knex);
	await createPasswordTokens(knex);
	await createWebhooks(knex);
	await addAccessListCountries(knex);
	await addLoadBalancing(knex);
	await addStreamLoadBalancing(knex);
	await addRateLimit(knex);
	await addStreamRateLimit(knex);
	await addBotDetectionOff(knex);
	await knex.schema.createTable("setting", (t) => {
		t.string("id").primary();
		t.string("name").notNull().defaultTo("");
		t.json("meta").notNull().defaultTo("{}");
	});
	await knex("user").insert({ id: 1, email: "admin@example.com", name: "Admin", roles: '["admin"]' });
	await knex("auth").insert({ id: 1, user_id: 1, type: "password", secret: "admin-hash", meta: "{}" });
	await knex("user_permission").insert({ id: 1, user_id: 1, visibility: "all" });
	await createScheduleTable(knex);
};
