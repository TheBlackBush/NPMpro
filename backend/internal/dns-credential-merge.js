import { credentialKey } from "../lib/dns-credential-values.js";
import { ownerLock } from "../lib/dns-domain-lock.js";
import errs from "../lib/error.js";
import certificateModel from "../models/certificate.js";
import ddnsRecordModel from "../models/ddns_record.js";
import dnsCredentialModel from "../models/dns_credential.js";
import dnsDomainModel from "../models/dns_domain.js";
import internalAuditLog from "./audit-log.js";
import { withCertificateLock } from "./certificate.js";
import { recordLock } from "./ddns-record.js";
import internalDnsCredential from "./dns-credential.js";

const ascending = (a, b) => a - b;

// the key of a credential's values; null when they cannot be read, which counts as different
const keyOf = (row) => {
	try {
		return credentialKey(internalDnsCredential.openValues(row));
	} catch (err) {
		if (err instanceof errs.ValidationError) return null;
		throw err;
	}
};

const canOpen = (row) => {
	try {
		internalDnsCredential.openValues(row);
		return true;
	} catch (err) {
		if (err instanceof errs.ValidationError) return false;
		throw err;
	}
};

const valuesDiffered = (source, target) => {
	const sourceKey = keyOf(source);
	return sourceKey === null || sourceKey !== keyOf(target);
};

// runs fn inside the certificate locks of ids, taken one after another in ascending order
const underCertificateLocks = (ids, fn) => {
	const lockFrom = (index) =>
		index === ids.length ? fn() : withCertificateLock(ids[index], () => lockFrom(index + 1));
	return lockFrom(0);
};

// the same for the DDNS record locks
const underRecordLocks = (ids, fn) => {
	const lockFrom = (index) => (index === ids.length ? fn() : recordLock(ids[index], () => lockFrom(index + 1)));
	return lockFrom(0);
};

const idsOf = async (model, column, credentialId, trx) =>
	(await model.query(trx).where(column, credentialId).select("id")).map((row) => row.id).sort(ascending);

const assertSame = (locked, now) => {
	if (now.length !== locked.length || now.some((id, index) => id !== locked[index])) {
		throw new errs.ValidationError(
			"The DNS credential changed while it was merged, try again",
			"error.dns-credential-merge-changed",
		);
	}
};

// moves the rows of source to target inside trx; returns the counts
const moveRows = async ({ source, target, lockedCertificates, lockedRecords }, trx) => {
	assertSame(lockedCertificates, await idsOf(certificateModel, "npmpro_dns_credential_id", source.id, trx));
	assertSame(lockedRecords, await idsOf(ddnsRecordModel, "dns_credential_id", source.id, trx));
	if (!(await dnsCredentialModel.query(trx).findById(source.id))) throw new errs.ItemNotFoundError(source.id);
	if (!(await dnsCredentialModel.query(trx).findById(target.id))) throw new errs.ItemNotFoundError(target.id);

	await certificateModel
		.query(trx)
		.patch({ npmpro_dns_credential_id: target.id })
		.where("npmpro_dns_credential_id", source.id);
	await ddnsRecordModel.query(trx).patch({ dns_credential_id: target.id }).where("dns_credential_id", source.id);

	const held = new Set(
		(await dnsDomainModel.query(trx).where("dns_credential_id", target.id)).map((row) => row.name),
	);
	const domains = await dnsDomainModel.query(trx).where("dns_credential_id", source.id);
	const clashing = domains.filter((row) => held.has(row.name)).map((row) => row.id);
	const moving = domains.filter((row) => !held.has(row.name)).map((row) => row.id);
	if (clashing.length > 0) await dnsDomainModel.query(trx).whereIn("id", clashing).delete();
	if (moving.length > 0)
		await dnsDomainModel.query(trx).patch({ dns_credential_id: target.id }).whereIn("id", moving);

	await dnsCredentialModel.query(trx).deleteById(source.id);
	return {
		certificates: lockedCertificates.length,
		ddns_records: lockedRecords.length,
		domains: moving.length,
		domains_dropped: clashing.length,
	};
};

/**
 * Moves every certificate, DDNS record and domain of one DNS credential to another of the same provider and owner and
 * deletes the first. The target keeps its values. Lock order: the certificates (ascending), the owner, the records
 * (ascending), then one transaction; the certificate credentials files are written afterwards.
 *
 * @param   {Access}  access
 * @param   {{ id: number, into: number }}  data
 * @returns {Promise<Object>}  the target as getPublic gives it, plus merged { certificates, ddns_records, domains (moved), domains_dropped (the target held the name), values_differed }
 */
const mergeCredential = async (access, { id, into }) => {
	access.can("certificates:manage");
	if (id === into) {
		throw new errs.ValidationError(
			"A DNS credential cannot be merged into itself",
			"error.dns-credential-merge-self",
		);
	}
	const source = await internalDnsCredential.get(access, { id });
	const target = await internalDnsCredential.get(access, { id: into });
	if (source.provider !== target.provider) {
		throw new errs.ValidationError(
			"Both DNS credentials need the same DNS provider",
			"error.dns-credential-merge-provider",
		);
	}
	if (source.owner_user_id !== target.owner_user_id) {
		throw new errs.ValidationError("Both DNS credentials need the same owner", "error.dns-credential-merge-owner");
	}
	// the target's values go to every moved certificate: refuse before anything moves when they cannot be read
	if (!canOpen(target)) {
		throw new errs.ValidationError(
			"The DNS credential to merge into cannot be read",
			"error.dns-credential-merge-unreadable",
		);
	}
	const differed = valuesDiffered(source, target);

	const certificateIds = await idsOf(certificateModel, "npmpro_dns_credential_id", id);
	const moved = await underCertificateLocks(certificateIds, () =>
		ownerLock(source.owner_user_id, async () => {
			const recordIds = await idsOf(ddnsRecordModel, "dns_credential_id", id);
			return await underRecordLocks(recordIds, () =>
				dnsCredentialModel.transaction((trx) =>
					moveRows({ source, target, lockedCertificates: certificateIds, lockedRecords: recordIds }, trx),
				),
			);
		}),
	);
	const merged = { ...moved, values_differed: differed };

	await internalAuditLog.add(access, {
		action: "updated",
		object_type: "dns-credential",
		object_id: target.id,
		meta: {
			id: target.id,
			name: target.name,
			provider: target.provider,
			owner_user_id: target.owner_user_id,
			merged_from: source.id,
			...merged,
		},
	});
	await internalAuditLog.add(access, {
		action: "deleted",
		object_type: "dns-credential",
		object_id: source.id,
		meta: {
			id: source.id,
			name: source.name,
			provider: source.provider,
			owner_user_id: source.owner_user_id,
			merged_into: target.id,
		},
	});
	await internalDnsCredential.writeFilesFor(target.id);
	return { ...(await internalDnsCredential.getPublic(access, { id: target.id })), merged };
};

export { mergeCredential };
