// Installations of nginx-proxy-manager and NPMplus as they are on disk, built from NPMpro's own copies of their
// migrations with synthetic rows and files. Every address, name, key and password is made up.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import knexFactory from "knex";
import { create } from "tar";
import { knexConfigOf } from "../../lib/database/knex-config.js";
import { MIGRATIONS } from "../../lib/database/schema.js";
import { fillRow } from "./database.js";
import { buildDevelopDatabase } from "./legacy-develop.js";

const NOW = "2025-01-01 10:00:00";
// biome-ignore lint/security/noSecrets: a made-up account id
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const OLD_PASSWORD = "old-password-1";
const V2_9_0 = [
	"20180618015850_initial.js",
	"20180929054513_websockets.js",
	// biome-ignore lint/security/noSecrets: a migration file name
	"20181019052346_forward_host.js",
	"20181113041458_http2_support.js",
	"20181213013211_forward_scheme.js",
	"20190104035154_disabled.js",
	"20190215115310_customlocations.js",
	"20190218060101_hsts.js",
	"20190227065017_settings.js",
	"20200410143839_access_list_client.js",
	"20200410143840_access_list_client_fix.js",
	"20201014143841_pass_auth.js",
	"20210210154702_redirection_scheme.js",
	"20210210154703_redirection_status_code.js",
];
const V2_17_1 = [
	...V2_9_0,
	"20210423103500_stream_domain.js",
	"20211108145214_regenerate_default_host.js",
	"20240427161436_stream_ssl.js",
	"20251111090000_redirect_auto_scheme.js",
	"20260131163528_trust_forwarded_proto.js",
	"20260906220000_user_permission_meta.js",
];
// NPMplus 2026-12-19-r1
const PLUS_RELEASE = [
	"14022026145603_http3_support.js",
	"20180618015850_initial.js",
	"20180929054513_websockets.js",
	// biome-ignore lint/security/noSecrets: a migration file name
	"20181019052346_forward_host.js",
	"20181113041458_http2_support.js",
	"20181213013211_forward_scheme.js",
	"20190104035154_disabled.js",
	"20190215115310_customlocations.js",
	"20190218060101_hsts.js",
	"20190227065017_settings.js",
	"20200410143839_access_list_client.js",
	"20200410143840_access_list_client_fix.js",
	"20201014143841_pass_auth.js",
	"20210210154702_redirection_scheme.js",
	"20210210154703_redirection_status_code.js",
	"20210423103500_stream_domain.js",
	"20211108145214_regenerate_default_host.js",
	"20240427161436_stream_ssl.js",
	"20240711144745_change_incoming_port_to_string.js",
	"20240921100301_regenerate_default_host.js",
	"20241230192345_change_forwarding_port_to_string.js",
	"20250123132545_allow_empty_forwarding_port.js",
	"20250518142020_allow_empty_stream_forwarding_port.js",
	"20250627140440_stream_proxy_protocol_forwarding.js",
	"20251111090000_redirect_auto_scheme.js",
	// biome-ignore lint/security/noSecrets: a migration file name
	"20260119174530_stream_proxy_ssl.js",
	"20260127122645_stream_rename_pp_and_tls.js",
	"20260131163528_trust_forwarded_proto.js",
	"20260161994605_reset_button_values.js",
	"202602081406011_new_proxy_buttons.js",
	"20260208140601_new_proxy_buttons.js",
	"20260208223213_new_proxy_selections.js",
	"20260214145603_http3_support.js",
	"202602142050081_new_and_split_proxy_buttons.js",
	"20260214205008_new_and_split_proxy_buttons.js",
	"20260218120000_add_stream_description.js",
	"20260325222306_proxy_location_config.js",
	"20260325224622_stream_advanced_config.js",
	"20260331194500_multiple_access_lists.js",
	"20260404150850_revert_redirect_auto_scheme.js",
	"20260604214922_auth_request_upstream.js",
	"20260604223200_disable_uri_sanitisation.js",
	"20260604231800_spoof_host_header.js",
	"20260704213418_disable_uri_sanitisation_default.js",
	"20260724211423_drop_access_list_relation_foreign_keys.js",
	"20260724213114_restore_proxy_host_access_list.js",
	"20261402145603_http3_support.js",
];

