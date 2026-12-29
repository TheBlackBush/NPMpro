// A database as the upstream develop image leaves it, built without that image: NPMpro's own chain up to the last
// migration before 20261023120000_dns_credentials (shape T), synthetic rows, then the image's 25 extra migrations
// (transcribed below from its repository at cde3fa34, 18765c47 and 8cdbb546, test-only), then the bookkeeping that image's start does (it
// deletes five old migration rows). Synthetic data only.
import { rmSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import knexFactory from "knex";
import { engineOf } from "../../lib/database/engine.js";
import { knexConfigOf } from "../../lib/database/knex-config.js";
import { fillRow, tempSqlite } from "./database.js";
import { migrateThrough } from "./migrations.js";

const LAST_BEFORE_T = "20261021225038_mtls_force_https.js";
const DELETED_BY_IMAGE = [
	"14022026145603_http3_support.js",
	"20260161994605_reset_button_values.js",
	"202602081406011_new_proxy_buttons.js",
	"202602142050081_new_and_split_proxy_buttons.js",
	"20261402145603_http3_support.js",
];

const utcDates = async (knex) => {
	if (engineOf(knex) === "postgres") return;
	for (const [tableName, columns] of [
		["auth", ["created_on", "modified_on"]],
		["user", ["created_on", "modified_on"]],
		["user_permission", ["created_on", "modified_on"]],
		["proxy_host", ["created_on", "modified_on"]],
		["redirection_host", ["created_on", "modified_on"]],
		["dead_host", ["created_on", "modified_on"]],
		["stream", ["created_on", "modified_on"]],
		["access_list", ["created_on", "modified_on"]],
		["certificate", ["created_on", "modified_on", "expires_on"]],
		["access_list_auth", ["created_on", "modified_on"]],
		["access_list_client", ["created_on", "modified_on"]],
		["audit_log", ["created_on", "modified_on"]],
	]) {
		for (const column of columns) {
			await knex(tableName).update(
				column,
				engineOf(knex) === "mysql"
					? knex.raw("CONVERT_TZ(??, @@session.time_zone, '+00:00')", column)
					: knex.raw("datetime(??, 'utc')", column),
			);
		}
	}
};

const locationAuthRequestGlobal = async (knex) => {
	await knex.schema.table("npmplus_location", (location) => {
		location.string("npmplus_auth_request").notNull().defaultTo("global").alter();
	});
};

const userIsAdmin = async (knex) => {
	await knex.schema.alterTable("user", (table) => {
		table.integer("npmplus_is_admin").notNull().unsigned().defaultTo(0);
	});
	for (const { id, roles } of await knex("user").select("id", "roles")) {
		if ((typeof roles === "string" ? JSON.parse(roles) : roles).includes("admin")) {
			await knex("user").where("id", id).update({ npmplus_is_admin: 1 });
		}
	}
	await knex("user").update({ roles: "[]" });
	await knex.schema.alterTable("user", (table) => {
		table.json("roles").notNull().defaultTo([]).alter();
	});
};

const locationTypeWithoutSpace = async (knex) => {
	for (const type of ["=", "^~", "~", "~*"]) {
		await knex("npmplus_location").where("location_type", `${type} `).update({ location_type: type });
	}
};

const notNullUserPermissionMeta = async (knex) => {
	await knex("user_permission").update({ meta: "{}" });
	await knex.schema.alterTable("user_permission", (table) => {
		table.json("meta").notNull().defaultTo({}).alter();
	});
};

const proxyBuffering = async (knex) => {
	for (const tableName of ["proxy_host", "npmplus_location"]) {
		await knex.schema.alterTable(tableName, (table) => {
			table.string("npmplus_proxy_response_buffering").notNull().defaultTo("on_auto").alter();
		});
		await knex(tableName)
			.where("npmplus_proxy_response_buffering", "1")
			.update({ npmplus_proxy_response_buffering: "off_auto" });
		await knex(tableName)
			.whereNot("npmplus_proxy_response_buffering", "off_auto")
			.update({ npmplus_proxy_response_buffering: "on_auto" });
	}
};

const disableColumns = async (knex) => {
	for (const tableName of ["proxy_host", "npmplus_location"]) {
		await knex.schema.alterTable(tableName, (table) => {
			table.renameColumn("npmplus_crowdsec_appsec", "npmplus_disable_crowdsec_appsec");
			table.renameColumn("npmplus_proxy_request_buffering", "npmplus_disable_proxy_request_buffering");
		});
	}
};

const dropDnsChallenge = async (knex) => {
	await knex("certificate").where("npmplus_dns_challenge", 0).update({
		npmplus_dns_provider: "",
		npmplus_dns_provider_credentials: "",
		npmplus_propagation_seconds: 0,
	});
	await knex.schema.table("certificate", (certificate) => {
		certificate.dropColumn("npmplus_dns_challenge");
	});
};

const settingMetaToColumns = async (knex) => {
	await knex.schema.alterTable("setting", (table) => {
		table.string("npmplus_redirect", 255).notNull().defaultTo("");
		table.text("npmplus_html", "longtext").notNull().defaultTo("");
		table.integer("npmplus_status").notNull().unsigned().defaultTo(0);
	});
	for (const row of await knex("setting").select("id", "meta")) {
		const meta = (typeof row.meta === "string" ? JSON.parse(row.meta) : row.meta) ?? {};
		await knex("setting")
			.where("id", row.id)
			.update({
				npmplus_redirect: typeof meta.redirect === "string" ? meta.redirect.slice(0, 255) : "",
				npmplus_html: typeof meta.html === "string" ? meta.html : "",
				npmplus_status:
					Number.isInteger(meta.status) && meta.status >= 400 && meta.status <= 599 ? meta.status : 0,
				meta: "{}",
			});
	}
};

const locationColumnNames = async (knex) => {
	await knex.schema.alterTable("npmplus_location", (table) => {
		table.renameColumn("npmplus_enabled", "enabled");
		table.renameColumn("advanced_config", "npmplus_location_config");
	});
};

const consistentDefaults = async (knex) => {
	for (const tableName of ["proxy_host", "redirection_host", "dead_host"]) {
		await knex.schema.alterTable(tableName, (table) => {
			table.json("meta").notNull().defaultTo({}).alter();
			table.text("advanced_config").notNull().alter();
			table.text("npmplus_nginx_err").notNull().alter();
			if (tableName === "proxy_host") table.text("npmplus_location_config").notNull().alter();
		});
	}
	await knex.schema.alterTable("stream", (table) => {
		table.json("meta").notNull().defaultTo({}).alter();
		table.text("npmplus_advanced_config").notNull().alter();
		table.text("npmplus_nginx_err").notNull().alter();
	});
	await knex.schema.alterTable("npmplus_location", (table) => {
		table.text("npmplus_location_config").notNull().alter();
	});
	await knex.schema.alterTable("certificate", (table) => {
		table.string("nice_name").notNull().alter();
		table.json("domain_names").notNull().defaultTo([]).alter();
		table.json("meta").notNull().defaultTo({}).alter();
		table.text("npmplus_dns_provider_credentials").notNull().alter();
	});
	for (const tableName of ["access_list", "access_list_auth", "access_list_client", "auth"]) {
		await knex.schema.alterTable(tableName, (table) => {
			table.json("meta").notNull().defaultTo({}).alter();
		});
	}
	await knex.schema.alterTable("setting", (table) => {
		table.string("name", 100).notNull().defaultTo("").alter();
		table.string("description", 255).notNull().defaultTo("").alter();
		table.json("meta").notNull().defaultTo({}).alter();
		table.text("npmplus_html", "longtext").notNull().alter();
	});
	await knex.schema.alterTable("user", (table) => {
		table.string("avatar").notNull().defaultTo("").alter();
	});
	await knex.schema.alterTable("audit_log", (table) => {
		table.string("object_type").notNull().alter();
	});
	await knex.schema.alterTable("npmplus_proxy_host_access_list", (table) => {
		table.integer("location_id").notNull().unsigned().alter({ alterNullable: false });
		table.integer("position").notNull().unsigned().alter();
	});
};

const nullablePlaceholders = async (knex) => {
	for (const tableName of ["proxy_host", "redirection_host", "dead_host", "stream"]) {
		await knex.schema.alterTable(tableName, (table) => {
			table.integer("certificate_id").unsigned().nullable().alter();
			table.integer("npmplus_mtls_certificate_id").unsigned().nullable().alter();
			if (tableName === "proxy_host") table.integer("forward_port").unsigned().nullable().alter();
		});
		await knex(tableName).where("certificate_id", 0).update({ certificate_id: null });
		await knex(tableName).where("npmplus_mtls_certificate_id", 0).update({ npmplus_mtls_certificate_id: null });
	}
	await knex("proxy_host").where("forward_port", 0).update({ forward_port: null });
	await knex.schema.alterTable("npmplus_location", (table) => {
		table.integer("forward_port").unsigned().nullable().alter();
	});
	await knex("npmplus_location").where("forward_port", 0).update({ forward_port: null });
	await knex.schema.alterTable("certificate", (table) => {
		table.integer("npmplus_propagation_seconds").unsigned().nullable().alter();
	});
	await knex("certificate").where("npmplus_propagation_seconds", 0).update({ npmplus_propagation_seconds: null });
	await knex.schema.alterTable("setting", (table) => {
		table.integer("npmplus_status").unsigned().nullable().alter();
	});
	await knex("setting").where("npmplus_status", 0).update({ npmplus_status: null });
};

const revokedSessions = async (knex) => {
	await knex.schema.table("user", (user) => {
		user.json("npmplus_revoked_sessions").notNull().defaultTo([]);
	});
};

const uniqueUserEmail = async (knex) => {
	await knex.schema.alterTable("user", (table) => {
		table.unique(["email"]);
	});
};

const auditLogRequest = async (knex) => {
	await knex.schema.alterTable("audit_log", (table) => {
		table.string("npmplus_ip").notNull().defaultTo("");
		table.text("npmplus_user_agent").notNull().defaultTo("");
	});
};

const sessions = async (knex) => {
	await knex.schema.createTable("npmplus_session", (table) => {
		table.string("id", 16).primary();
		table.dateTime("created_on").notNull();
		table.dateTime("modified_on").notNull();
		table.dateTime("expires_on").notNull();
		table.integer("user_id").notNull().unsigned().index();
		table.string("method").notNull();
		table.string("ip").notNull();
		table.text("user_agent").notNull();
	});
	await knex.schema.table("user", (user) => {
		user.dropColumn("npmplus_revoked_sessions");
	});
};

const sessionJti = async (knex) => {
	await knex.schema.alterTable("npmplus_session", (table) => {
		table.string("jti").notNull();
		table.string("prev_jti").notNull().defaultTo("");
	});
};

// the image hashes clear text passwords here; the fixture has none
const hashAccessListPasswords = () => {};

const upstreams = async (knex) => {
	for (const type of ["proxy", "stream"]) {
		await knex.schema.createTable(`npmplus_${type}_upstream`, (table) => {
			table.increments().primary();
			table.dateTime("created_on").notNull();
			table.dateTime("modified_on").notNull();
			table.integer("owner_user_id").notNull().unsigned();
			table.string("name").notNull();
			table.string("method").notNull().defaultTo("round_robin");
			table.string("hash_key").notNull().defaultTo("");
			table.integer("hash_consistent").notNull().unsigned().defaultTo(0);
			table
				.string("least_time_mode")
				.notNull()
				.defaultTo(type === "proxy" ? "header" : "connect");
			table.integer("least_time_inflight").notNull().unsigned().defaultTo(0);
			table.integer("random_two").notNull().unsigned().defaultTo(0);
			if (type === "proxy") {
				table.integer("sticky_cookie").notNull().unsigned().defaultTo(0);
				table.string("sticky_cookie_name").notNull().defaultTo("");
				table.string("sticky_expires").notNull().defaultTo("");
				table.string("sticky_domain").notNull().defaultTo("");
				table.string("sticky_path").notNull().defaultTo("");
				table.integer("sticky_httponly").notNull().unsigned().defaultTo(0);
				table.integer("sticky_secure").notNull().unsigned().defaultTo(0);
				table.string("sticky_samesite").notNull().defaultTo("");
			}
			table.integer("nginx_online").notNull().unsigned().defaultTo(0);
			table.text("nginx_err").notNull();
			table.string("npmplus_directory").notNull().defaultTo("");
		});
		await knex.schema.createTable(`npmplus_${type}_upstream_server`, (table) => {
			table.increments().primary();
			table.integer("upstream_id").notNull().unsigned().index();
			table.integer("position").notNull().unsigned();
			table.string("host").notNull();
			table.integer("port").unsigned();
			table.string("service").notNull().defaultTo("");
			table.integer("weight").unsigned();
			table.integer("max_fails").unsigned();
			table.integer("fail_timeout").unsigned();
			table.integer("backup").notNull().unsigned().defaultTo(0);
			table.integer("down").notNull().unsigned().defaultTo(0);
			if (type === "proxy") table.integer("drain").notNull().unsigned().defaultTo(0);
		});
	}
	await knex.schema.alterTable("user_permission", (table) => {
		table.string("npmplus_proxy_upstreams").notNull().defaultTo("hidden");
		table.string("npmplus_stream_upstreams").notNull().defaultTo("hidden");
	});
	await knex.schema.alterTable("user_permission", (table) => {
		table.string("npmplus_proxy_upstreams").notNull().alter();
		table.string("npmplus_stream_upstreams").notNull().alter();
	});
};

const accessListGeo = async (knex) => {
	await knex.schema.table("access_list", (table) => {
		table.string("npmplus_geo_mode").notNull().defaultTo("deny");
		table.json("npmplus_geo_countries").notNull().defaultTo([]);
		table.integer("npmplus_geo_status").notNull().defaultTo(444);
	});
};

const UPSTREAM_TABLES = ["npmplus_proxy_upstream", "npmplus_stream_upstream"];
const HOST_TABLES = ["proxy_host", "redirection_host", "dead_host", "stream"];

const groupColumns = async (knex) => {
	for (const tableName of [...HOST_TABLES, ...UPSTREAM_TABLES]) {
		await knex.schema.alterTable(tableName, (table) => {
			table.renameColumn("npmplus_directory", "npmplus_group");
		});
	}
	await knex.schema.alterTable("access_list", (table) => {
		table.string("npmplus_group").notNull().defaultTo("");
	});
};

const streamName = async (knex) => {
	await knex.schema.alterTable("stream", (table) => {
		table.renameColumn("npmplus_description", "npmplus_name");
	});
};

const notes = async (knex) => {
	for (const tableName of [...HOST_TABLES, ...UPSTREAM_TABLES, "access_list"]) {
		await knex.schema.alterTable(tableName, (table) => {
			table.text("npmplus_notes").notNull().defaultTo("");
		});
		await knex.schema.alterTable(tableName, (table) => {
			table.text("npmplus_notes").notNull().alter();
		});
	}
};

const defaultAvatarSvg = async (knex) => {
	await knex("user").where("avatar", "/images/default-avatar.jpg").update({ avatar: "/images/default-avatar.svg" });
};

const acmeProvider = async (knex) => {
	await knex("certificate").where("provider", "letsencrypt").update({ provider: "acme" });
};

const DEVELOP_STEPS = [
	["20261025170922_utc_dates.js", utcDates],
	["20261106000930_location_auth_request_global.js", locationAuthRequestGlobal],
	["20261106144700_user_is_admin.js", userIsAdmin],
	["20261108114500_location_type_without_space.js", locationTypeWithoutSpace],
	["20261108232614_not_null_user_permission_meta.js", notNullUserPermissionMeta],
	["20261115200436_proxy_buffering.js", proxyBuffering],
	["20261115200829_disable_columns.js", disableColumns],
	["20261119002126_drop_dns_challenge.js", dropDnsChallenge],
	["20261130122500_setting_meta_to_columns.js", settingMetaToColumns],
	["20261130124500_location_column_names.js", locationColumnNames],
	["20261130215000_consistent_defaults.js", consistentDefaults],
	["20261130222038_nullable_placeholders.js", nullablePlaceholders],
	["20261204114207_revoked_sessions.js", revokedSessions],
	["20261208200836_unique_user_email.js", uniqueUserEmail],
	["20261212225000_audit_log_request.js", auditLogRequest],
	["20261213205750_sessions.js", sessions],
	["20261213214000_session_jti.js", sessionJti],
	["20261214180000_hash_access_list_passwords.js", hashAccessListPasswords],
	["20261218160000_upstreams.js", upstreams],
	["20261221180000_access_list_geo.js", accessListGeo],
	["20261222180420_group_columns.js", groupColumns],
	["20261222192723_stream_name.js", streamName],
	["20261222194500_notes.js", notes],
	["20261224025953_default_avatar_svg.js", defaultAvatarSvg],
	["20261225001500_acme_provider.js", acmeProvider],
];
const DEVELOP_MIGRATION_NAMES = DEVELOP_STEPS.map(([name]) => name);

const FIXTURE = {
	admin: 1,
	user: 2,
	hosts: { buttons: 1, plain: 2, lossy: [3, 4, 5, 6] },
	locations: { prefix: 1, exact: 2, regex: 3, off: 4, tilde: 5, dollar: 6 },
	// stale: an HTTP challenge certificate that kept the provider of an earlier DNS challenge
	certificates: { dns: 1, http: 2, stale: 3 },
	localTimes: { summer: "2026-07-01 10:00:00", winter: "2026-01-15 10:00:00" },
	defaultSite: { redirect: "https://r.develop.test", html: "<p>fixture</p>", status: 404 },
};

const WHEN = FIXTURE.localTimes.summer;

const insertRows = async (knex, table, rows) => {
	const info = await knex(table).columnInfo();
	for (const row of rows) await knex(table).insert(fillRow(info, row));
};

// the rows of the database before the develop image's own migrations (shape T)
const insertShapeTRows = async (knex) => {
	const dates = { created_on: WHEN, modified_on: WHEN };
	await insertRows(knex, "user", [
		{
			id: 1,
			email: "admin@develop.test",
			name: "Admin",
			roles: '["admin"]',
			npmplus_token_valid_after: 0,
			...dates,
		},
		{ id: 2, email: "user@develop.test", name: "User", roles: "[]", ...dates },
	]);
	await insertRows(knex, "user_permission", [
		{ user_id: 1, visibility: "all", meta: null, ...dates },
		{ user_id: 2, visibility: "user", meta: null, ...dates },
	]);
	await insertRows(knex, "auth", [
		{ user_id: 1, type: "password", secret: "fixture-secret", ...dates },
		{ user_id: 2, type: "password", secret: "fixture-secret", ...dates },
	]);
	await insertRows(knex, "certificate", [
		{
			id: 1,
			owner_user_id: 1,
			provider: "letsencrypt",
			nice_name: "dns",
			npmplus_dns_challenge: 1,
			npmplus_dns_provider: "cloudflare",
			npmplus_dns_provider_credentials: "dns_cloudflare_api_token = fixture-token",
			npmplus_propagation_seconds: 0,
			expires_on: FIXTURE.localTimes.winter,
			domain_names: '["*.develop.test"]',
			created_on: WHEN,
			modified_on: WHEN,
		},
		{
			id: 2,
			owner_user_id: 1,
			provider: "",
			nice_name: "http",
			npmplus_dns_challenge: 0,
			npmplus_propagation_seconds: 0,
			expires_on: WHEN,
			domain_names: '["http.develop.test"]',
			created_on: WHEN,
			modified_on: WHEN,
		},
		{
			id: 3,
			owner_user_id: 1,
			provider: "letsencrypt",
			nice_name: "stale",
			npmplus_dns_challenge: 0,
			npmplus_dns_provider: "cloudflare",
			npmplus_dns_provider_credentials: "dns_cloudflare_api_token = stale-token",
			npmplus_propagation_seconds: 0,
			expires_on: WHEN,
			domain_names: '["stale.develop.test"]',
			created_on: WHEN,
			modified_on: WHEN,
		},
	]);
	await insertRows(knex, "access_list", [{ id: 1, owner_user_id: 1, name: "fixture list", ...dates }]);
	const proxy = (id, domain, extra = {}) => ({
		id,
		owner_user_id: 1,
		domain_names: JSON.stringify([domain]),
		certificate_id: 0,
		forward_port: 0,
		npmplus_proxy_response_buffering: 0,
		...dates,
		...extra,
	});
	await insertRows(knex, "proxy_host", [
		proxy(1, "one.develop.test", {
			certificate_id: 1,
			forward_port: 8080,
			caching_enabled: 1,
			block_exploits: 1,
			allow_websocket_upgrade: 1,
			npmplus_crowdsec_appsec: 1,
			npmplus_proxy_request_buffering: 1,
			npmplus_proxy_response_buffering: 1,
		}),
		proxy(2, "two.develop.test"),
		...[3, 4, 5, 6].map((id) => proxy(id, `b${id}.develop.test`)),
	]);
	const location = (id, hostId, extra) => ({ id, proxy_host_id: hostId, ...extra });
	await insertRows(knex, "npmplus_location", [
		location(1, 1, {
			path: "/api",
			location_type: "^~ ",
			npmplus_enabled: 1,
			advanced_config: "add_header X-Fixture 1;",
			forward_port: 9000,
			npmplus_crowdsec_appsec: 1,
		}),
		location(2, 1, { path: "/exact", location_type: "= " }),
		location(3, 2, { path: "/re", location_type: "~* " }),
		location(4, 2, {
			path: "/plain",
			location_type: "",
			forward_port: 0,
			npmplus_enabled: 0,
			npmplus_proxy_response_buffering: 0,
		}),
		location(5, 2, { path: "/tilde", location_type: "~ " }),
		// the develop image's "$" type (set after its migrations, below)
		location(6, 2, { path: "/dollar", location_type: "" }),
	]);
	await insertRows(knex, "npmplus_proxy_host_access_list", [
		{ proxy_host_id: 1, location_id: 0, access_list_id: 1, position: 0 },
	]);
	const host = { owner_user_id: 1, certificate_id: 0, npmplus_mtls_certificate_id: 0, ...dates };
	await insertRows(knex, "redirection_host", [{ ...host, domain_names: '["redirect.develop.test"]' }]);
	await insertRows(knex, "dead_host", [{ ...host, domain_names: '["dead.develop.test"]' }]);
	await insertRows(knex, "stream", [
		{ ...host, incoming_port: 5000, forwarding_host: "10.0.0.1", forwarding_port: 5001 },
	]);
	// setup.js writes this row at the first start; the fixture has no start behind it
	await insertRows(knex, "setting", [
		{
			id: "default-site",
			name: "Default Site",
			description: "What to show when Nginx is hit with an unknown Host",
		},
	]);
	await knex("setting")
		.where("id", "default-site")
		.update({
			value: "html",
			meta: JSON.stringify({
				redirect: FIXTURE.defaultSite.redirect,
				html: FIXTURE.defaultSite.html,
				status: FIXTURE.defaultSite.status,
			}),
		});
	await insertRows(knex, "audit_log", [
		{ user_id: 1, action: "created", object_type: "proxy-host", object_id: 1, ...dates },
	]);
};

// rows of the features the newest migrations brought: upstream groups in use, country rules, groups, notes
const insertNewerRows = async (knex) => {
	const dates = { created_on: WHEN, modified_on: WHEN };
	const group = (id, name, extra = {}) => ({ id, owner_user_id: 1, name, nginx_err: "", ...dates, ...extra });
	const server = (id, position, address, extra = {}) => {
		const [host, port] = address.split(":");
		return { upstream_id: id, position, host, port: port ? Number(port) : null, ...extra };
	};
	await insertRows(knex, "npmplus_proxy_upstream", [
		group(1, "plain group", { method: "least_conn" }),
		group(2, "sticky group", { sticky_cookie: 1, sticky_cookie_name: "srv" }),
		group(3, "unused group"),
		group(4, "fast group", { method: "least_time" }),
		group(5, "random group", { method: "random" }),
		group(6, "odd group", { method: "hash", hash_key: "$cookie_user" }),
	]);
	await insertRows(knex, "npmplus_proxy_upstream_server", [
		server(1, 0, "10.9.0.1:8080", { weight: 3 }),
		server(1, 1, "10.9.0.2:8081", { max_fails: 0, fail_timeout: 30 }),
		server(1, 2, "10.9.0.3:8082", { backup: 1 }),
		server(2, 0, "10.9.1.1:80"),
		server(2, 1, "10.9.1.2:80", { drain: 1 }),
		server(3, 0, "10.9.2.1:80"),
		server(4, 0, "10.9.4.1:80"),
		server(4, 1, "10.9.4.2:80", { backup: 1 }),
		server(5, 0, "10.9.5.1:80"),
		server(5, 1, "10.9.5.2:80"),
		server(6, 0, "10.9.6.1:80", { weight: 500, fail_timeout: 0 }),
		server(6, 1, "srv.develop.test", { service: "http" }),
		server(6, 2, "10.9.6.2:80"),
	]);
	await insertRows(knex, "npmplus_stream_upstream", [
		group(1, "db group", { method: "hash", hash_key: "$remote_addr" }),
	]);
	await insertRows(knex, "npmplus_stream_upstream_server", [
		server(1, 0, "10.9.3.1:5432"),
		server(1, 1, "10.9.3.2:5432", { weight: 2 }),
	]);
	await knex("proxy_host").where("id", 1).update({
		forward_scheme: "http",
		forward_host: "up_1/app",
		forward_port: null,
		npmplus_auth_request: "authelia",
		npmplus_auth_request_upstream: "http://up_1",
		npmplus_group: "Production",
		npmplus_notes: "Runs on the NAS\nsecond line",
	});
	await knex("proxy_host")
		.where("id", 2)
		.update({ npmplus_notes: "long ".repeat(100) });
	for (const [id, upstream] of [
		[3, 4],
		[4, 5],
		[5, 6],
	]) {
		await knex("proxy_host")
			.where({ id })
			.update({ forward_scheme: "http", forward_host: `up_${upstream}`, forward_port: null });
	}
	await knex("npmplus_location")
		.where("id", FIXTURE.locations.prefix)
		.update({ forward_scheme: "http", forward_host: "up_2", forward_port: null });
	await knex("stream").update({
		forwarding_host: "up_1",
		forwarding_port: "",
		npmplus_name: "MariaDB",
		npmplus_notes: "a note",
	});
	await knex("dead_host").update({ npmplus_notes: "gone" });
	const list = (id, name, [mode, ...countries], extra = {}) => ({
		id,
		owner_user_id: 1,
		name,
		npmplus_geo_mode: mode,
		npmplus_geo_countries: JSON.stringify(countries),
		...dates,
		...extra,
	});
	await insertRows(knex, "access_list", [
		list(2, "two countries", ["allow", "AT", "DE", "private", "unknown"], {
			npmplus_geo_status: 403,
			npmplus_group: "g",
			npmplus_notes: "n",
		}),
		list(3, "not france", ["deny", "FR", "private"], { npmplus_notes: "" }),
		// nobody but local visitors: still nobody else in NPMpro
		list(4, "local only", ["allow", "private"], { npmplus_notes: "" }),
	]);
	await knex("user").where("id", FIXTURE.user).update({ avatar: "/images/default-avatar.svg" });
};

/**
 * On an empty database of any engine, builds the state the upstream develop image leaves
 *
 * @param   {Object}  knex
 * @param   {Object}  db       the tempSqlite the knex belongs to
 * @param   {Object}  [options]  { rows: synthetic rows, leftoverKnexTables: the empty knex_migrations tables of the field,
 *                               through: the last develop migration the image ran (an older build ran fewer) }
 * @returns {Promise}
 */
const buildDevelopDatabase = async (
	knex,
	db,
	{ rows = true, leftoverKnexTables = false, through = DEVELOP_MIGRATION_NAMES.at(-1) } = {},
) => {
	const steps = DEVELOP_STEPS.slice(0, DEVELOP_MIGRATION_NAMES.indexOf(through) + 1);
	const ran = new Set(steps.map(([name]) => name));
	await migrateThrough(knex, db, LAST_BEFORE_T);
	if (rows) await insertShapeTRows(knex);
	for (const [, step] of steps) await step(knex);
	if (rows) {
		if (ran.has("20261204114207_revoked_sessions.js") && !ran.has("20261213205750_sessions.js")) {
			await knex("user").where("id", 1).update({ npmplus_revoked_sessions: '["fixture-sid"]' });
		}
		if (ran.has("20261115200436_proxy_buffering.js")) {
			const modes = { 3: "on_forced", 4: "ram_only_auto", 5: "ram_only_forced", 6: "off_forced" };
			for (const [id, mode] of Object.entries(modes)) {
				await knex("proxy_host").where("id", id).update({ npmplus_proxy_response_buffering: mode });
			}
			await knex("npmplus_location").where("id", 4).update({ npmplus_proxy_response_buffering: "off_forced" });
		}
		await knex("npmplus_location").where("id", FIXTURE.locations.dollar).update({ location_type: "$" });
	}
	await knex("migrations").whereIn("name", DELETED_BY_IMAGE).delete();
	const last = Number((await knex("migrations").max({ batch: "batch" }))[0].batch ?? 0);
	await knex("migrations").insert(steps.map(([name]) => ({ name, batch: last + 1, migration_time: new Date() })));
	if (leftoverKnexTables) {
		await knex.schema.createTable("knex_migrations", (table) => {
			table.increments();
			table.string("name");
			table.integer("batch");
			table.timestamp("migration_time");
		});
		await knex.schema.createTable("knex_migrations_lock", (table) => {
			table.increments("index");
			table.integer("is_locked");
		});
	}
};

// every table rebuild waits for the disk otherwise; a test database needs no crash safety
const NO_SYNC = "PRAGMA synchronous = OFF";

// one template per option set and process, copied for every caller (the pattern of migratedSqlite)
const templates = new Map();
const developTemplate = (options) => {
	const key = JSON.stringify(options);
	if (!templates.has(key)) {
		templates.set(
			key,
			(async () => {
				const db = await tempSqlite("develop-template.sqlite");
				process.once("exit", () => rmSync(db.dir, { recursive: true, force: true }));
				const knex = knexFactory(knexConfigOf(db.connection));
				try {
					await knex.raw(NO_SYNC);
					await buildDevelopDatabase(knex, db, options);
					const out = `${db.file}.copy`;
					await knex.raw("vacuum into ?", [out]);
					return out;
				} finally {
					await knex.destroy();
				}
			})(),
		);
	}
	return templates.get(key);
};

/**
 * A copy of a per-process SQLite template of the develop image state
 *
 * @param   {Object}  [options]  see buildDevelopDatabase
 * @returns {Promise<{ dir, file, connection, knex, cleanup }>}
 */
const developSqlite = async (options = {}) => {
	const template = await developTemplate(options);
	const db = await tempSqlite();
	await copyFile(template, db.file);
	const knex = knexFactory(knexConfigOf(db.connection));
	await knex.raw(NO_SYNC);
	return {
		...db,
		knex,
		cleanup: async () => {
			await knex.destroy();
			await db.cleanup();
		},
	};
};

export { buildDevelopDatabase, DEVELOP_MIGRATION_NAMES, developSqlite, FIXTURE, insertNewerRows };
