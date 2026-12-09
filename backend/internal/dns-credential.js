import { mkdir, rm, writeFile } from "node:fs/promises";
import dnsPlugins from "../certbot/dns-plugins.json" with { type: "json" };
import { assertProviderForNew } from "../lib/certbot.js";
import { zoneLister } from "../lib/ddns/providers/index.js";
import { testCredential } from "../lib/dns-check/credential-test.js";
import {
	buildValues,
	credentialFields,
	credentialKey,
	publicView,
	secretValuesOf,
	toIni,
} from "../lib/dns-credential-values.js";
import { normalizeDomainName } from "../lib/dns-domain-name.js";
import errs from "../lib/error.js";
import { rooted } from "../lib/paths.js";
import { defaultSecretBox, SecretBoxError } from "../lib/secret-box.js";
import certificateModel from "../models/certificate.js";
import ddnsRecordModel from "../models/ddns_record.js";
import dnsCredentialModel from "../models/dns_credential.js";
import internalAuditLog from "./audit-log.js";
import internalDnsDomain from "./dns-domain.js";

const credentialsDir = rooted("/tmp/certbot-credentials");

const decryptOrNull = (row) => {
	try {
		return defaultSecretBox.decrypt(row.values);
	} catch (err) {
		if (err instanceof SecretBoxError) return null;
		throw err;
	}
};

const GRAPH = "[owner,certificates,domains]";
const NO_CHANGES = Object.freeze({ added: [], removed: [] });
const byName = (a, b) => a.localeCompare(b);

const toPublic = (row) => {
	const values = decryptOrNull(row);
	const json = { ...row.toJSON(), ...publicView(row.provider, values), decrypt_error: values === null };
	// expanded domains are names only
	if (Array.isArray(row.domains)) json.domains = row.domains.map((domain) => domain.name).sort(byName);
	return json;
};

// the domain changes of a save, for the audit meta; nothing when none changed
const domainMeta = ({ added, removed }) => ({
	...(added.length > 0 ? { domains_added: added } : {}),
	...(removed.length > 0 ? { domains_removed: removed } : {}),
});

// id -> the lowest id of another row with the same owner, provider and key (absent when none or undecryptable)
const sameKeyIds = (rows) => {
	const groups = new Map();
	for (const row of rows) {
		const values = decryptOrNull(row);
		const key = values === null ? null : credentialKey(values);
		if (key === null) continue;
		const group = `${row.owner_user_id}\n${row.provider}\n${key}`;
		groups.set(group, [...(groups.get(group) ?? []), row.id]);
	}
	const result = new Map();
	for (const members of groups.values()) {
		for (const id of members) {
			const others = members.filter((other) => other !== id);
			if (others.length > 0) result.set(id, Math.min(...others));
		}
	}
	return result;
};

const withDomains = async (row) => ({ ...toPublic(row), domains: await internalDnsDomain.namesOf(row.id) });

// audit log meta without values
const auditMeta = (row) => ({ id: row.id, name: row.name, provider: row.provider, owner_user_id: row.owner_user_id });

