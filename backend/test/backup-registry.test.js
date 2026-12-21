import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { TYPES } from "../lib/backup/types.js";
import { createSecretBox } from "../lib/secret-box.js";
import { isSealed } from "../lib/totp-secret.js";
import { STORED_VALUES, sealedValues } from "../lib/value-registry.js";

const box = createSecretBox(path.join(await mkdtemp(path.join(tmpdir(), "backup-registry-")), "key"));

const MARK = "registry-plain-marker";

// what is sealed in the store (the payload of the box), what an export holds, and what seals it again
const SHAPES = {
	"npmpro_dns_credential.values": { payload: { token: MARK }, opened: { token: MARK } },
	"npmpro_ddns_record.secret": { payload: { url: MARK }, opened: { url: MARK } },
	"npmpro_webhook.url": { payload: `https://${MARK}.example.com/hook`, opened: `https://${MARK}.example.com/hook` },
	"npmpro_backup_schedule.passphrase": { payload: { passphrase: MARK }, opened: MARK, sealsAs: { passphrase: MARK } },
	"auth.secret": { payload: { totp: MARK }, opened: MARK, sealsAs: { totp: MARK }, row: { type: "totp" } },
};

const shapeOf = (entry) => {
	const known = SHAPES[`${entry.table}.${entry.column}`];
	if (known) return known;
	return { payload: MARK, opened: MARK };
};

const rowFor = (entry, sealed, shape) => {
	if (entry.table === "setting") return { id: entry.rowFilter.id, meta: { [entry.metaKey]: sealed } };
	return { ...shape.row, [entry.column]: sealed };
};

const withSealed = (entries) => entries.filter((entry) => entry.backupType !== "never");

it("every backup type named in the registry exists", () => {
	for (const entry of STORED_VALUES) {
		if (entry.backupType === "never") continue;
		assert.ok(Object.hasOwn(TYPES, entry.backupType), `${entry.store}/${entry.key}: ${entry.backupType}`);
	}
});

for (const entry of withSealed(sealedValues())) {
	const name = `${entry.store}/${entry.key}`;
	it(`${name} is opened, stripped and sealed again by ${entry.backupType}`, () => {
		const { secrets } = TYPES[entry.backupType];
		const shape = shapeOf(entry);
		const sealed = box.encrypt(shape.payload);
		const rows = { [entry.table]: [rowFor(entry, sealed, shape)] };
		const storedOf = (result) =>
			entry.table === "setting"
				? result[entry.table][0].meta[entry.metaKey]
				: result[entry.table][0][entry.column];

		const opened = secrets.export(rows, box);
		assert.deepEqual(storedOf(opened), shape.opened);

		const stripped = JSON.stringify(secrets.strip(opened));
		assert.equal(stripped.includes(MARK), false);
		assert.equal(stripped.includes(sealed), false);

		const again = storedOf(secrets.seal(opened, box));
		assert.equal(isSealed(again), true);
		assert.deepEqual(box.decrypt(again), shape.sealsAs ?? shape.payload);
	});
}

// a value of backupType "never" may sit in a type's table only when that type empties it on export
const leaksOf = (entry) => {
	const leaks = [];
	for (const [typeName, type] of Object.entries(TYPES)) {
		const tables = type.tables.filter((item) => item.table === entry.table);
		if (tables.length === 0) continue;
		if (entry.table === "setting") {
			const ids = [];
			for (const item of tables) item.where?.({ whereIn: (_column, values) => ids.push(...values) });
			if (ids.includes(entry.rowFilter.id)) leaks.push(`${typeName} selects ${entry.rowFilter.id}`);
		} else {
			const row = type.secrets.export({ [entry.table]: [{ [entry.column]: MARK }] }, box)[entry.table][0];
			if (row[entry.column] !== null) leaks.push(`${typeName} exports ${entry.table}.${entry.column}`);
		}
	}
	return leaks;
};

it("a value no backup holds is in no type's tables, or the type empties it (the EAB pair)", () => {
	const never = STORED_VALUES.filter((entry) => entry.backupType === "never" && entry.table);
	assert.ok(never.length > 0);
	assert.deepEqual(never.flatMap(leaksOf), []);
});

it("every type with a secrets handler holds a table of a sealed or hashed registry entry", () => {
	const NO_SECRETS = TYPES.proxy_hosts.secrets;
	const secretTables = new Set(
		STORED_VALUES.filter((entry) => entry.sealed === true || entry.hashed).map((entry) => entry.table),
	);
	for (const [name, type] of Object.entries(TYPES)) {
		if (type.secrets === NO_SECRETS) continue;
		assert.ok(
			type.tables.some((item) => secretTables.has(item.table)),
			`${name} has a handler and no sealed or hashed registry entry`,
		);
	}
});
