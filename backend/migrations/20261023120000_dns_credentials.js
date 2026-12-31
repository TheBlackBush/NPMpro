import dnsPlugins from "../certbot/dns-plugins.json" with { type: "json" };
import { defaultSecretBox } from "../lib/secret-box.js";
import { migrate as logger } from "../logger.js";

const migrateName = "dns_credentials";

// frozen copy of the parsing rules of lib/dns-credential-values.js at the time of this migration (do not import lib/)
const unquoteValue = (raw) => {
	const text = raw.trim();
	for (const quote of ['"""', '"', "'"]) {
		if (!text.startsWith(quote)) continue;
		const end = text.indexOf(quote, quote.length);
		if (end !== -1) return text.slice(quote.length, end);
	}
	const hash = text.indexOf("#");
	return (hash === -1 ? text : text.slice(0, hash)).trim();
};
const lineBreakPattern = /\r?\n/u;
const keyPairs = (raw) => {
	const fields = {};
	for (const line of String(raw ?? "").split(lineBreakPattern)) {
		const text = line.trim();
		if (text === "" || text.startsWith("#") || text.startsWith(";")) continue;
		const at = text.indexOf("=");
		if (at < 1) continue;
		fields[text.slice(0, at).trim()] = unquoteValue(text.slice(at + 1));
	}
	return Object.keys(fields)
		.sort((a, b) => Number(a > b) - Number(a < b))
		.map((key) => `${key}=${fields[key]}`);
};

/**
 * Migrate
 *
 * @see https://knexjs.org/guide/migrations.html#migration-api
 *
 * @param   {Object}  knex
 * @param   {Object}  [options]          tests inject encrypt
 * @returns {Promise}
 */
const up = async (knex, { encrypt = defaultSecretBox.encrypt } = {}) => {
	logger.info(`[${migrateName}] Migrating Up...`);

	// MySQL DDL is not transactional, so every step tolerates a partially applied earlier run
	if (!(await knex.schema.hasTable("npmplus_dns_credential"))) {
		await knex.schema.createTable("npmplus_dns_credential", (table) => {
			table.increments().primary();
			table.dateTime("created_on").notNull();
			table.dateTime("modified_on").notNull();
			table.integer("owner_user_id").notNull().unsigned();
			table.string("name", 255).notNull();
			table.string("provider", 255).notNull();
			table.text("values").notNull();
			table.unique(["owner_user_id", "name"]);
		});
	}
	if (!(await knex.schema.hasColumn("certificate", "npmplus_dns_credential_id"))) {
		await knex.schema.alterTable("certificate", (table) => {
			table.integer("npmplus_dns_credential_id").unsigned().nullable().defaultTo(null);
		});
	}
	logger.info(`[${migrateName}] npmplus_dns_credential Table created`);

	if (await knex.schema.hasColumn("certificate", "npmplus_dns_provider_credentials")) {
		const now = knex.fn.now();
		const groups = new Map();
		// certificates already linked by an earlier, interrupted run are skipped
		const certificates = await knex("certificate")
			.where("npmplus_dns_challenge", 1)
			.whereNull("npmplus_dns_credential_id")
			.select("id", "owner_user_id", "npmplus_dns_provider", "npmplus_dns_provider_credentials")
			.orderBy("id");
		const takenNames = new Set(
			(await knex("npmplus_dns_credential").select("owner_user_id", "name")).map((row) =>
				JSON.stringify([row.owner_user_id, row.name]),
			),
		);

		// where the search for a free name goes on: the numbers below are taken
		const nextNumbers = new Map();
		for (const cert of certificates) {
			// one key written in different ways (spacing, quotes, comments, key order) is one credential
			const pairs = keyPairs(cert.npmplus_dns_provider_credentials);
			const groupKey = JSON.stringify([
				cert.owner_user_id,
				cert.npmplus_dns_provider,
				pairs.length > 0 ? pairs : cert.npmplus_dns_provider_credentials,
			]);
			if (!groups.has(groupKey)) {
				const baseName = dnsPlugins[cert.npmplus_dns_provider]?.name ?? cert.npmplus_dns_provider;
				let name = baseName;
				const numberKey = JSON.stringify([cert.owner_user_id, baseName]);
				let n = nextNumbers.get(numberKey) ?? 2;
				for (; takenNames.has(JSON.stringify([cert.owner_user_id, name])); n++) {
					name = `${baseName} ${n}`;
				}
				nextNumbers.set(numberKey, n);
				takenNames.add(JSON.stringify([cert.owner_user_id, name]));
				const [inserted] = await knex("npmplus_dns_credential").insert(
					{
						created_on: now,
						modified_on: now,
						owner_user_id: cert.owner_user_id,
						name,
						provider: cert.npmplus_dns_provider,
						values: encrypt({ ini: cert.npmplus_dns_provider_credentials }),
					},
					["id"],
				);
				groups.set(groupKey, typeof inserted === "object" ? inserted.id : inserted);
			}
			await knex("certificate")
				.where("id", cert.id)
				.update({ npmplus_dns_credential_id: groups.get(groupKey) });
		}
		logger.info(
			`[${migrateName}] ${groups.size} DNS credential(s) created from ${certificates.length} certificate(s)`,
		);

		await knex.schema.alterTable("certificate", (table) => {
			table.dropColumn("npmplus_dns_provider_credentials");
		});
	}
	logger.info(`[${migrateName}] certificate Table altered`);
};

/**
 * Undo Migrate
 *
 * @param   {Object} _knex
 * @returns {Promise}
 */
const down = (_knex) => {
	throw new Error(`[${migrateName}] You can't migrate down this one.`);
};

export { down, up };
