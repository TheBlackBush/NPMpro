import { createSecretBox } from "../../lib/secret-box.js";
import { fillRow } from "./database.js";

// Rows with one sealed value per entry of the value registry (fake values), for the sealed value walker tests on
// SQLite and on the real servers. Every insert goes through the columns the table has, so a migration change shows.

const NOW = "2026-12-05 10:00:00";
const keyA = Buffer.alloc(32, 1);
const keyB = Buffer.alloc(32, 2);
const boxOf = (key) => createSecretBox({ forEncrypt: () => key, current: () => key });

const insert = async (knex, table, overrides) => {
	const info = await knex(table).columnInfo();
	const query = knex(table).insert(fillRow(info, overrides));
	// MySQL has no returning: its insert answers the new id
	const [id] = await (knex.client.config.client === "pg" ? query.returning("id") : query);
	return typeof id === "object" ? id.id : id;
};

const SETTINGS = {
	oidc: ["client_secret"],
	email: ["password"],
	geoip: ["license_key"],
	crowdsec: ["api_key", "captcha_secret_key"],
	"traffic-state": ["visitor_key"],
};

// the payload of each value is derived from its place, so a test can compare payloads after a re-seal
const payloadOf = (place) => ({ place });

/**
 * @param   {Object}  knex
 * @param   {Object}  keys  the key per place; "default" for the rest
 * @returns {Promise<Object>}  the ids of the rows made
 */
const seedSealed = async (knex, keys = {}) => {
	const seal = (place, payload = payloadOf(place)) => boxOf(keys[place] ?? keys.default ?? keyA).encrypt(payload);
	const ids = {};
	for (const [id, names] of Object.entries(SETTINGS)) {
		const meta = Object.fromEntries(names.map((name) => [name, seal(`setting:${id}.${name}`)]));
		await insert(knex, "setting", {
			id,
			name: id,
			description: "",
			value: "",
			meta: JSON.stringify({ ...meta, plain: "x" }),
		});
	}
	ids.dns = await insert(knex, "npmpro_dns_credential", {
		values: seal("dns", { token: "t" }),
		created_on: NOW,
		modified_on: NOW,
	});
	ids.ddns = await insert(knex, "npmpro_ddns_record", {
		provider: "custom",
		enabled: true,
		state: "ok",
		secret: seal("ddns", { url: "https://u.example" }),
		meta: "{}",
		created_on: NOW,
		modified_on: NOW,
	});
	ids.webhook = await insert(knex, "npmpro_webhook", {
		name: "hook",
		url: seal("webhook.url"),
		url_hint: "https://h.example",
		secret: seal("webhook.secret"),
		previous_secret: seal("webhook.previous"),
		previous_secret_until: NOW,
		events: '["*"]',
		enabled: true,
		created_on: NOW,
		modified_on: NOW,
	});
	ids.schedule = await insert(knex, "npmpro_backup_schedule", {
		name: "nightly",
		enabled: true,
		frequency: "daily",
		time: "03:00",
		types: '["settings_runtime"]',
		protection: "passphrase",
		passphrase: seal("schedule", { passphrase: "a long passphrase" }),
		keep: 5,
		next_run_at: NOW,
		created_on: NOW,
		modified_on: NOW,
	});
	ids.acme = await insert(knex, "npmpro_acme_account", {
		server: "https://acme.example/dir",
		eab_kid: seal("acme.kid"),
		eab_hmac_key: seal("acme.hmac"),
		created_on: NOW,
		modified_on: NOW,
	});
	ids.user = await insert(knex, "user", {
		email: "a@example.com",
		name: "A",
		roles: "[]",
		created_on: NOW,
		modified_on: NOW,
	});
	ids.totp = await insert(knex, "auth", {
		user_id: ids.user,
		type: "totp",
		secret: seal("totp", { totp: "BASE32TOTP" }),
		created_on: NOW,
		modified_on: NOW,
	});
	ids.pending = await insert(knex, "auth", {
		user_id: ids.user,
		type: "totp_pending",
		secret: "LEGACYPLAIN",
		created_on: NOW,
		modified_on: NOW,
	});
	ids.password = await insert(knex, "auth", {
		user_id: ids.user,
		type: "password",
		secret: "$argon2id$hash",
		created_on: NOW,
		modified_on: NOW,
	});
	return ids;
};

export { boxOf, insert, keyA, keyB, NOW, payloadOf, seedSealed };