const internalDnsCredential = {
	getAll: async (access, expand, searchQuery) => {
		access.can("certificates:view");
		const query = dnsCredentialModel.query().allowGraph(GRAPH).orderBy("name", "ASC");
		if (access.visibility !== "all") query.andWhere("owner_user_id", access.token.getUserId(1));
		if (typeof searchQuery === "string") query.andWhere("name", "like", `%${searchQuery}%`);
		if (expand) query.withGraphFetched(`[${expand.join(", ")}]`);
		const rows = await query;
		const counts = await internalDnsCredential.recordCounts(rows.map((row) => row.id));
		const sameKeyOf = sameKeyIds(await internalDnsCredential.visibleRows(access));
		return rows.map((row) => ({
			...toPublic(row),
			same_key_as: sameKeyOf.get(row.id) ?? null,
			ddns_record_count: counts.get(row.id) ?? 0,
		}));
	},

	// every credential the caller can see, whatever the search: the base of same_key_as
	visibleRows: async (access) => {
		const query = dnsCredentialModel.query();
		if (access.visibility !== "all") query.andWhere("owner_user_id", access.token.getUserId(1));
		return await query;
	},

	recordCounts: async (ids) => {
		if (ids.length === 0) return new Map();
		const rows = await ddnsRecordModel
			.query()
			.whereIn("dns_credential_id", ids)
			.select("dns_credential_id")
			.count({ count: "*" })
			.groupBy("dns_credential_id");
		return new Map(rows.map((row) => [row.dns_credential_id, Number(row.count)]));
	},

	get: async (access, data) => {
		access.can("certificates:view");
		const query = dnsCredentialModel.query().where("id", data.id).first();
		if (access.visibility !== "all") query.andWhere("owner_user_id", access.token.getUserId(1));
		if (data.expand) query.allowGraph(GRAPH).withGraphFetched(`[${data.expand.join(", ")}]`);
		const row = await query;
		if (!row?.id) throw new errs.ItemNotFoundError(data.id);
		return row;
	},

	getPublic: async (access, data) => toPublic(await internalDnsCredential.get(access, data)),

	/**
	 * Reads once through the saved credential (one zone page, one record read) and stores nothing, no audit row
	 *
	 * @param   {Access}  access
	 * @param   {{ id: number }}  data
	 * @returns {Promise<Object>}  { supported, state, zones_seen, needs, message, checked_on }
	 */
	test: async (access, { id }) => {
		access.can("certificates:manage");
		const row = await internalDnsCredential.get(access, { id });
		const checkedOn = new Date().toISOString();
		const provider = zoneLister(row.provider);
		if (provider === null) {
			return { supported: false, state: null, zones_seen: 0, needs: null, message: null, checked_on: checkedOn };
		}
		const fields = credentialFields(internalDnsCredential.openValues(row));
		const result = await testCredential({
			provider,
			fields,
			secrets: secretValuesOf(row.provider, fields),
			domains: await internalDnsDomain.namesOf(row.id),
		});
		return { ...result, checked_on: checkedOn };
	},

	/**
	 * The fields and secrets of a credential window's values, in memory only: the posted fields or INI, and for an id the
	 * stored secrets of that credential where a secret was left empty (the save's own rule, buildValues). Needs
	 * certificates:manage, and for an id the visibility of get (another owner's id answers 404); nothing is stored.
	 *
	 * @param   {Access}  access
	 * @param   {{ provider: string, fields?: Array<{ key: string, value?: string }>, ini?: string, id?: number }} body
	 * @returns {Promise<{ fields: Object, secrets: string[], row: Object|null, ownerUserId: number }>}
	 */
	formValues: async (access, body) => {
		access.can("certificates:manage");
		if (!dnsPlugins[body.provider]) throw new errs.ValidationError(`Unknown DNS provider '${body.provider}'`);
		const row = body.id ? await internalDnsCredential.get(access, { id: body.id }) : null;
		// secrets of another provider are never carried over; a value that cannot be decrypted is no stored secret
		const previous = row && row.provider === body.provider ? decryptOrNull(row) : null;
		const fields = credentialFields(buildValues(body.provider, body, previous));
		return {
			fields,
			secrets: secretValuesOf(body.provider, fields),
			row,
			ownerUserId: row ? row.owner_user_id : access.token.getUserId(1),
		};
	},

	/**
	 * Test with the window's values: the same answer as test, nothing stored, no audit row
	 *
	 * @param   {Access}  access
	 * @param   {Object}  body  as formValues, plus domains?: string[]
	 * @returns {Promise<Object>}  { supported, state, zones_seen, needs, message, checked_on }
	 */
	testValues: async (access, body) => {
		const { fields, secrets } = await internalDnsCredential.formValues(access, body);
		const checkedOn = new Date().toISOString();
		const provider = zoneLister(body.provider);
		if (provider === null) {
			return { supported: false, state: null, zones_seen: 0, needs: null, message: null, checked_on: checkedOn };
		}
		const domains = (body.domains ?? []).map((name) => normalizeDomainName(name).name).filter(Boolean);
		const result = await testCredential({ provider, fields, secrets, domains });
		return { ...result, checked_on: checkedOn };
	},

	create: async (access, data) => {
		access.can("certificates:manage");
		if (!dnsPlugins[data.provider]) throw new errs.ValidationError(`Unknown DNS provider '${data.provider}'`);
		assertProviderForNew(data.provider);
		const ownerUserId = access.token.getUserId(1);

		const { row, changes } = await internalDnsDomain.withOwnerLock(ownerUserId, () =>
			dnsCredentialModel.transaction(async (trx) => {
				await internalDnsCredential.assertNameFree(ownerUserId, data.name, trx);
				const inserted = await dnsCredentialModel.query(trx).insertAndFetch({
					owner_user_id: ownerUserId,
					name: data.name,
					provider: data.provider,
					values: defaultSecretBox.encrypt(buildValues(data.provider, data, null)),
				});
				const domainChanges =
					data.domains === undefined
						? NO_CHANGES
						: await internalDnsDomain.replaceLocked(inserted, data.domains, trx, data.fetched_domains);
				return { row: inserted, changes: domainChanges };
			}),
		);
		await internalAuditLog.add(access, {
			action: "created",
			object_type: "dns-credential",
			object_id: row.id,
			meta: { ...auditMeta(row), ...domainMeta(changes) },
		});
		return await withDomains(row);
	},

	update: async (access, data) => {
		access.can("certificates:manage");
		const row = await internalDnsCredential.get(access, { id: data.id });
		const provider = data.provider ?? row.provider;
		if (!dnsPlugins[provider]) throw new errs.ValidationError(`Unknown DNS provider '${provider}'`);
		if (provider !== row.provider) assertProviderForNew(provider);
		if (provider !== row.provider && data.fields === undefined && data.ini === undefined) {
			throw new errs.ValidationError("Changing the DNS provider requires entering its credentials");
		}

		const patch = { name: data.name ?? row.name, provider };
		if (data.fields !== undefined || data.ini !== undefined) {
			// secrets of another provider are never carried over
			const previous = provider === row.provider ? decryptOrNull(row) : null;
			patch.values = defaultSecretBox.encrypt(buildValues(provider, data, previous));
		}

		const { saved, changes } = await internalDnsDomain.withOwnerLock(row.owner_user_id, () =>
			dnsCredentialModel.transaction(async (trx) => {
				// the credential may have been deleted while this waited for the lock
				if (!(await dnsCredentialModel.query(trx).findById(row.id))) throw new errs.ItemNotFoundError(row.id);
				if (provider !== row.provider && (await internalDnsCredential.countCertificates(row.id, trx)) > 0) {
					throw new errs.ValidationError("The provider cannot change while certificates use this credential");
				}
				if (provider !== row.provider) await internalDnsCredential.assertNoDdnsRecords(row.id, trx);
				if (data.name !== undefined && data.name !== row.name) {
					await internalDnsCredential.assertNameFree(row.owner_user_id, data.name, trx);
				}
				const patched = await dnsCredentialModel.query(trx).patchAndFetchById(row.id, patch);
				const domainChanges =
					data.domains === undefined
						? NO_CHANGES
						: await internalDnsDomain.replaceLocked(patched, data.domains, trx, data.fetched_domains);
				return { saved: patched, changes: domainChanges };
			}),
		);
		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "dns-credential",
			object_id: row.id,
			meta: { ...auditMeta(saved), ...domainMeta(changes) },
		});
		if (patch.values) await internalDnsCredential.writeFilesFor(row.id);
		return await withDomains(saved);
	},

	delete: async (access, data) => {
		access.can("certificates:manage");
		const row = await internalDnsCredential.get(access, { id: data.id });
		// SQLite does not run the foreign key's cascade: the domains go in code, in the same transaction
		const domains = await internalDnsDomain.withOwnerLock(row.owner_user_id, () =>
			dnsCredentialModel.transaction(async (trx) => {
				// another delete of it may have run while this waited for the lock
				if (!(await dnsCredentialModel.query(trx).findById(row.id))) throw new errs.ItemNotFoundError(row.id);
				const inUse = await internalDnsCredential.countCertificates(row.id, trx);
				if (inUse > 0)
					throw new errs.ValidationError(`DNS credential is still used by ${inUse} certificate(s)`);
				await internalDnsCredential.assertNoDdnsRecords(row.id, trx);
				const names = await internalDnsDomain.namesOf(row.id, trx);
				await internalDnsDomain.removeAllLocked(row.id, trx);
				await dnsCredentialModel.query(trx).deleteById(row.id);
				return names;
			}),
		);
		await internalAuditLog.add(access, {
			action: "deleted",
			object_type: "dns-credential",
			object_id: row.id,
			meta: { ...auditMeta(row), ...(domains.length > 0 ? { domains } : {}) },
		});
		return { ...toPublic(row), domains };
	},

	countCertificates: (id, trx) => certificateModel.query(trx).where("npmpro_dns_credential_id", id).resultSize(),

	// a credential that dynamic DNS records use keeps its provider and cannot be deleted
	assertNoDdnsRecords: async (id, trx) => {
		const count = await ddnsRecordModel.query(trx).where("dns_credential_id", id).resultSize();
		if (count > 0) {
			throw new errs.ValidationError(
				`The DNS credential is still used by ${count} dynamic DNS record(s)`,
				"error.dns-credential-in-use-ddns",
				{ values: { count } },
			);
		}
	},

	assertNameFree: async (ownerUserId, name, trx) => {
		const taken = await dnsCredentialModel.query(trx).where({ owner_user_id: ownerUserId, name }).resultSize();
		if (taken > 0) throw new errs.ValidationError(`A DNS credential named '${name}' already exists`);
	},

	/**
	 * Certbot credentials file content, no access check
	 *
	 * @param   {Number}  id
	 * @returns {Promise<String>}
	 */
	getIni: async (id) => {
		const row = await dnsCredentialModel.query().findById(id);
		if (!row) throw new errs.ValidationError("The certificate has no DNS credential, select one");
		return toIni(internalDnsCredential.openValues(row));
	},

	/**
	 * The decrypted values of a credential row, no access check
	 *
	 * @param   {Object}  row
	 * @returns {Object}  { fields } or { ini }
	 * @throws  {errs.ValidationError}  the values cannot be decrypted (another key or a corrupt value)
	 */
	openValues: (row) => {
		const values = decryptOrNull(row);
		if (values === null) {
			throw new errs.ValidationError(`DNS credential '${row.name}' cannot be decrypted, enter its values again`);
		}
		return values;
	},

	writeCertificateFile: async (certificate) => {
		await mkdir(credentialsDir, { recursive: true, mode: 0o700 });
		await writeFile(
			`${credentialsDir}/credentials-${certificate.id}`,
			await internalDnsCredential.getIni(certificate.npmpro_dns_credential_id),
			{ mode: 0o600 },
		);
	},

	removeCertificateFile: async (certificateId) => {
		await rm(`${credentialsDir}/credentials-${certificateId}`, { force: true });
	},

	writeFilesFor: async (credentialId) => {
		const certificates = await certificateModel
			.query()
			.where("npmpro_dns_credential_id", credentialId)
			.andWhere("npmpro_dns_challenge", 1);
		for (const certificate of certificates) await internalDnsCredential.writeCertificateFile(certificate);
	},
};

export default internalDnsCredential;