const json = JSON.stringify;

const runOnly = (knex, names) =>
	knex.migrate.latest({
		tableName: MIGRATIONS.tableName,
		migrationSource: {
			getMigrations: async () => names,
			getMigrationName: (name) => name,
			getMigration: (name) => import(`${MIGRATIONS.directory}/${name}`),
		},
	});

/** Inserts a row with only the columns this age of the table has */
const put = async (knex, table, values) => {
	const info = await knex(table).columnInfo();
	const row = fillRow(info, { created_on: NOW, modified_on: NOW, is_deleted: 0, meta: "{}", ...values });
	const [id] = await knex(table).insert(Object.fromEntries(Object.entries(row).filter(([name]) => name in info)));
	return id;
};

const insertRows = async (knex, { provider, credentials, defaultSite }) => {
	const secret = await bcrypt.hash(OLD_PASSWORD, 4);
	for (const [name, email, roles] of [
		["Old Admin", "old-admin@example.com", ["admin"]],
		["Old User", "john.doe@example.com", []],
	]) {
		const id = await put(knex, "user", {
			name,
			nickname: name,
			email,
			roles: json(roles),
			avatar: "",
			is_disabled: 0,
		});
		await put(knex, "auth", { user_id: id, type: "password", secret });
		await put(knex, "user_permission", {
			user_id: id,
			visibility: id === 1 ? "all" : "user",
			...Object.fromEntries(
				["proxy_hosts", "redirection_hosts", "dead_hosts", "streams", "access_lists", "certificates"].map(
					(name_) => [name_, "manage"],
				),
			),
		});
	}
	const le = { owner_user_id: 1, provider: "letsencrypt", expires_on: NOW };
	await put(knex, "certificate", {
		...le,
		nice_name: "dns.example.com",
		domain_names: json(["dns.example.com"]),
		meta: json({
			dns_challenge: true,
			dns_provider: provider,
			dns_provider_credentials: credentials,
			letsencrypt_agree: true,
			letsencrypt_email: "le@example.com",
		}),
	});
	await put(knex, "certificate", {
		...le,
		provider: "other",
		nice_name: "Custom",
		domain_names: json(["custom.example.com"]),
	});
	await put(knex, "access_list", { owner_user_id: 2, name: "Family", satisfy_any: 0, pass_auth: 0 });
	await put(knex, "access_list_auth", { access_list_id: 1, username: "family", password: "list-password" });
	const host = { owner_user_id: 2, enabled: 1, certificate_id: 0, advanced_config: "", access_list_id: 0 };
	await put(knex, "proxy_host", {
		...host,
		domain_names: json(["app.example.com"]),
		forward_scheme: "http",
		forward_host: "10.0.0.1",
		forward_port: 8080,
		access_list_id: 1,
		caching_enabled: 1,
		block_exploits: 0,
		allow_websocket_upgrade: 1,
		locations: json([
			{ path: "/api", forward_scheme: "http", forward_host: "10.0.0.2", forward_port: 81, advanced_config: "" },
		]),
	});
	await put(knex, "redirection_host", {
		...host,
		domain_names: json(["old.example.com"]),
		forward_domain_name: "example.org",
		forward_scheme: "https",
		forward_http_code: 301,
		preserve_path: 1,
	});
	await put(knex, "dead_host", { ...host, domain_names: json(["gone.example.com"]) });
	if (defaultSite) {
		await put(knex, "setting", {
			id: "default-site",
			name: "Default Site",
			description: "",
			value: "html",
			meta: json({ html: "<h1>old</h1>" }),
		});
	}
	await put(knex, "audit_log", { user_id: 1, object_type: "user", object_id: 1, action: "created" });
};

const pemOf = (dir, name) => {
	const key = path.join(dir, `${name}.key`);
	const pem = execFileSync(
		"openssl",
		[
			"req",
			"-x509",
			"-newkey",
			"ec",
			"-pkeyopt",
			"ec_paramgen_curve:prime256v1",
			"-nodes",
			"-keyout",
			key,
			"-subj",
			`/CN=${name}`,
			"-days",
			"90",
		],
		{ stdio: ["ignore", "pipe", "ignore"] },
	).toString();
	return { pem, key: execFileSync("cat", [key]).toString() };
};

const renewalConf = (root, authenticator) => `version = 2.9.0
archive_dir = ${root}/archive/npm-1
cert = ${root}/live/npm-1/cert.pem
[renewalparams]
account = ${ACCOUNT}
authenticator = ${authenticator}
server = https://acme-v02.api.letsencrypt.org/directory
key_type = ecdsa
renew_hook = touch /tmp/hooked
pre_hook = touch /tmp/hooked
`;

/**
 * An old installation in a folder of its own
 *
 * @param   {Object}  [options]
 * @param   {"npm-2.9.0" | "npm-2.17.1" | "plus" | "plus-develop"}  [options.kind]
 * @param   {string}  [options.provider]       DNS provider of the first certificate
 * @param   {string}  [options.credentials]    its credentials text
 * @param   {string}  [options.authenticator]  of its renewal conf
 * @param   {Function} [options.alter]         (knex) => Promise, changes the database before it is closed
 * @returns {Promise<{ dir: string, dataDir: string, database: string, archive: Function, cleanup: Function }>}  dir
 *          holds data/ and, for nginx-proxy-manager, etc/letsencrypt/; archive(paths) packs it as tar.gz
 */
const oldInstall = async ({
	kind = "npm-2.17.1",
	provider = "cloudflare",
	credentials = "dns_cloudflare_api_token = made-up-token",
	authenticator = "dns-cloudflare",
	alter = async () => {},
} = {}) => {
	const plus = kind.startsWith("plus");
	const dir = await mkdtemp(path.join(os.tmpdir(), "old-install-"));
	const dataDir = path.join(dir, "data");
	const database = path.join(dataDir, plus ? "npmplus/database.sqlite" : "database.sqlite");
	await mkdir(path.dirname(database), { recursive: true });
	const knex = knexFactory(knexConfigOf({ engine: "sqlite", file: database }));
	try {
		await knex.raw("pragma synchronous = off");
		if (kind === "plus-develop") await buildDevelopDatabase(knex, { dir });
		else {
			await runOnly(knex, { "npm-2.9.0": V2_9_0, "npm-2.17.1": V2_17_1, plus: PLUS_RELEASE }[kind]);
			await insertRows(knex, { provider, credentials, defaultSite: kind !== "npm-2.9.0" });
		}
		await alter(knex);
	} finally {
		await knex.destroy();
	}
	const file = async (rel, text) => {
		await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
		await writeFile(path.join(dir, rel), text);
	};
	const certbot = plus ? "data/tls/certbot" : "etc/letsencrypt";
	const own = pemOf(dir, "dns.example.com");
	for (const name of ["cert", "chain", "fullchain"]) await file(`${certbot}/archive/npm-1/${name}1.pem`, own.pem);
	await file(`${certbot}/archive/npm-1/privkey1.pem`, own.key);
	await file(
		`${certbot}/renewal/npm-1.conf`,
		renewalConf(plus ? "/data/tls/certbot" : "/etc/letsencrypt", authenticator),
	);
	await file(`${certbot}/renewal-hooks/deploy/run.sh`, "touch /tmp/hooked\n");
	await file(`${certbot}/accounts/acme-v02.api.letsencrypt.org/directory/${ACCOUNT}/private_key.json`, "{}");
	const custom = pemOf(dir, "custom.example.com");
	const customDir = plus ? "data/tls/custom/npm-2" : "data/custom_ssl/npm-2";
	await file(`${customDir}/fullchain.pem`, `${custom.pem}${own.pem}`);
	await file(`${customDir}/privkey.pem`, custom.key);
	await file(plus ? "data/custom_nginx/http.conf" : "data/nginx/custom/http.conf", "# from the old installation\n");
	await file(plus ? "data/html/index.html" : "data/nginx/default_www/index.html", "<h1>old</h1>\n");
	await file("data/logs/fallback_access.log", "a line\n");
	return {
		dir,
		dataDir,
		database,
		archive: async (paths = plus ? ["data"] : ["data", "etc"], { cwd = dir, gzip = true } = {}) =>
			Buffer.concat(await Array.fromAsync(create({ gzip, cwd, portable: true }, paths))),
		cleanup: () => rm(dir, { recursive: true, force: true }),
	};
};

export { ACCOUNT, OLD_PASSWORD, oldInstall };
